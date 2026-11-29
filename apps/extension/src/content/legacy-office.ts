// Text from legacy Word (.doc, Word 97 and later) and Excel (.xls, BIFF8) files, read on the
// device so the DLP detectors can scan them (ADR-0019). Both are OLE2 compound files: a small FAT
// file system inside one file. Only the streams that hold text are read. Anything unexpected
// (encryption, an older format, a chain that loops or leaves the file) returns undefined and the
// caller treats the file as not scannable (fail-open).

export const LEGACY_OFFICE_FILE_EXT = new Set(['doc', 'xls']);
export const MAX_LEGACY_OFFICE_FILE_BYTES = 20 * 1024 * 1024;

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const MAX_DIR_ENTRIES = 10_000;

const u16 = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

export interface CompoundFile {
  /** A stream's bytes by name (case-insensitive), or undefined if missing or damaged. */
  stream(name: string): Uint8Array | undefined;
}

export function readCompoundFile(b: Uint8Array): CompoundFile | undefined {
  if (b.length < 512 || SIGNATURE.some((v, i) => b[i] !== v)) return undefined;
  const shift = u16(b, 30);
  if (shift !== 9 && shift !== 12) return undefined;
  const size = 1 << shift;
  const miniSize = 1 << u16(b, 32);
  const cutoff = u32(b, 56);
  const sectorCount = Math.floor((b.length - size) / size);
  const at = (s: number) => (s + 1) * size;

  // FAT sector list: 109 entries in the header, then the DIFAT chain.
  const fatSectors: number[] = [];
  const numFat = u32(b, 44);
  for (let i = 0; i < 109 && fatSectors.length < numFat; i++) fatSectors.push(u32(b, 76 + i * 4));
  let difat = u32(b, 68);
  for (let guard = 0; fatSectors.length < numFat && difat < sectorCount && guard < sectorCount; guard++) {
    for (let i = 0; i < size / 4 - 1 && fatSectors.length < numFat; i++) fatSectors.push(u32(b, at(difat) + i * 4));
    difat = u32(b, at(difat) + size - 4);
  }
  if (fatSectors.length < numFat || fatSectors.some((s) => s >= sectorCount)) return undefined;
  const fat = (s: number) => {
    const per = size / 4;
    const sector = fatSectors[Math.floor(s / per)];
    return sector === undefined ? END_OF_CHAIN : u32(b, at(sector) + (s % per) * 4);
  };

  /** Concatenates a chain of sectors; undefined if it loops or leaves the file. */
  const chain = (start: number, next: (s: number) => number, read: (s: number) => Uint8Array | undefined, limit: number) => {
    const parts: Uint8Array[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END_OF_CHAIN; s = next(s)) {
      if (seen.has(s) || seen.size >= limit) return undefined;
      seen.add(s);
      const part = read(s);
      if (!part) return undefined;
      parts.push(part);
    }
    const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };
  const sector = (s: number) => (s < sectorCount ? b.subarray(at(s), at(s) + size) : undefined);
  const big = (start: number) => chain(start, fat, sector, sectorCount);

  const dir = big(u32(b, 48));
  if (!dir) return undefined;
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let o = 0; o + 128 <= dir.length && entries.length < MAX_DIR_ENTRIES; o += 128) {
    const len = Math.min(64, u16(dir, o + 64));
    let name = '';
    for (let i = 0; i + 2 < len; i += 2) name += String.fromCharCode(u16(dir, o + i));
    entries.push({ name: name.toLowerCase(), type: dir[o + 66] ?? 0, start: u32(dir, o + 116), size: u32(dir, o + 120) });
  }
  const root = entries[0];
  if (root?.type !== 5) return undefined;

  let mini: { stream: Uint8Array; fat: Uint8Array } | undefined | null = null;
  const miniParts = () => {
    if (mini === null) {
      const stream = big(root.start);
      const miniFat = u32(b, 64) ? big(u32(b, 60)) : new Uint8Array();
      mini = stream && miniFat ? { stream, fat: miniFat } : undefined;
    }
    return mini;
  };

  return {
    stream(name) {
      const e = entries.find((x) => x.type === 2 && x.name === name.toLowerCase());
      if (!e) return undefined;
      let data: Uint8Array | undefined;
      if (e.size < cutoff) {
        const m = miniParts();
        if (!m) return undefined;
        const count = Math.floor(m.stream.length / miniSize);
        data = chain(
          e.start,
          (s) => u32(m.fat, s * 4),
          (s) => (s < count ? m.stream.subarray(s * miniSize, (s + 1) * miniSize) : undefined),
          count,
        );
      } else {
        data = big(e.start);
      }
      return data && data.length >= e.size ? data.slice(0, e.size) : undefined;
    },
  };
}

