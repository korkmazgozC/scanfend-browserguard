// PDF text and scanned-page image extraction (ADR-0019). Files are built in-test with a minimal PDF
// writer; values are generated test vectors from docs/DETECTORS.md.
import { scan } from '@sbg/detectors-tr';
import { describe, expect, it } from 'vitest';
import { MAX_PDF_OCR_IMAGES, extractPdf, glyphToUnicode, parseCMap } from '../src/content/pdf.js';
import { type PdfObj, onePage, pdf } from './helpers/pdf.js';

const TC = ['204', '332', '18148'].join('');
const IBAN = ['TR82', '0082', '1010', '3413', '1647', '5255', '34'].join('');
const CARD = ['4969', '6532', '8710', '1221'].join('');
const HELV = '<< /Font << /F1 5 0 R >> >>';
const helvetica = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';

const textOf = async (file: Uint8Array) => (await extractPdf(file))?.text ?? '';
const enc = (s: string) => new TextEncoder().encode(s);

describe('extractPdf: text', () => {
  it('reads text shown with Tj, TJ and the quote operators, line by line', async () => {
    const content = `BT /F1 12 Tf 72 760 Td (M\\374\\376teri TC: ${TC}) Tj 0 -14 Td [(IBAN ) -20 (${IBAN.slice(0, 10)}) 5 (${IBAN.slice(10)})] TJ 14 TL (kart ${CARD}) ' 0 0 (bitti) " ET`;
    const text = await textOf(onePage({ dict: '<< >>', stream: content }, HELV, [helvetica]));
    expect(text).toContain(`Müþteri TC: ${TC}\nIBAN ${IBAN}\nkart ${CARD}\nbitti`);
    expect(scan(text).counts).toEqual({ tckn: 1, iban: 1, card: 1 });
  });

  it('inflates compressed content and finds fonts inside object streams', async () => {
    const objstm = '7 0 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
    const file = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Contents [4 0 R 5 0 R] /Resources << /Font << /F1 7 0 R >> >> >>',
      // Content may be split between streams at any token boundary.
      { dict: '<< >>', stream: 'BT /F1 10 Tf 1 0 0 1 50 700 Tm', flate: true },
      { dict: '<< >>', stream: `(TC ${TC}) Tj ET`, flate: true },
      { dict: `<< /Type /ObjStm /N 1 /First ${objstm.indexOf('<<')} >>`, stream: objstm, flate: true },
    ]);
    expect(scan(await textOf(file)).counts).toEqual({ tckn: 1 });
  });

  it('maps composite (Type0) fonts through their ToUnicode CMap', async () => {
    const cmap = [
      '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
      '1 begincodespacerange <0000> <FFFF> endcodespacerange',
      '2 beginbfchar <0020> <011F> <0021> <0020> endbfchar',
      '2 beginbfrange <0001> <000A> <0030> <0041> <0042> [<0054> <0052>] endbfrange',
      'endcmap end end',
    ].join('\n');
    const code = (s: string) => [...s].map((c) => (c === ' ' ? '0021' : c === 'ğ' ? '0020' : c === 'T' ? '0041' : c === 'R' ? '0042' : (Number(c) + 1).toString(16).padStart(4, '0'))).join('');
    const content = `BT /F1 9 Tf 40 500 Td <${code(`ğ ${IBAN}`)}> Tj ET`;
    const file = onePage({ dict: '<< >>', stream: content }, HELV, [
      '<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /ToUnicode 6 0 R >>',
      { dict: '<< >>', stream: cmap, flate: true },
    ]);
    const text = await textOf(file);
    expect(text).toBe(`ğ ${IBAN}`);
  });

  it('applies Differences to a simple font, including Turkish glyph names', async () => {
    const font = '<< /Type /Font /Subtype /Type1 /Encoding << /BaseEncoding /MacRomanEncoding /Differences [128 /Scedilla /uni0130 /dotlessi.alt /g123] >> >>';
    const content = 'BT /F1 12 Tf 10 10 Td <8081828341> Tj ET';
    expect(await textOf(onePage({ dict: '<< >>', stream: content }, HELV, [font]))).toBe('ŞİıA');
  });

  it('joins glyphs placed one by one and separates distant words', async () => {
    const digits = [...TC].map((d, i) => `${i === 0 ? 100 : 6.6} 0 Td (${d}) Tj`).join(' ');
    const content = `BT /F1 12 Tf ${digits} 200 0 Td (sonra) Tj -400 0 Td (geri) Tj ET`;
    const text = await textOf(onePage({ dict: '<< >>', stream: content }, HELV, [helvetica]));
    expect(text).toBe(`${TC} sonra geri`);
    expect(scan(text).counts).toEqual({ tckn: 1 });
  });

  it('follows form XObjects once, and skips inline images', async () => {
    const content = 'q BI /W 4 /H 1 /BPC 8 /CS /G ID \u0000EI)(ÿ EI Q BT /F1 12 Tf 0 0 Td (sayfa) Tj ET /Fm1 Do /Fm1 Do';
    const file = onePage({ dict: '<< >>', stream: content }, '<< /Font << /F1 5 0 R >> /XObject << /Fm1 6 0 R >> >>', [
      helvetica,
      { dict: '<< /Type /XObject /Subtype /Form >>', stream: `BT /F1 12 Tf 0 0 Td (kart ${CARD}) Tj ET /Fm1 Do` },
    ]);
    expect(await textOf(file)).toBe(`sayfa\nkart ${CARD}`);
  });

  it('reads ASCIIHex and ASCII85 streams', async () => {
    const hex = Buffer.from(`BT /F1 12 Tf (${TC}) Tj ET`).toString('hex').replace(/(..)/g, '$1 ');
    const a85 = '<~87cURD]i,"Ebo80~>'; // "Hello World"
    const file = pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 /Resources << /Font << /F1 5 0 R >> >> >>',
      '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>',
      { dict: '<< /Filter /ASCIIHexDecode >>', stream: `${hex}>` },
      helvetica,
      '<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>',
      { dict: '<< /Filter [/ASCII85Decode] >>', stream: a85.slice(2) },
    ]);
    const text = await textOf(file);
    expect(text.startsWith(TC)).toBe(true);
  });

  it('keeps text from a truncated compressed stream', async () => {
    // Enough filler that the inflater hands out the start before it reaches the cut.
    const filler = Array.from({ length: 300_000 }, (_, i) => String.fromCharCode(97 + ((i * i * 7919) % 26))).join('');
    const file = onePage({ dict: '<< >>', stream: `BT /F1 12 Tf (TC ${TC}) Tj ET ${filler}`, flate: true }, HELV, [helvetica]);
    const at = Buffer.from(file).indexOf('endstream');
    const cut = Uint8Array.from([...file.subarray(0, at - 40), ...enc('\nendstream\nendobj\n'), ...file.subarray(at + 'endstream\nendobj\n'.length)]);
    expect(scan(await textOf(cut)).counts).toEqual({ tckn: 1 });
  });

  it('finds pages without a page tree, and streams whose Length is wrong', async () => {
    const file = pdf(['<< /Type /Page /Contents 2 0 R /Resources << /Font << /F1 3 0 R >> >> >>', { dict: '<< /Length 3 >>', stream: `BT /F1 12 Tf (${CARD}) Tj ET` }, helvetica]);
    const fixed = Buffer.from(file).toString('latin1').replace(/\/Length \d+ \/Length 3/, '/Length 3');
    expect(await textOf(Uint8Array.from(Buffer.from(fixed, 'latin1')))).toBe(CARD);
  });

  it('gives up on encrypted files and on files that are not PDFs', async () => {
    const file = pdf(['<< /Type /Catalog >>'], '<< /Root 1 0 R /Encrypt 2 0 R >>');
    expect(await extractPdf(file)).toBeUndefined();
    expect(await extractPdf(enc('not a pdf'))).toBeUndefined();
  });

  it('drops text it cannot map and ignores unsupported filters', async () => {
    const file = onePage({ dict: '<< /Filter /LZWDecode >>', stream: 'BT /F1 12 Tf (x) Tj ET' }, HELV, [helvetica]);
    expect(await textOf(file)).toBe('');
    const noMap = onePage({ dict: '<< >>', stream: 'BT /F1 12 Tf <0041> Tj (y) Tj ET' }, HELV, ['<< /Type /Font /Subtype /Type0 >>']);
    expect(await textOf(noMap)).toBe('');
  });
});

