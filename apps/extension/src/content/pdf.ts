// Text, and for pages without text the page images, from PDF files, read on the device so the DLP
// detectors can scan them (ADR-0019). A small reader: it finds the objects, inflates the streams
// it needs, walks the page tree and follows the text operators of each page's content, mapping
// glyph codes to characters through each font's ToUnicode map or encoding. Encrypted files and
// anything it cannot follow return undefined or empty text (fail-open: the caller records type
// and size only, as before). Pages that carry no text but an image (scans) hand the image to the
// on-device OCR.

export const PDF_FILE_EXT = 'pdf';
export const MAX_PDF_FILE_BYTES = 20 * 1024 * 1024;
/** Total inflated stream data read from one file: a compression bomb stops here. */
export const MAX_PDF_INFLATED_BYTES = 80 * 1024 * 1024;
/** Images handed to OCR from one file at most; later ones are skipped. */
export const MAX_PDF_OCR_IMAGES = 10;
/** A page with fewer letters and digits than this counts as a scan. */
export const MIN_PAGE_TEXT = 16;
const MAX_OBJECTS = 200_000;
const MAX_PAGES = 5_000;
const MIN_IMAGE_PIXELS = 100_000;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_DEPTH = 32;

// ---------------- values ----------------

class Name {
  constructor(readonly name: string) {}
}
class Ref {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}
class Str {
  constructor(readonly bytes: Uint8Array) {}
}
class Op {
  constructor(readonly op: string) {}
}
type Dict = Map<string, Value>;
type Value = number | boolean | null | Name | Ref | Str | Value[] | Dict;

const isDict = (v: unknown): v is Dict => v instanceof Map;
const nameOf = (v: unknown): string | undefined => (v instanceof Name ? v.name : undefined);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

// ---------------- lexer ----------------

const isWs = (c: number | undefined) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const DELIMS = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const isRegular = (c: number | undefined) => c !== undefined && !isWs(c) && !DELIMS.has(c);
const hexVal = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

type Token = number | Name | Str | Op;

class Lexer {
  constructor(
    readonly b: Uint8Array,
    public pos = 0,
    readonly end = b.length,
  ) {}

  skipWs(): void {
    while (this.pos < this.end) {
      const c = this.b[this.pos];
      if (isWs(c)) this.pos++;
      else if (c === 37) while (this.pos < this.end && this.b[this.pos] !== 10 && this.b[this.pos] !== 13) this.pos++;
      else break;
    }
  }

  next(): Token | undefined {
    this.skipWs();
    if (this.pos >= this.end) return undefined;
    const b = this.b;
    const c = b[this.pos] ?? 0;
    if (c === 40) return this.literal();
    if (c === 60) {
      if (b[this.pos + 1] === 60) {
        this.pos += 2;
        return new Op('<<');
      }
      return this.hex();
    }
    if (c === 62 && b[this.pos + 1] === 62) {
      this.pos += 2;
      return new Op('>>');
    }
    if (c === 47) {
      this.pos++;
      let s = '';
      while (isRegular(b[this.pos])) {
        const ch = b[this.pos++] ?? 0;
        if (ch === 35 && hexVal(b[this.pos] ?? 0) >= 0 && hexVal(b[this.pos + 1] ?? 0) >= 0) {
          s += String.fromCharCode(hexVal(b[this.pos] ?? 0) * 16 + hexVal(b[this.pos + 1] ?? 0));
          this.pos += 2;
        } else {
          s += String.fromCharCode(ch);
        }
      }
      return new Name(s);
    }
    if (DELIMS.has(c)) {
      this.pos++;
      return new Op(String.fromCharCode(c));
    }
    let s = '';
    while (isRegular(b[this.pos])) s += String.fromCharCode(b[this.pos++] ?? 0);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return Number(s);
    return new Op(s);
  }

