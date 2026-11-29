// Legacy Word (.doc) and Excel (.xls) text extraction (ADR-0019). Files are built in-test with a
// minimal OLE2 writer; values are generated test vectors from docs/DETECTORS.md.
import { scan } from '@sbg/detectors-tr';
import { describe, expect, it } from 'vitest';
import { extractLegacyText, readCompoundFile } from '../src/content/legacy-office.js';
import { biff, cfb, doc, rec, workbook, xlString } from './helpers/cfb.js';

const TC = ['204', '332', '18148'].join('');
const IBAN = ['TR82', '0082', '1010', '3413', '1647', '5255', '34'].join('');
const CARD = ['4969', '6532', '8710', '1221'].join('');

const le32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

describe('readCompoundFile', () => {
  it('reads streams from the mini stream and from regular sectors', () => {
    const small = new TextEncoder().encode('küçük akış');
    const large = new Uint8Array(9000).map((_, i) => i % 251);
    const file = readCompoundFile(cfb([
      { name: 'Small', data: small },
      { name: 'Large', data: large },
    ]));
    expect(file?.stream('small')).toEqual(small);
    expect(file?.stream('Large')).toEqual(large);
    expect(file?.stream('Missing')).toBeUndefined();
  });

  it('rejects files that are not compound files or are cut short', () => {
    expect(readCompoundFile(new Uint8Array(600))).toBeUndefined();
    const file = cfb([{ name: 'Large', data: new Uint8Array(9000) }]);
    expect(readCompoundFile(file.slice(0, 1024))?.stream('Large')).toBeUndefined();
  });

  it('rejects an unknown sector size', () => {
    const file = cfb([{ name: 'A', data: new Uint8Array(10) }]);
    new DataView(file.buffer).setUint16(30, 13, true);
    expect(readCompoundFile(file)).toBeUndefined();
  });

  it('stops on a sector chain that loops', () => {
    const file = cfb([{ name: 'Large', data: new Uint8Array(9000) }]);
    const view = new DataView(file.buffer);
    // FAT is sector 0; make the stream's first sector point to itself.
    const dirStart = view.getUint32(48, true);
    const start = view.getUint32((dirStart + 1) * 512 + 128 + 116, true);
    view.setUint32(512 + start * 4, start, true);
    expect(readCompoundFile(file)?.stream('Large')).toBeUndefined();
  });
});

describe('extractLegacyText: .doc', () => {
  it('reads 8-bit and UTF-16 pieces in order', () => {
    const text = extractLegacyText(doc(`Kart: ${CARD}\r`, `Müşteri TC: ${TC}\u0007IBAN ${IBAN}\r`), 'doc');
    expect(text).toContain(`Kart: ${CARD}`);
    expect(text).toContain(`Müşteri TC: ${TC}`);
    expect(scan(text ?? '').counts).toEqual({ card: 1, tckn: 1, iban: 1 });
  });

  it('turns control characters into separators', () => {
    const text = extractLegacyText(doc('a\u0013HYPERLINK\u0014b\u0015c', '\u000bd\u0007e'), 'doc');
    expect(text).toBe('a HYPERLINK b c\nd\te');
  });

  it('gives up on encrypted, pre-97 and malformed documents', () => {
    expect(extractLegacyText(doc('x', 'y', { encrypted: true }), 'doc')).toBeUndefined();
    expect(extractLegacyText(doc('x', 'y', { nFib: 0x65 }), 'doc')).toBeUndefined();
    expect(extractLegacyText(cfb([{ name: 'WordDocument', data: new Uint8Array(1024) }]), 'doc')).toBeUndefined();
    expect(extractLegacyText(cfb([{ name: 'Other', data: new Uint8Array(10) }]), 'doc')).toBeUndefined();
    expect(extractLegacyText(new Uint8Array(10), 'doc')).toBeUndefined();
  });

  it('gives up when the table stream is missing or the piece table is out of range', () => {
    const file = doc('x', 'y');
    const word = readCompoundFile(file)?.stream('WordDocument') ?? new Uint8Array();
    expect(extractLegacyText(cfb([{ name: 'WordDocument', data: word }]), 'doc')).toBeUndefined();
    const broken = word.slice();
    new DataView(broken.buffer).setUint32(0x1a2, 60_000, true);
    const table = readCompoundFile(file)?.stream('1Table') ?? new Uint8Array();
    expect(extractLegacyText(cfb([{ name: 'WordDocument', data: broken }, { name: '1Table', data: table }]), 'doc')).toBeUndefined();
  });
});

