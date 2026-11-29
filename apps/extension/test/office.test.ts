// Office / OpenDocument text extraction (ADR-0018). Files are built in-test with a minimal zip
// writer; values are generated test vectors from docs/DETECTORS.md.
import { scan } from '@sbg/detectors-tr';
import { describe, expect, it } from 'vitest';
import { MAX_OFFICE_XML_BYTES, OFFICE_FILE_EXT, extractOfficeText, xmlText } from '../src/content/office.js';
import { zip } from './helpers/zip.js';

const docx = (body: string) =>
  zip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: `<w:document><w:body>${body}</w:body></w:document>` },
  ]);

describe('extractOfficeText', () => {
  it('reads a Word document, joining runs that split a number', async () => {
    const file = docx('<w:p><w:r><w:t>Müşteri TC: 2043</w:t></w:r><w:r><w:t>3218148</w:t></w:r></w:p><w:p><w:r><w:t>Teşekkürler</w:t></w:r></w:p>');
    const text = await extractOfficeText(file, 'docx');
    expect(text).toContain('Müşteri TC: 20433218148');
    expect(scan(text ?? '').counts).toEqual({ tckn: 1 });
  });

  it('reads headers, footers and comments of a Word document', async () => {
    const file = zip([
      { name: 'word/document.xml', data: '<w:p><w:t>gövde</w:t></w:p>' },
      { name: 'word/footer1.xml', data: '<w:p><w:t>IBAN TR820082101034131647525534</w:t></w:p>' },
      { name: 'word/comments.xml', data: '<w:p><w:t>kart 4969653287101221</w:t></w:p>' },
      { name: 'word/styles.xml', data: '<w:t>TC 20433218148</w:t>' },
    ]);
    expect(scan((await extractOfficeText(file, 'docx')) ?? '').counts).toEqual({ iban: 1, card: 1 });
  });

  it('reads an Excel workbook: shared strings and numeric cells, not shared-string indexes', async () => {
    const file = zip([
      { name: 'xl/sharedStrings.xml', data: '<sst><si><t>ad</t></si><si><t>kart</t></si><si><t>4969653287101221</t></si></sst>' },
      {
        name: 'xl/worksheets/sheet1.xml',
        data:
          '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
          '<row r="2"><c r="A2"><v>20433218148</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="inlineStr"><is><t>TR820082101034131647525534</t></is></c></row></sheetData></worksheet>',
      },
      { name: 'xl/styles.xml', data: '<v>70013389034</v>' },
    ]);
    const text = (await extractOfficeText(file, 'xlsx')) ?? '';
    expect(scan(text).counts).toEqual({ tckn: 1, card: 1, iban: 1 });
    expect(text).not.toMatch(/(^|\s)[012](\s|$)/); // the indexes 0, 1, 2 are not text
  });

  it('reads PowerPoint slides and notes', async () => {
    const file = zip([
      { name: 'ppt/slides/slide1.xml', data: '<p:sld><a:p><a:r><a:t>Vergi No: </a:t></a:r><a:r><a:t>2654235111</a:t></a:r></a:p></p:sld>' },
      { name: 'ppt/notesSlides/notesSlide1.xml', data: '<a:p><a:t>TC 20433218148</a:t></a:p>' },
    ]);
    expect(scan((await extractOfficeText(file, 'pptx')) ?? '').counts).toEqual({ vkn: 1, tckn: 1 });
  });

  it.each(['odt', 'ods', 'odp'])('reads OpenDocument (.%s) content.xml', async (ext) => {
    const file = zip([{ name: 'content.xml', data: '<office:text><text:p>kart <text:span>4969653287101221</text:span></text:p></office:text>' }]);
    expect(scan((await extractOfficeText(file, ext)) ?? '').counts).toEqual({ card: 1 });
  });

  it('reads stored (uncompressed) entries and an archive comment', async () => {
    const file = zip([{ name: 'word/document.xml', data: '<w:p><w:t>TC 20433218148</w:t></w:p>', store: true }], { comment: 'x'.repeat(300) });
    expect(scan((await extractOfficeText(file, 'docx')) ?? '').counts).toEqual({ tckn: 1 });
  });

  it('finds a secret in a Word document', async () => {
    const token = ['gh', 'p_', 'AbCdEf0123'.repeat(4).slice(0, 36)].join('');
    expect(scan((await extractOfficeText(docx(`<w:p><w:t>token: ${token}</w:t></w:p>`), 'docx')) ?? '').counts).toEqual({ secret: 1 });
  });

  it.each([
    ['not a zip', new TextEncoder().encode('just text, no archive here at all')],
    ['an empty file', new Uint8Array(0)],
    ['a zip without text parts', zip([{ name: 'word/styles.xml', data: '<w:t>x</w:t>' }])],
    ['a zip with a broken central directory', (() => { const z = docx('<w:t>x</w:t>'); z[z.length - 6] = 0xff; return z; })()],
  ])('returns undefined for %s', async (_name, bytes) => {
    expect(await extractOfficeText(bytes, 'docx')).toBeUndefined();
  });

  it('returns undefined for an unknown extension or an unsupported method', async () => {
    expect(await extractOfficeText(docx('<w:t>x</w:t>'), 'doc')).toBeUndefined();
    const z = docx('<w:t>x</w:t>');
    const view = Buffer.from(z.buffer);
    const dir = view.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), 0);
    const second = view.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dir + 4);
    view.writeUInt16LE(12, second + 10); // bzip2
    expect(await extractOfficeText(new Uint8Array(view), 'docx')).toBeUndefined();
  });

  it('returns undefined for encrypted entries and corrupt deflate data', async () => {
    const enc = docx('<w:t>x</w:t>');
    const v = Buffer.from(enc.buffer);
    const local = v.indexOf(Buffer.from('word/document.xml')) - 30;
    const central = v.lastIndexOf(Buffer.from('word/document.xml')) - 46;
    v.writeUInt16LE(1, central + 8);
    expect(await extractOfficeText(new Uint8Array(v), 'docx')).toBeUndefined();
    v.writeUInt16LE(0, central + 8);
    v.fill(0xff, local + 30 + 17, local + 30 + 17 + 4);
    expect(await extractOfficeText(new Uint8Array(v), 'docx')).toBeUndefined();
  });

  it('stops at the inflated-size budget (zip bomb)', async () => {
    const big = new Uint8Array(MAX_OFFICE_XML_BYTES + 1024).fill(0x20);
    const bomb = zip([{ name: 'word/document.xml', data: big }]);
    expect(bomb.length).toBeLessThan(200_000);
    expect(await extractOfficeText(bomb, 'docx')).toBeUndefined();
    const stored = zip([
      { name: 'word/document.xml', data: new Uint8Array(MAX_OFFICE_XML_BYTES - 10).fill(0x20) },
      { name: 'word/footer1.xml', data: '<w:t>0123456789abcdef</w:t>', store: true },
    ]);
    expect(await extractOfficeText(stored, 'docx')).toBeUndefined();
  });

  it('lists the supported extensions', () => {
    expect([...OFFICE_FILE_EXT].sort()).toEqual(['docx', 'odp', 'ods', 'odt', 'pptx', 'xlsx']);
  });
});

describe('xmlText', () => {
  it('decodes entities and keeps unknown ones', () => {
    expect(xmlText('<t>a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &#287; &#x15F; &nbsp; &#99999999;</t>')).toBe(
      'a & b <c> "d" \'e\' ğ ş &nbsp; &#99999999;',
    );
  });
  it('turns breaks and tabs into separators', () => {
    expect(xmlText('<w:p><w:t>a</w:t><w:br/><w:t>b</w:t><w:tab/><w:t>c</w:t></w:p>')).toBe('a\nb\nc\n');
  });
});
