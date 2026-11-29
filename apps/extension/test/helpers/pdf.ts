// Test helper: builds small PDF files in memory. Objects are numbered from 1 in the order given;
// object 1 should be the catalog. No xref table: the reader under test does not need one.
import { deflateSync } from 'node:zlib';

export type PdfObj = string | { dict: string; stream: string | Uint8Array; flate?: boolean };

const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));

export function pdf(objects: PdfObj[], trailer = '<< /Root 1 0 R >>'): Uint8Array {
  const parts: Uint8Array[] = [latin1('%PDF-1.7\n%âãÏÓ\n')];
  objects.forEach((o, i) => {
    if (typeof o === 'string') {
      parts.push(latin1(`${i + 1} 0 obj\n${o}\nendobj\n`));
      return;
    }
    const raw = typeof o.stream === 'string' ? latin1(o.stream) : o.stream;
    const body = o.flate ? Uint8Array.from(deflateSync(raw)) : raw;
    const dict = o.dict.replace(/^<</, `<< /Length ${body.length}${o.flate ? ' /Filter /FlateDecode' : ''}`);
    parts.push(latin1(`${i + 1} 0 obj\n${dict}\nstream\n`), body, latin1('\nendstream\nendobj\n'));
  });
  parts.push(latin1(`trailer\n${trailer}\n%%EOF\n`));
  return Uint8Array.from(Buffer.concat(parts));
}

/** Catalog, page tree and one page using the given content object and resources. */
export function onePage(content: PdfObj, resources: string, extra: PdfObj[] = []): Uint8Array {
  return pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources ${resources} >>`,
    content,
    ...extra,
  ]);
}