  private literal(): Str {
    const b = this.b;
    const out: number[] = [];
    let depth = 1;
    this.pos++;
    while (this.pos < this.end) {
      const c = b[this.pos++] ?? 0;
      if (c === 92) {
        const e = b[this.pos++] ?? 0;
        const simple: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
        if (simple[e] !== undefined) out.push(simple[e]);
        else if (e >= 48 && e <= 55) {
          let v = e - 48;
          for (let i = 0; i < 2 && (b[this.pos] ?? 0) >= 48 && (b[this.pos] ?? 0) <= 55; i++) v = v * 8 + (b[this.pos++] ?? 0) - 48;
          out.push(v & 0xff);
        } else if (e === 13) {
          if (b[this.pos] === 10) this.pos++;
        } else if (e !== 10) out.push(e);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        if (--depth === 0) break;
        out.push(c);
      } else {
        out.push(c);
      }
    }
    return new Str(Uint8Array.from(out));
  }

  private hex(): Str {
    const out: number[] = [];
    let half = -1;
    this.pos++;
    while (this.pos < this.end) {
      const c = this.b[this.pos++] ?? 0;
      if (c === 62) break;
      const v = hexVal(c);
      if (v < 0) continue;
      if (half < 0) half = v;
      else {
        out.push(half * 16 + v);
        half = -1;
      }
    }
    if (half >= 0) out.push(half * 16);
    return new Str(Uint8Array.from(out));
  }
}

/** One value; an operator or keyword comes back as Op. */
function parseValue(lx: Lexer, depth = 0): Value | Op | undefined {
  const t = lx.next();
  if (typeof t === 'number') {
    const save = lx.pos;
    const t2 = lx.next();
    if (typeof t2 === 'number' && Number.isInteger(t) && Number.isInteger(t2)) {
      const t3 = lx.next();
      if (t3 instanceof Op && t3.op === 'R') return new Ref(t, t2);
    }
    lx.pos = save;
    return t;
  }
  if (!(t instanceof Op)) return t;
  if (depth > MAX_DEPTH) return null;
  if (t.op === '<<') {
    const d: Dict = new Map();
    for (;;) {
      const k = parseValue(lx, depth + 1);
      if (k === undefined || (k instanceof Op && k.op === '>>')) return d;
      if (!(k instanceof Name)) continue;
      const v = parseValue(lx, depth + 1);
      if (v === undefined) return d;
      if (v instanceof Op) {
        if (v.op === '>>') return d;
        continue;
      }
      d.set(k.name, v);
    }
  }
  if (t.op === '[') {
    const a: Value[] = [];
    for (;;) {
      const v = parseValue(lx, depth + 1);
      if (v === undefined || (v instanceof Op && v.op === ']')) return a;
      if (!(v instanceof Op)) a.push(v);
    }
  }
  if (t.op === 'true') return true;
  if (t.op === 'false') return false;
  if (t.op === 'null') return null;
  return t;
}

// ---------------- file structure ----------------

interface PdfObject {
  value: Value;
  stream?: Uint8Array;
}

function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

function startsAt(b: Uint8Array, pos: number, word: string): boolean {
  for (let i = 0; i < word.length; i++) if (b[pos + i] !== word.charCodeAt(i)) return false;
  return true;
}

/** Every `n g obj` in the file; a later definition of the same number wins (incremental updates). */
function readObjects(b: Uint8Array, text: string): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let skipUntil = 0;
  for (let m = re.exec(text); m && objects.size < MAX_OBJECTS; m = re.exec(text)) {
    if (m.index < skipUntil) continue;
    const lx = new Lexer(b, m.index + m[0].length);
    const value = parseValue(lx);
    if (value === undefined || value instanceof Op) continue;
    const obj: PdfObject = { value };
    lx.skipWs();
    if (isDict(value) && startsAt(b, lx.pos, 'stream')) {
      let p = lx.pos + 6;
      if (b[p] === 13) p++;
      if (b[p] === 10) p++;
      const len = value.get('Length');
      let end = -1;
      if (typeof len === 'number' && p + len <= b.length) {
        const after = new Lexer(b, p + len);
        after.skipWs();
        if (startsAt(b, after.pos, 'endstream')) end = p + len;
      }
      if (end < 0) {
        const at = text.indexOf('endstream', p);
        if (at < 0) continue;
        end = at;
        while (end > p && (b[end - 1] === 10 || b[end - 1] === 13)) end--;
      }
      obj.stream = b.subarray(p, end);
      skipUntil = end;
      re.lastIndex = end;
    }
    objects.set(Number(m[1]), obj);
  }
  return objects;
}