// ---------------- Word 97+ (.doc) ----------------

const cp1252 = new TextDecoder('windows-1252');
const utf16 = new TextDecoder('utf-16le');

/** Word's in-text control characters become separators so values stay apart. */
function cleanWordText(s: string): string {
  let out = '';
  for (const c of s) {
    const code = c.charCodeAt(0);
    if (code >= 0x20) out += c;
    else out += code === 0x0d || code === 0x0b || code === 0x0c ? '\n' : code === 0x07 ? '\t' : ' ';
  }
  return out;
}

function docText(file: CompoundFile): string | undefined {
  const word = file.stream('WordDocument');
  if (!word || word.length < 0x1aa || u16(word, 0) !== 0xa5ec || u16(word, 2) < 0xc1) return undefined;
  const flags = u16(word, 0x0a);
  if (flags & 0x0100) return undefined; // encrypted
  const table = file.stream(flags & 0x0200 ? '1Table' : '0Table');
  if (!table) return undefined;
  const fcClx = u32(word, 0x1a2);
  const end = fcClx + u32(word, 0x1a6);
  if (end > table.length) return undefined;
  // The Clx: formatting entries (0x01) to skip, then the piece table (0x02).
  let o = fcClx;
  while (o < end && table[o] === 0x01) o += 3 + u16(table, o + 1);
  if (table[o] !== 0x02) return undefined;
  const lcb = u32(table, o + 1);
  const plc = o + 5;
  if (plc + lcb > end) return undefined;
  const n = Math.floor((lcb - 4) / 12);
  let text = '';
  for (let i = 0; i < n; i++) {
    const chars = u32(table, plc + (i + 1) * 4) - u32(table, plc + i * 4);
    const fc = u32(table, plc + (n + 1) * 4 + i * 8 + 2);
    const compressed = (fc & 0x40000000) !== 0;
    const start = compressed ? (fc & 0x3fffffff) / 2 : fc;
    const bytes = compressed ? chars : chars * 2;
    if (chars < 0 || start + bytes > word.length) return undefined;
    const piece = word.subarray(start, start + bytes);
    text += compressed ? cp1252.decode(piece) : utf16.decode(piece);
  }
  return cleanWordText(text);
}

// ---------------- Excel 97+ (.xls, BIFF8) ----------------

/** Reads across an SST record and its CONTINUE records. */
class Segments {
  private seg = 0;
  private pos = 0;
  constructor(private readonly parts: Uint8Array[]) {}
  private cur(): Uint8Array | undefined {
    while (this.parts[this.seg] && this.pos >= (this.parts[this.seg]?.length ?? 0)) {
      this.seg++;
      this.pos = 0;
    }
    return this.parts[this.seg];
  }
  get done(): boolean {
    return this.cur() === undefined;
  }
  u8(): number {
    const c = this.cur();
    return c ? (c[this.pos++] ?? 0) : 0;
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number): void {
    for (let left = n; left > 0 && this.cur(); ) {
      const take = Math.min(left, (this.cur()?.length ?? 0) - this.pos);
      this.pos += take;
      left -= take;
    }
  }
  /** Characters of one string; a string continued in the next record restates its width. */
  chars(count: number, high: boolean): string {
    let out = '';
    let wide = high;
    for (let left = count; left > 0; ) {
      const c = this.cur();
      if (!c) break;
      const take = Math.min(left, Math.floor((c.length - this.pos) / (wide ? 2 : 1)));
      for (let i = 0; i < take; i++) out += String.fromCharCode(wide ? this.u16() : this.u8());
      left -= take;
      if (left > 0) {
        this.seg++;
        this.pos = 0;
        if (this.done) break;
        wide = (this.u8() & 1) === 1;
      }
    }
    return out;
  }
}

