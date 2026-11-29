// Text from Office Open XML (.docx, .xlsx, .pptx) and OpenDocument (.odt, .ods, .odp) files, read
// on the device so the DLP detectors can scan them (ADR-0018). These formats are zip archives of
// XML; only the parts that hold the document's text are inflated. Anything unexpected (not a zip,
// zip64, encryption, an unknown compression method, a part over the size budget) returns
// undefined and the caller treats the file as not scannable (fail-open, as before).

export const OFFICE_FILE_EXT = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp']);
/** Compressed file size limit. */
export const MAX_OFFICE_FILE_BYTES = 20 * 1024 * 1024;
/** Total inflated XML read from one file: a zip bomb stops here. */
export const MAX_OFFICE_XML_BYTES = 40 * 1024 * 1024;
const MAX_ENTRIES = 20_000;

/** Which archive entries hold text, per extension. */
const TEXT_PARTS: Record<string, RegExp> = {
  docx: /^word\/(?:document|footnotes|endnotes|comments|header\d*|footer\d*)\.xml$/,
  xlsx: /^xl\/(?:sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/,
  pptx: /^ppt\/(?:slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/,
  odt: /^content\.xml$/,
  ods: /^content\.xml$/,
  odp: /^content\.xml$/,
};

interface Entry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  localOffset: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

/** Central directory entries, or undefined if this is not a plain (non-zip64) zip. */
function readDirectory(b: Uint8Array): Entry[] | undefined {
  // End of central directory: 22 bytes plus a comment of up to 65,535 bytes.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return undefined;
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  if (count === 0xffff || p === 0xffffffff || count > MAX_ENTRIES) return undefined;
  const entries: Entry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) return undefined;
    const nameLen = u16(b, p + 28);
    entries.push({
      flags: u16(b, p + 8),
      method: u16(b, p + 10),
      compressedSize: u32(b, p + 20),
      localOffset: u32(b, p + 42),
      name: decoder.decode(b.subarray(p + 46, p + 46 + nameLen)),
    });
    p += 46 + nameLen + u16(b, p + 30) + u16(b, p + 32);
  }
  return entries;
}

/** Inflates one entry, reading at most `budget` bytes; undefined if it does not fit or is invalid. */
async function inflate(b: Uint8Array, e: Entry, budget: number): Promise<Uint8Array | undefined> {
  const o = e.localOffset;
  if (o + 30 > b.length || u32(b, o) !== 0x04034b50 || (e.flags & 0x1) !== 0) return undefined;
  const start = o + 30 + u16(b, o + 26) + u16(b, o + 28);
  const data = b.subarray(start, start + e.compressedSize);
  if (data.length !== e.compressedSize) return undefined;
  if (e.method === 0) return data.length <= budget ? data : undefined;
  if (e.method !== 8) return undefined;

  const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > budget) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } catch {
    return undefined;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]{2,4});/g, (whole, ref: string) => {
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[ref] ?? whole;
  });
}

/**
 * Visible text of one XML part. Runs inside a paragraph are joined without a separator (Word may
 * split "20433218148" over several runs); paragraphs, cells, rows and line breaks become separators.
 * In a worksheet, a cell of type "s" holds an index into the shared strings, not text: skipped.
 */
export function xmlText(xml: string, sheet = false): string {
  const src = sheet
    ? xml.replace(/<c\b([^>]{0,1024})>(?:<v>\d{1,10}<\/v>|)<\/c>/g, (cell, attrs: string) => (/\st="s"/.test(attrs) ? ' ' : cell))
    : xml;
  return decodeEntities(
    src
      .replace(/<\/(?:w:p|a:p|text:p|text:h|si|c|row|table:table-cell)>|<(?:w:br|w:tab|w:cr|a:br|text:tab|text:line-break|text:s)\b[^>]*\/>/g, '\n')
      .replace(/<[^>]{0,4096}>/g, ''),
  );
}

/** Text of an Office or OpenDocument file, or undefined if it cannot be read safely. */
export async function extractOfficeText(bytes: Uint8Array, ext: string): Promise<string | undefined> {
  const parts = TEXT_PARTS[ext];
  if (parts === undefined || bytes.length > MAX_OFFICE_FILE_BYTES) return undefined;
  const entries = readDirectory(bytes);
  if (entries === undefined) return undefined;
  const wanted = entries.filter((e) => parts.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (wanted.length === 0) return undefined;

  const decoder = new TextDecoder();
  const texts: string[] = [];
  let budget = MAX_OFFICE_XML_BYTES;
  for (const e of wanted) {
    const xml = await inflate(bytes, e, budget);
    if (xml === undefined) return undefined;
    budget -= xml.length;
    texts.push(xmlText(decoder.decode(xml), e.name.startsWith('xl/worksheets/')));
  }
  return texts.join('\n');
}
