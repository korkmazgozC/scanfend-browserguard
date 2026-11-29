// Test helper: builds small OLE2 compound files (legacy .doc / .xls fixtures) in memory.
// Streams under 4,096 bytes go to the mini stream, as Office writes them.
export type CfbStream = { name: string; data: Uint8Array };

const SECTOR = 512;
const MINI = 64;
const CUTOFF = 4096;
const END = 0xfffffffe;
const FREE = 0xffffffff;
const FATSECT = 0xfffffffd;

const pad = (n: number, to: number) => Math.ceil(n / to) * to;

export function cfb(streams: CfbStream[]): Uint8Array {
  const small = streams.filter((s) => s.data.length < CUTOFF);
  const big = streams.filter((s) => s.data.length >= CUTOFF);

  // Mini stream and its FAT.
  const miniFat: number[] = [];
  const miniStart = new Map<CfbStream, number>();
  const miniParts: Uint8Array[] = [];
  for (const s of small) {
    const n = Math.max(1, Math.ceil(s.data.length / MINI));
    miniStart.set(s, miniFat.length);
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniFat.length + 1);
    const part = new Uint8Array(n * MINI);
    part.set(s.data);
    miniParts.push(part);
  }
  const miniLen = miniParts.reduce((a, p) => a + p.length, 0);

  const dirSectors = Math.ceil((streams.length + 1) / 4);
  const miniFatSectors = Math.ceil((miniFat.length * 4) / SECTOR);
  const miniStreamSectors = Math.ceil(miniLen / SECTOR);
  const bigSectors = big.map((s) => Math.ceil(s.data.length / SECTOR));
  const payload = dirSectors + miniFatSectors + miniStreamSectors + bigSectors.reduce((a, b) => a + b, 0);
  let fatSectors = 1;
  while (fatSectors * (SECTOR / 4) < payload + fatSectors) fatSectors++;

  const total = fatSectors + payload;
  const fat = new Array<number>(fatSectors * (SECTOR / 4)).fill(FREE);
  for (let i = 0; i < fatSectors; i++) fat[i] = FATSECT;
  let next = fatSectors;
  const chain = (count: number): number => {
    const start = next;
    for (let i = 0; i < count; i++) fat[next + i] = i === count - 1 ? END : next + i + 1;
    next += count;
    return count === 0 ? END : start;
  };
  const dirStart = chain(dirSectors);
  const miniFatStart = chain(miniFatSectors);
  const miniStreamStart = chain(miniStreamSectors);
  const bigStart = bigSectors.map((n) => chain(n));

  const out = new Uint8Array((total + 1) * SECTOR);
  const view = new DataView(out.buffer);
  const at = (sector: number) => (sector + 1) * SECTOR;
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(24, 0x3e, true);
  view.setUint16(26, 3, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true);
  view.setUint16(32, 6, true);
  view.setUint32(44, fatSectors, true);
  view.setUint32(48, dirStart, true);
  view.setUint32(56, CUTOFF, true);
  view.setUint32(60, miniFatSectors ? miniFatStart : END, true);
  view.setUint32(64, miniFatSectors, true);
  view.setUint32(68, END, true);
  for (let i = 0; i < 109; i++) view.setUint32(76 + i * 4, i < fatSectors ? i : FREE, true);
  fat.forEach((v, i) => view.setUint32(at(0) + i * 4, v, true));

  const entry = (index: number, name: string, type: number, start: number, size: number) => {
    const o = at(dirStart) + index * 128;
    for (let i = 0; i < name.length; i++) view.setUint16(o + i * 2, name.charCodeAt(i), true);
    view.setUint16(o + 64, (name.length + 1) * 2, true);
    out[o + 66] = type;
    out[o + 67] = 1;
    view.setUint32(o + 68, FREE, true);
    view.setUint32(o + 72, index > 0 && index < streams.length ? index + 1 : FREE, true);
    view.setUint32(o + 76, index === 0 && streams.length ? 1 : FREE, true);
    view.setUint32(o + 116, start, true);
    view.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, miniLen ? miniStreamStart : END, miniLen);
  streams.forEach((s, i) => {
    const bi = big.indexOf(s);
    const start = bi >= 0 ? (bigStart[bi] ?? END) : (miniStart.get(s) ?? END);
    entry(i + 1, s.name, 2, start, s.data.length);
  });
  miniFat.forEach((v, i) => view.setUint32(at(miniFatStart) + i * 4, v, true));
  let o = at(miniStreamStart);
  for (const p of miniParts) {
    out.set(p, o);
    o += p.length;
  }
  big.forEach((s, i) => out.set(s.data, at(bigStart[i] ?? 0)));
  return out.slice(0, pad(out.length, SECTOR));
}