interface Budget {
  left: number;
}

async function inflate(data: Uint8Array, budget: Budget): Promise<Uint8Array | undefined> {
  const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > budget.left) {
        await reader.cancel();
        budget.left = 0;
        return undefined;
      }
      chunks.push(value);
    }
  } catch {
    // A damaged or truncated stream: keep what was inflated before the error.
  }
  budget.left -= size;
  return concat(chunks);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Undoes PNG row predictors (Predictor >= 10). */
function unpredict(data: Uint8Array, parms: Dict | undefined): Uint8Array | undefined {
  const predictor = num(parms?.get('Predictor'), 1);
  if (predictor === 1) return data;
  if (predictor < 10) return undefined;
  const colors = num(parms?.get('Colors'), 1);
  const bpc = num(parms?.get('BitsPerComponent'), 8);
  const columns = num(parms?.get('Columns'), 1);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const row = Math.ceil((colors * bpc * columns) / 8);
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (row + 1)] ?? 0;
    const src = r * (row + 1) + 1;
    const dst = r * row;
    for (let i = 0; i < row; i++) {
      const raw = data[src + i] ?? 0;
      const left = i >= bpp ? (out[dst + i - bpp] ?? 0) : 0;
      const up = r > 0 ? (out[dst - row + i] ?? 0) : 0;
      const ul = r > 0 && i >= bpp ? (out[dst - row + i - bpp] ?? 0) : 0;
      let v = raw;
      if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - ul);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      }
      out[dst + i] = v & 0xff;
    }
  }
  return out;
}

function asciiHex(data: Uint8Array): Uint8Array {
  const lx = new Lexer(Uint8Array.from([60, ...data, 62]));
  const t = lx.next();
  return t instanceof Str ? t.bytes : new Uint8Array();
}