function sstStrings(parts: Uint8Array[]): string[] {
  const r = new Segments(parts);
  r.u32();
  const unique = r.u32();
  const out: string[] = [];
  for (let i = 0; i < unique && !r.done; i++) {
    const cch = r.u16();
    const flags = r.u8();
    const runs = flags & 0x08 ? r.u16() : 0;
    const ext = flags & 0x04 ? r.u32() : 0;
    out.push(r.chars(cch, (flags & 0x01) === 1));
    r.skip(runs * 4 + ext);
  }
  return out;
}

function rkNumber(rk: number): number {
  let n: number;
  if (rk & 0x02) {
    n = rk >> 2;
  } else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
    n = buf.getFloat64(0, true);
  }
  return rk & 0x01 ? n / 100 : n;
}

function xlsText(file: CompoundFile): string | undefined {
  const wb = file.stream('Workbook');
  if (!wb) return undefined;
  const view = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
  let sst: string[] = [];
  let out = '';
  let lastRow = -1;
  const cell = (row: number, value: string) => {
    if (out.length > 0) out += row === lastRow ? '\t' : '\n';
    out += value;
    lastRow = row;
  };
  let first = true;
  for (let o = 0; o + 4 <= wb.length; ) {
    const id = u16(wb, o);
    const len = u16(wb, o + 2);
    const d = o + 4;
    if (d + len > wb.length) break;
    o = d + len;
    if (first) {
      if (id !== 0x0809 || u16(wb, d) !== 0x0600) return undefined;
      first = false;
      continue;
    }
    switch (id) {
      case 0x002f: // FILEPASS: the workbook is encrypted
        return undefined;
      case 0x0809: // BOF of a sheet
        lastRow = -1;
        break;
      case 0x00fc: {
        const parts = [wb.subarray(d, d + len)];
        while (o + 4 <= wb.length && u16(wb, o) === 0x003c) {
          const l = u16(wb, o + 2);
          parts.push(wb.subarray(o + 4, Math.min(wb.length, o + 4 + l)));
          o += 4 + l;
        }
        sst = sstStrings(parts);
        break;
      }
      case 0x00fd: {
        const s = sst[u32(wb, d + 6)];
        if (s !== undefined) cell(u16(wb, d), s);
        break;
      }
      case 0x0204: {
        const cch = u16(wb, d + 6);
        const high = (wb[d + 8] ?? 0) & 1;
        const bytes = wb.subarray(d + 9, d + 9 + cch * (high ? 2 : 1));
        cell(u16(wb, d), high ? utf16.decode(bytes) : cp1252.decode(bytes));
        break;
      }
      case 0x0203:
        if (len >= 14) cell(u16(wb, d), String(view.getFloat64(d + 6, true)));
        break;
      case 0x027e:
        cell(u16(wb, d), String(rkNumber(u32(wb, d + 6))));
        break;
      case 0x00bd: {
        const row = u16(wb, d);
        for (let p = d + 4; p + 6 <= d + len - 2; p += 6) cell(row, String(rkNumber(u32(wb, p + 2))));
        break;
      }
      case 0x0006:
        // A cached formula result is a number unless its top two bytes are 0xFFFF.
        if (len >= 14 && u16(wb, d + 12) !== 0xffff) cell(u16(wb, d), String(view.getFloat64(d + 6, true)));
        break;
    }
  }
  return out;
}

export function extractLegacyText(bytes: Uint8Array, ext: string): string | undefined {
  if (!LEGACY_OFFICE_FILE_EXT.has(ext)) return undefined;
  const file = readCompoundFile(bytes);
  if (!file) return undefined;
  return ext === 'doc' ? docText(file) : xlsText(file);
}