// ---------------- .doc ----------------

const le16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
const le32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

/** A Word 97 document: one 8-bit piece and one UTF-16 piece, piece table in 1Table. */
export function doc(ascii: string, unicode: string, opts: { encrypted?: boolean; nFib?: number } = {}): Uint8Array {
  const word = new Uint8Array(4096 + 1024);
  const wv = new DataView(word.buffer);
  wv.setUint16(0, 0xa5ec, true);
  wv.setUint16(2, opts.nFib ?? 0xc1, true);
  wv.setUint16(0x0a, 0x0200 | (opts.encrypted ? 0x0100 : 0), true);
  const textAt = 0x800;
  for (let i = 0; i < ascii.length; i++) word[textAt + i] = ascii.charCodeAt(i);
  const uniAt = textAt + 0x400;
  for (let i = 0; i < unicode.length; i++) wv.setUint16(uniAt + i * 2, unicode.charCodeAt(i), true);

  const cps = [0, ascii.length, ascii.length + unicode.length];
  const pcd = (fc: number) => [0, 0, ...le32(fc), 0, 0];
  const plc = [...cps.flatMap(le32), ...pcd(((textAt * 2) | 0x40000000) >>> 0), ...pcd(uniAt)];
  const clx = [0x01, ...le16(2), 0xaa, 0xbb, 0x02, ...le32(plc.length), ...plc];
  const table = new Uint8Array(64 + clx.length);
  table.set(clx, 64);
  wv.setUint32(0x1a2, 64, true);
  wv.setUint32(0x1a6, clx.length, true);
  return cfb([
    { name: 'WordDocument', data: word },
    { name: '1Table', data: table },
  ]);
}

// ---------------- .xls (BIFF8) ----------------

export const rec = (id: number, data: number[]) => [...le16(id), ...le16(data.length), ...data];
const f64 = (n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n, true);
  return [...b];
};
export const biff = {
  bof: (type: number) => rec(0x0809, [...le16(0x0600), ...le16(type), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  eof: () => rec(0x000a, []),
  labelSst: (row: number, col: number, isst: number) => rec(0x00fd, [...le16(row), ...le16(col), 0, 0, ...le32(isst)]),
  number: (row: number, col: number, n: number) => rec(0x0203, [...le16(row), ...le16(col), 0, 0, ...f64(n)]),
  rk: (row: number, col: number, rk: number) => rec(0x027e, [...le16(row), ...le16(col), 0, 0, ...le32(rk)]),
  mulrk: (row: number, col: number, rks: number[]) =>
    rec(0x00bd, [...le16(row), ...le16(col), ...rks.flatMap((r) => [0, 0, ...le32(r)]), ...le16(col + rks.length - 1)]),
  formulaNumber: (row: number, col: number, n: number) => rec(0x0006, [...le16(row), ...le16(col), 0, 0, ...f64(n), 0, 0, 0, 0, 0, 0]),
  formulaString: (row: number, col: number) => rec(0x0006, [...le16(row), ...le16(col), 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0]),
  label: (row: number, col: number, s: string) => rec(0x0204, [...le16(row), ...le16(col), 0, 0, ...le16(s.length), 0, ...[...s].map((c) => c.charCodeAt(0))]),
  filepass: () => rec(0x002f, [0, 0]),
};
/** One SST string: 8-bit if every char fits, else UTF-16. */
export function xlString(s: string, opts: { rich?: number; ext?: number } = {}): number[] {
  const high = [...s].some((c) => c.charCodeAt(0) > 0xff);
  const flags = (high ? 1 : 0) | (opts.ext ? 4 : 0) | (opts.rich ? 8 : 0);
  const head = [...le16(s.length), flags, ...(opts.rich ? le16(opts.rich) : []), ...(opts.ext ? le32(opts.ext) : [])];
  const chars = [...s].flatMap((c) => (high ? le16(c.charCodeAt(0)) : [c.charCodeAt(0)]));
  return [...head, ...chars, ...new Array<number>((opts.rich ?? 0) * 4 + (opts.ext ?? 0)).fill(0)];
}
export const workbook = (records: number[][]) => cfb([{ name: 'Workbook', data: new Uint8Array(records.flat()) }]);