function ascii85(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let group: number[] = [];
  const flush = (n: number) => {
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    out.push(...bytes.slice(0, n));
    group = [];
  };
  for (let i = 0; i < data.length; i++) {
    const c = data[i] ?? 0;
    if (c === 126) break; // ~>
    if (isWs(c)) continue;
    if (c === 122 && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    if (c < 33 || c > 117) continue;
    group.push(c - 33);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return Uint8Array.from(out);
}

class Pdf {
  private readonly budget: Budget = { left: MAX_PDF_INFLATED_BYTES };
  private readonly fonts = new Map<Dict, FontDecoder>();

  constructor(readonly objects: Map<number, PdfObject>) {}

  static async open(b: Uint8Array): Promise<Pdf | undefined> {
    const text = latin1(b);
    const head = text.indexOf('%PDF-');
    if (head < 0 || head > 1024) return undefined;
    if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(text)) return undefined;
    const pdf = new Pdf(readObjects(b, text));
    await pdf.expandObjectStreams();
    return pdf;
  }

  /** PDF 1.5 object streams: objects packed inside a compressed stream. */
  private async expandObjectStreams(): Promise<void> {
    for (const obj of [...this.objects.values()]) {
      if (!isDict(obj.value) || nameOf(obj.value.get('Type')) !== 'ObjStm') continue;
      const data = (await this.decode(obj))?.data;
      if (!data) continue;
      const n = num(obj.value.get('N'));
      const first = num(obj.value.get('First'));
      const lx = new Lexer(data);
      const index: [number, number][] = [];
      for (let i = 0; i < n && i < MAX_OBJECTS; i++) {
        const id = lx.next();
        const off = lx.next();
        if (typeof id !== 'number' || typeof off !== 'number') break;
        index.push([id, off]);
      }
      for (const [id, off] of index) {
        if (this.objects.has(id)) continue;
        const v = parseValue(new Lexer(data, first + off));
        if (v !== undefined && !(v instanceof Op)) this.objects.set(id, { value: v });
      }
    }
  }

  resolve(v: Value | undefined, depth = 0): Value | undefined {
    if (v instanceof Ref) return depth > MAX_DEPTH ? undefined : this.resolve(this.objects.get(v.num)?.value, depth + 1);
    return v;
  }

  dict(v: Value | undefined): Dict | undefined {
    const r = this.resolve(v);
    return isDict(r) ? r : undefined;
  }

  object(v: Value | undefined): PdfObject | undefined {
    if (v instanceof Ref) return this.objects.get(v.num);
    return undefined;
  }

  /** Decoded stream data. A DCT (JPEG) filter at the end stops decoding: `jpeg` is then true. */
  async decode(obj: PdfObject | undefined): Promise<{ data: Uint8Array; jpeg: boolean; unsupported?: string } | undefined> {
    if (!obj?.stream || !isDict(obj.value)) return undefined;
    const filterV = this.resolve(obj.value.get('Filter'));
    const parmsV = this.resolve(obj.value.get('DecodeParms'));
    const filters = (Array.isArray(filterV) ? filterV : filterV === undefined ? [] : [filterV]).map((f) => nameOf(this.resolve(f)) ?? '');
    const parms = Array.isArray(parmsV) ? parmsV.map((p) => this.dict(p)) : [isDict(parmsV) ? parmsV : undefined];
    let data: Uint8Array | undefined = obj.stream;
    for (let i = 0; i < filters.length && data; i++) {
      const f = filters[i];
      if (f === 'FlateDecode' || f === 'Fl') {
        const inflated: Uint8Array | undefined = await inflate(data, this.budget);
        data = inflated && unpredict(inflated, parms[i]);
      } else if (f === 'ASCIIHexDecode' || f === 'AHx') data = asciiHex(data);
      else if (f === 'ASCII85Decode' || f === 'A85') data = ascii85(data);
      else if ((f === 'DCTDecode' || f === 'DCT') && i === filters.length - 1) return { data, jpeg: true };
      else return { data, jpeg: false, unsupported: f ?? '' };
    }
    return data ? { data, jpeg: false } : undefined;
  }

  /** Pages in order with their (inherited) resources. */
  pages(): { page: Dict; resources: Dict | undefined }[] {
    const out: { page: Dict; resources: Dict | undefined }[] = [];
    const seen = new Set<Dict>();
    const walk = (node: Dict | undefined, inherited: Dict | undefined, depth: number) => {
      if (!node || seen.has(node) || depth > MAX_DEPTH || out.length >= MAX_PAGES) return;
      seen.add(node);
      const resources = this.dict(node.get('Resources')) ?? inherited;
      const type = nameOf(node.get('Type'));
      const kids = this.resolve(node.get('Kids'));
      if (type === 'Page' || (type === undefined && !Array.isArray(kids))) out.push({ page: node, resources });
      else if (Array.isArray(kids)) for (const k of kids) walk(this.dict(k), resources, depth + 1);
    };
    const catalog = [...this.objects.values()].map((o) => o.value).find((v) => isDict(v) && nameOf(v.get('Type')) === 'Catalog');
    if (isDict(catalog)) walk(this.dict(catalog.get('Pages')), undefined, 0);
    if (out.length === 0) {
      for (const o of this.objects.values()) {
        if (isDict(o.value) && nameOf(o.value.get('Type')) === 'Page' && out.length < MAX_PAGES) out.push({ page: o.value, resources: this.dict(o.value.get('Resources')) });
      }
    }
    return out;
  }

  async contents(page: Dict): Promise<Uint8Array> {
    const c = page.get('Contents');
    const resolved = this.resolve(c);
    const refs = Array.isArray(resolved) ? resolved : [c];
    const parts: Uint8Array[] = [];
    for (const r of refs) {
      const d = await this.decode(this.object(r));
      if (d && !d.jpeg && !d.unsupported) parts.push(d.data, Uint8Array.of(10));
    }
    return concat(parts);
  }

  font(v: Value | undefined): FontDecoder | undefined {
    const dict = this.dict(v);
    if (!dict) return undefined;
    let f = this.fonts.get(dict);
    if (!f) {
      f = new FontDecoder(this, dict);
      this.fonts.set(dict, f);
    }
    return f;
  }
}

// ---------------- fonts ----------------

const GLYPHS: Record<string, string> = {
  space: ' ', period: '.', comma: ',', hyphen: '-', minus: '-', at: '@', colon: ':', semicolon: ';', slash: '/', underscore: '_',
  parenleft: '(', parenright: ')', plus: '+', numbersign: '#', percent: '%', ampersand: '&', equal: '=', asterisk: '*',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  Gbreve: 'Ğ', gbreve: 'ğ', Scedilla: 'Ş', scedilla: 'ş', Idotaccent: 'İ', Idot: 'İ', dotlessi: 'ı', Ccedilla: 'Ç', ccedilla: 'ç',
  Odieresis: 'Ö', odieresis: 'ö', Udieresis: 'Ü', udieresis: 'ü', quotesingle: "'", quotedbl: '"', endash: '-', emdash: '-',
};

export function glyphToUnicode(name: string): string {
  const base = name.split('.')[0] ?? '';
  if (GLYPHS[base] !== undefined) return GLYPHS[base];
  if (/^[A-Za-z]$/.test(base)) return base;
  const uni = /^uni([0-9A-F]+)$/.exec(base);
  if (uni?.[1] && uni[1].length % 4 === 0) return String.fromCharCode(...(uni[1].match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
  const u = /^u([0-9A-F]{4,6})$/.exec(base);
  if (u?.[1]) return String.fromCodePoint(Math.min(parseInt(u[1], 16), 0x10ffff));
  return '';
}

const winAnsi = new TextDecoder('windows-1252');
const utf16be = new TextDecoder('utf-16be');
const WIN_ANSI = Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : winAnsi.decode(Uint8Array.of(i))));

interface CMap {
  /** Code lengths in bytes, one per codespace range: [length, low, high]. */
  spaces: [number, number, number][];
  map: Map<number, string>;
}

const codeOf = (bytes: Uint8Array) => bytes.reduce((a, c) => a * 256 + c, 0);

export function parseCMap(data: Uint8Array): CMap {
  const lx = new Lexer(data);
  const cmap: CMap = { spaces: [], map: new Map() };
  const strs = (stop: string, each: (vals: (Str | Value[])[]) => void, arity: number) => {
    let vals: (Str | Value[])[] = [];
    for (;;) {
      const v = parseValue(lx);
      if (v === undefined || (v instanceof Op && v.op === stop)) return;
      if (v instanceof Str || Array.isArray(v)) {
        vals.push(v);
        if (vals.length === arity) {
          each(vals);
          vals = [];
        }
      }
    }
  };
  for (let t = lx.next(); t !== undefined; t = lx.next()) {
    if (!(t instanceof Op)) continue;
    if (t.op === 'begincodespacerange') {
      strs('endcodespacerange', ([lo, hi]) => {
        if (lo instanceof Str && hi instanceof Str) cmap.spaces.push([lo.bytes.length, codeOf(lo.bytes), codeOf(hi.bytes)]);
      }, 2);
    } else if (t.op === 'beginbfchar') {
      strs('endbfchar', ([src, dst]) => {
        if (src instanceof Str && dst instanceof Str) cmap.map.set(codeOf(src.bytes), utf16be.decode(dst.bytes));
      }, 2);
    } else if (t.op === 'beginbfrange') {
      strs('endbfrange', ([lo, hi, dst]) => {
        if (!(lo instanceof Str) || !(hi instanceof Str)) return;
        const a = codeOf(lo.bytes);
        const z = Math.min(codeOf(hi.bytes), a + 0xffff);
        for (let c = a; c <= z; c++) {
          if (Array.isArray(dst)) {
            const d = dst[c - a];
            if (d instanceof Str) cmap.map.set(c, utf16be.decode(d.bytes));
          } else if (dst instanceof Str && dst.bytes.length > 0) {
            const d = dst.bytes.slice();
            d[d.length - 1] = (d[d.length - 1] ?? 0) + (c - a);
            cmap.map.set(c, utf16be.decode(d));
          }
        }
      }, 3);
    }
  }
  return cmap;
}

class FontDecoder {
  private table: string[] = WIN_ANSI;
  private cmap: CMap | undefined;
  private cmapReady: Promise<void> | undefined;
  private readonly composite: boolean;

  constructor(
    private readonly pdf: Pdf,
    private readonly dict: Dict,
  ) {
    this.composite = nameOf(dict.get('Subtype')) === 'Type0';
    const enc = pdf.resolve(dict.get('Encoding'));
    const encDict = isDict(enc) ? enc : undefined;
    const base = nameOf(encDict ? encDict.get('BaseEncoding') : enc);
    if (base === 'MacRomanEncoding') {
      const mac = new TextDecoder('macintosh');
      this.table = Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : mac.decode(Uint8Array.of(i))));
    }
    const diffs = pdf.resolve(encDict?.get('Differences'));
    if (Array.isArray(diffs)) {
      this.table = this.table.slice();
      let code = 0;
      for (const d of diffs) {
        if (typeof d === 'number') code = d;
        else if (d instanceof Name && code < 256) this.table[code++] = glyphToUnicode(d.name);
      }
    }
  }

  async ready(): Promise<void> {
    this.cmapReady ??= (async () => {
      const d = await this.pdf.decode(this.pdf.object(this.dict.get('ToUnicode')));
      if (d && !d.unsupported && !d.jpeg) this.cmap = parseCMap(d.data);
    })();
    return this.cmapReady;
  }

  /** Characters for a shown string; codes without a mapping are dropped. */
  decode(bytes: Uint8Array): string {
    let out = '';
    for (let i = 0; i < bytes.length; ) {
      const len = this.codeLength(bytes, i);
      const code = codeOf(bytes.subarray(i, i + len));
      i += len;
      const mapped = this.cmap?.map.get(code);
      if (mapped !== undefined) out += mapped;
      else if (!this.composite) out += this.table[code] ?? '';
    }
    return out;
  }

  private codeLength(bytes: Uint8Array, i: number): number {
    const spaces = this.cmap?.spaces ?? [];
    for (const [len, lo, hi] of spaces) {
      const code = codeOf(bytes.subarray(i, i + len));
      if (i + len <= bytes.length && code >= lo && code <= hi) return len;
    }
    return this.composite ? 2 : 1;
  }
}