describe('extractPdf: scanned pages', () => {
  const imgPage = (xobjects: string, extra: PdfObj[]) =>
    pdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /XObject << ${xobjects} >> >> >>`,
      { dict: '<< >>', stream: 'q 595 0 0 842 0 0 cm /Im1 Do Q' },
      ...extra,
    ]);

  it('hands a JPEG page image to OCR untouched', async () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const file = imgPage('/Im1 5 0 R /Logo 6 0 R', [
      { dict: '<< /Type /XObject /Subtype /Image /Width 1000 /Height 1400 /Filter /DCTDecode >>', stream: jpeg },
      { dict: '<< /Type /XObject /Subtype /Image /Width 50 /Height 50 /Filter /DCTDecode >>', stream: jpeg },
    ]);
    const content = await extractPdf(file);
    expect(content?.scannedPages).toBe(1);
    expect(await content?.images()).toEqual({ images: [{ kind: 'jpeg', data: jpeg }], skipped: 0 });
  });

  it('decodes 8-bit grey and RGB images, with PNG predictors', async () => {
    const w = 400;
    const h = 300;
    const rows: number[] = [];
    for (let y = 0; y < h; y++) rows.push(2, ...new Array<number>(w).fill(y === 0 ? 10 : 1)); // "Up" predictor
    const rgb = new Uint8Array(w * h * 3).fill(7);
    const file = imgPage('/Im1 5 0 R /Im2 6 0 R', [
      { dict: `<< /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 8 /ColorSpace /DeviceGray /DecodeParms << /Predictor 12 /Columns ${w} >> >>`, stream: Uint8Array.from(rows), flate: true },
      { dict: `<< /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 8 /ColorSpace [/ICCBased 7 0 R] >>`, stream: rgb, flate: true },
      '<< /N 3 >>',
    ]);
    const { images } = (await (await extractPdf(file))?.images()) ?? { images: [] };
    expect(images.map((i) => i.kind === 'raw' && [i.channels, i.data[0], i.data[i.data.length - 1]])).toEqual([
      [1, 10, (10 + h - 1) & 0xff],
      [3, 7, 7],
    ]);
  });

  it('expands 1-bit scans to grey, honouring an inverting Decode array', async () => {
    const w = 400;
    const h = 260;
    const bits = new Uint8Array(Math.ceil(w / 8) * h).fill(0b10000000);
    const file = imgPage('/Im1 5 0 R /Im2 6 0 R', [
      { dict: `<< /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 1 /ColorSpace /DeviceGray >>`, stream: bits, flate: true },
      { dict: `<< /Subtype /Image /Width ${w} /Height ${h} /ImageMask true >>`, stream: bits, flate: true },
    ]);
    const { images } = (await (await extractPdf(file))?.images()) ?? { images: [] };
    expect(images.map((i) => i.kind === 'raw' && [i.data[0], i.data[1]])).toEqual([
      [255, 0],
      [0, 255],
    ]);
  });

  it('counts images it cannot decode, and stops after the OCR limit', async () => {
    const many = Array.from({ length: MAX_PDF_OCR_IMAGES + 2 }, (_, i) => `/I${i} 5 0 R`).join(' ');
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const file = imgPage(`${many} /Fax 6 0 R /Cmyk 7 0 R /Short 8 0 R /Huge 9 0 R`, [
      { dict: '<< /Subtype /Image /Width 1000 /Height 1000 /Filter /DCTDecode >>', stream: jpeg },
      { dict: '<< /Subtype /Image /Width 1000 /Height 1000 /Filter /CCITTFaxDecode >>', stream: 'x' },
      { dict: '<< /Subtype /Image /Width 1000 /Height 1000 /BitsPerComponent 8 /ColorSpace /DeviceCMYK >>', stream: 'x' },
      { dict: '<< /Subtype /Image /Width 1000 /Height 1000 /BitsPerComponent 8 /ColorSpace /DeviceGray >>', stream: 'x' },
      { dict: '<< /Subtype /Image /Width 10000 /Height 10000 /Filter /DCTDecode >>', stream: jpeg },
    ]);
    const res = await (await extractPdf(file))?.images();
    expect(res?.images).toHaveLength(MAX_PDF_OCR_IMAGES);
    expect(res?.skipped).toBe(6);
  });

  it('does not treat a page with text as scanned', async () => {
    const file = onePage({ dict: '<< >>', stream: `BT /F1 12 Tf (Bu sayfada yeterince metin var ${TC}) Tj ET` }, HELV, [helvetica]);
    const content = await extractPdf(file);
    expect(content?.scannedPages).toBe(0);
    expect(await content?.images()).toEqual({ images: [], skipped: 0 });
  });
});

describe('helpers', () => {
  it('maps glyph names', () => {
    expect(['gbreve', 'Idotaccent', 'uni011F0130', 'u1F600', 'five.osf', 'q', 'g42'].map(glyphToUnicode)).toEqual(['ğ', 'İ', 'ğİ', '😀', '5', 'q', '']);
  });

  it('parses CMaps with one- and two-byte codespaces', () => {
    const cmap = parseCMap(enc('begincodespacerange <00> <7F> <8000> <FFFF> endcodespacerange 1 beginbfchar <41> <0058> endbfchar'));
    expect(cmap.spaces).toEqual([
      [1, 0, 0x7f],
      [2, 0x8000, 0xffff],
    ]);
    expect(cmap.map.get(0x41)).toBe('X');
  });
});