describe('extractLegacyText: .xls', () => {
  const sst = (strings: number[][]) => rec(0x00fc, [...le32(strings.length), ...le32(strings.length), ...strings.flat()]);

  it('reads shared strings and numbers cell by cell, one row per line', () => {
    const file = workbook([
      biff.bof(0x0005),
      sst([xlString('Ad'), xlString('IBAN'), xlString('Şükrü Çelik', { rich: 1, ext: 4 }), xlString(IBAN)]),
      biff.eof(),
      biff.bof(0x0010),
      biff.labelSst(0, 0, 0),
      biff.labelSst(0, 1, 1),
      biff.labelSst(1, 0, 2),
      biff.labelSst(1, 1, 3),
      biff.number(2, 0, Number(TC)),
      biff.rk(3, 0, (42 << 2) | 2),
      biff.mulrk(4, 0, [(7 << 2) | 2 | 1, 0x3ff00000]),
      biff.formulaNumber(5, 0, 12.5),
      biff.formulaString(5, 1),
      biff.label(6, 0, 'not'),
      biff.labelSst(7, 0, 99),
      biff.eof(),
    ]);
    const text = extractLegacyText(file, 'xls');
    expect(text).toContain('Ad\tIBAN\nŞükrü Çelik\t' + IBAN);
    expect(text).toContain(`\n${TC}\n42\n0.07\t1\n12.5\nnot`);
    expect(scan(text ?? '').counts).toEqual({ tckn: 1, iban: 1 });
  });

  it('follows a shared string across CONTINUE records, including a switch to UTF-16', () => {
    const first = [...le32(2), ...le32(2), ...xlString('kart'), 11, 0, 0, ...[...'TC: 2043'].map((c) => c.charCodeAt(0))];
    const rest = [...'3218148'].flatMap((c) => [c.charCodeAt(0), 0]);
    const file = workbook([
      biff.bof(0x0005),
      rec(0x00fc, first),
      rec(0x003c, [1, ...rest.slice(0, 6)]),
      rec(0x003c, [1, ...rest.slice(6)]),
      biff.eof(),
      biff.bof(0x0010),
      biff.labelSst(0, 0, 0),
      biff.labelSst(0, 1, 1),
      biff.eof(),
    ]);
    // The header says 11 characters: 8 in the SST record, the last 3 as UTF-16 in the first CONTINUE.
    const text = extractLegacyText(file, 'xls');
    expect(text).toBe('kart\tTC: 2043321');
  });

  it('gives up on encrypted, BIFF5 and malformed workbooks', () => {
    expect(extractLegacyText(workbook([biff.bof(0x0005), biff.filepass(), biff.eof()]), 'xls')).toBeUndefined();
    const biff5 = rec(0x0809, [0, 5, 5, 0]);
    expect(extractLegacyText(workbook([biff5, biff.eof()]), 'xls')).toBeUndefined();
    expect(extractLegacyText(cfb([{ name: 'Book', data: new Uint8Array(biff.eof()) }]), 'xls')).toBeUndefined();
    // A record that runs past the end of the stream.
    expect(extractLegacyText(workbook([biff.bof(0x0005), [0x03, 0x02, 0xff, 0x00, 1, 2]]), 'xls')).toBe('');
  });

  it('ignores unknown extensions', () => {
    expect(extractLegacyText(doc('x', 'y'), 'ppt')).toBeUndefined();
  });
});