// ---------------- page content ----------------

/** Rebuilds reading order well enough for the detectors: new lines and word gaps from positions. */
class TextOut {
  out = '';
  private y = 0;
  private lineX = 0;
  private lineY = 0;
  private pen = 0;
  private sx = 1;
  private sy = 1;
  fontSize = 0;
  leading = 0;

  private em(): number {
    return Math.abs(this.fontSize * this.sx) || 1;
  }

  private gap(s: string): void {
    if (this.out.length > 0 && !/\s$/.test(this.out)) this.out += s;
  }

  beginText(): void {
    this.sx = 1;
    this.sy = 1;
    this.lineX = 0;
    this.lineY = 0;
  }

  moveTo(x: number, y: number): void {
    const em = this.em();
    if (Math.abs(y - this.y) > em * 0.5) this.gap('\n');
    else if (x > this.pen + em * 0.25 || x < this.pen - em) this.gap(' ');
    this.lineX = x;
    this.lineY = y;
    this.pen = x;
    this.y = y;
  }

  setMatrix(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.sx = Math.hypot(a, b) || 1;
    this.sy = Math.hypot(c, d) || 1;
    this.moveTo(e, f);
  }

  translate(tx: number, ty: number): void {
    this.moveTo(this.lineX + tx * this.sx, this.lineY + ty * this.sy);
  }

  nextLine(): void {
    this.translate(0, -this.leading);
  }

  show(text: string): void {
    this.out += text;
    this.pen += text.length * 0.55 * this.em();
  }

  adjust(thousandths: number): void {
    if (thousandths < -180) this.gap(' ');
    this.pen -= (thousandths / 1000) * this.em();
  }

  breakLine(): void {
    this.gap('\n');
  }
}

async function pageText(pdf: Pdf, content: Uint8Array, resources: Dict | undefined, out: TextOut, depth: number, forms: Set<Dict>): Promise<void> {
  const lx = new Lexer(content);
  let stack: Value[] = [];
  let font: FontDecoder | undefined;
  const fonts = pdf.dict(resources?.get('Font'));
  const xobjects = pdf.dict(resources?.get('XObject'));
  const showStr = (v: Value | undefined) => {
    if (v instanceof Str && font) out.show(font.decode(v.bytes));
  };
  for (;;) {
    const v = parseValue(lx);
    if (v === undefined) break;
    if (!(v instanceof Op)) {
      if (stack.length < 64) stack.push(v);
      continue;
    }
    const n = (i: number) => num(stack[stack.length - i]);
    switch (v.op) {
      case 'BT':
        out.beginText();
        break;
      case 'Tf': {
        font = pdf.font(fonts?.get(nameOf(stack[stack.length - 2]) ?? ''));
        await font?.ready();
        out.fontSize = n(1);
        break;
      }
      case 'Tm':
        out.setMatrix(n(6), n(5), n(4), n(3), n(2), n(1));
        break;
      case 'Td':
        out.translate(n(2), n(1));
        break;
      case 'TD':
        out.leading = -n(1);
        out.translate(n(2), n(1));
        break;
      case 'TL':
        out.leading = n(1);
        break;
      case 'T*':
        out.nextLine();
        break;
      case 'Tj':
        showStr(stack[stack.length - 1]);
        break;
      case "'":
      case '"':
        out.nextLine();
        showStr(stack[stack.length - 1]);
        break;
      case 'TJ': {
        const arr = stack[stack.length - 1];
        if (Array.isArray(arr)) {
          for (const el of arr) {
            if (typeof el === 'number') out.adjust(el);
            else showStr(el);
          }
        }
        break;
      }
      case 'Do': {
        const ref = xobjects?.get(nameOf(stack[stack.length - 1]) ?? '');
        const obj = pdf.object(ref);
        const form = pdf.dict(ref);
        if (obj && form && nameOf(form.get('Subtype')) === 'Form' && !forms.has(form) && depth < 8) {
          forms.add(form);
          const d = await pdf.decode(obj);
          out.breakLine();
          if (d && !d.jpeg && !d.unsupported) await pageText(pdf, d.data, pdf.dict(form.get('Resources')) ?? resources, out, depth + 1, forms);
          out.breakLine();
        }
        break;
      }
      case 'BI': {
        // Inline image: skip its binary data up to "EI".
        for (let t = lx.next(); t !== undefined && !(t instanceof Op && t.op === 'ID'); t = lx.next());
        let i = lx.pos + 1;
        while (i < content.length && !(content[i] === 69 && content[i + 1] === 73 && isWs(content[i - 1]) && (i + 2 >= content.length || isWs(content[i + 2])))) i++;
        lx.pos = i + 2;
        break;
      }
    }
    stack = [];
  }
}

// ---------------- images (pages without text) ----------------

export type PdfImage =
  | { kind: 'jpeg'; data: Uint8Array }
  | { kind: 'raw'; data: Uint8Array; width: number; height: number; channels: 1 | 3 };

/** The image for OCR; 'small' for logos and icons, undefined for what cannot be decoded. */
async function pageImage(pdf: Pdf, ref: Value | undefined): Promise<PdfImage | 'small' | undefined> {
  const obj = pdf.object(ref);
  const dict = pdf.dict(ref);
  if (!obj || !dict || nameOf(dict.get('Subtype')) !== 'Image') return undefined;
  const width = num(pdf.resolve(dict.get('Width')));
  const height = num(pdf.resolve(dict.get('Height')));
  if (width * height < MIN_IMAGE_PIXELS) return 'small';
  if (width * height > MAX_IMAGE_PIXELS) return undefined;
  const d = await pdf.decode(obj);
  if (!d || d.unsupported) return undefined;
  if (d.jpeg) return { kind: 'jpeg', data: d.data };

  const mask = pdf.resolve(dict.get('ImageMask')) === true;
  const bpc = mask ? 1 : num(pdf.resolve(dict.get('BitsPerComponent')), 8);
  let cs = pdf.resolve(dict.get('ColorSpace'));
  if (Array.isArray(cs) && nameOf(cs[0]) === 'ICCBased') {
    const n = num(pdf.dict(cs[1])?.get('N'));
    cs = new Name(n === 1 ? 'DeviceGray' : n === 3 ? 'DeviceRGB' : 'other');
  }
  const csName = mask ? 'DeviceGray' : (nameOf(cs) ?? (Array.isArray(cs) ? nameOf(cs[0]) : undefined));
  const channels = csName === 'DeviceGray' || csName === 'CalGray' ? 1 : csName === 'DeviceRGB' || csName === 'CalRGB' ? 3 : 0;
  if (channels === 0 || (bpc !== 8 && !(bpc === 1 && channels === 1))) return undefined;
  if (bpc === 8) {
    if (d.data.length < width * height * channels) return undefined;
    return { kind: 'raw', data: d.data.subarray(0, width * height * channels), width, height, channels };
  }
  // 1 bit per pixel: expand to 8-bit grey. A [1 0] Decode array (or an image mask) inverts.
  const decode = pdf.resolve(dict.get('Decode'));
  const invert = mask || (Array.isArray(decode) && decode[0] === 1);
  const stride = Math.ceil(width / 8);
  if (d.data.length < stride * height) return undefined;
  const grey = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bit = ((d.data[y * stride + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
      grey[y * width + x] = (bit === 1) !== invert ? 255 : 0;
    }
  }
  return { kind: 'raw', data: grey, width, height, channels: 1 };
}

// ---------------- entry point ----------------

export interface PdfContent {
  text: string;
  /** Pages whose text layer is (nearly) empty. */
  scannedPages: number;
  /** Images of the pages without text, for OCR; at most MAX_PDF_OCR_IMAGES. */
  images(): Promise<{ images: PdfImage[]; skipped: number }>;
}

const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '').length;

export async function extractPdf(bytes: Uint8Array): Promise<PdfContent | undefined> {
  const pdf = await Pdf.open(bytes);
  if (!pdf) return undefined;
  const texts: string[] = [];
  const scanned: { resources: Dict | undefined }[] = [];
  for (const { page, resources } of pdf.pages()) {
    const out = new TextOut();
    await pageText(pdf, await pdf.contents(page), resources, out, 0, new Set());
    const text = out.out.trim();
    texts.push(text);
    if (letters(text) < MIN_PAGE_TEXT) scanned.push({ resources });
  }
  return {
    text: texts.join('\n\n'),
    scannedPages: scanned.length,
    async images() {
      const images: PdfImage[] = [];
      let skipped = 0;
      for (const { resources } of scanned) {
        const xobjects = pdf.dict(resources?.get('XObject'));
        for (const ref of xobjects?.values() ?? []) {
          if (nameOf(pdf.dict(ref)?.get('Subtype')) !== 'Image') continue;
          const img = images.length < MAX_PDF_OCR_IMAGES ? await pageImage(pdf, ref) : undefined;
          if (img === 'small') continue;
          if (img) images.push(img);
          else skipped++;
        }
      }
      return { images, skipped };
    },
  };
}
