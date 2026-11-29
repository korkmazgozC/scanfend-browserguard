// ADR-0016: CRX3 packaging for installs outside the stores. The header is parsed back and the
// signature verified exactly as Chrome does (crx_file::Verify).
import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { crxId, extensionId, packCrx3, updateManifest } from '../tools/crx.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const spki = publicKey.export({ type: 'spki', format: 'der' });

function varint(buf: Buffer, at: number): [number, number] {
  let v = 0;
  let shift = 0;
  for (let i = at; ; i++) {
    const b = buf[i] ?? 0;
    v += (b & 0x7f) * 2 ** shift;
    shift += 7;
    if (b < 0x80) return [v, i + 1];
  }
}

/** Minimal protobuf reader: field number -> list of length-delimited values. */
function fields(buf: Buffer): Map<number, Buffer[]> {
  const out = new Map<number, Buffer[]>();
  let i = 0;
  while (i < buf.length) {
    const [tag, a] = varint(buf, i);
    expect(tag & 7).toBe(2);
    const [len, b] = varint(buf, a);
    const list = out.get(Math.floor(tag / 8)) ?? [];
    list.push(buf.subarray(b, b + len));
    out.set(Math.floor(tag / 8), list);
    i = b + len;
  }
  return out;
}

describe('CRX3', () => {
  const zip = Buffer.from('PK\u0003\u0004 not really a zip, the format does not care');
  const crx = packCrx3(zip, pem);

  it('has the Cr24 v3 frame with the archive at the end', () => {
    expect(crx.subarray(0, 4).toString('latin1')).toBe('Cr24');
    expect(crx.readUInt32LE(4)).toBe(3);
    const headerLen = crx.readUInt32LE(8);
    expect(crx.subarray(12 + headerLen)).toEqual(zip);
  });

  it('carries the public key, the crx id and a signature Chrome accepts', () => {
    const header = fields(crx.subarray(12, 12 + crx.readUInt32LE(8)));
    const proof = fields(header.get(2)?.[0] ?? Buffer.alloc(0));
    expect(proof.get(1)?.[0]).toEqual(spki);
    const signedData = header.get(10000)?.[0] ?? Buffer.alloc(0);
    expect(fields(signedData).get(1)?.[0]).toEqual(createHash('sha256').update(spki).digest().subarray(0, 16));

    const len = Buffer.alloc(4);
    len.writeUInt32LE(signedData.length);
    const verify = createVerify('sha256');
    verify.update(Buffer.from('CRX3 SignedData\x00', 'latin1'));
    verify.update(len);
    verify.update(signedData);
    verify.update(zip);
    expect(verify.verify(publicKey, proof.get(2)?.[0] ?? Buffer.alloc(0))).toBe(true);
  });

  it('derives the extension id from the public key (a-p alphabet)', () => {
    const id = extensionId(spki);
    expect(id).toMatch(/^[a-p]{32}$/);
    expect(crxId(spki).toString('hex').replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)))).toBe(id);
  });

  it('writes an update manifest that names the id, version and download URL', () => {
    const xml = updateManifest({ appId: 'a'.repeat(32), version: '0.2.0', codebase: 'https://example.com/x-0.2.0.crx' });
    expect(xml).toContain("<app appid='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'>");
    expect(xml).toContain("<updatecheck codebase='https://example.com/x-0.2.0.crx' version='0.2.0' />");
    expect(() => updateManifest({ appId: 'x', version: '0.2.0', codebase: 'https://e.com/a.crx' })).toThrow();
    expect(() => updateManifest({ appId: 'a'.repeat(32), version: '0.2', codebase: "https://e.com/a'.crx" })).toThrow();
  });
});

describe('signing.json', () => {
  it('names the id that its public key produces and a GitHub "latest" update URL', async () => {
    const { readFileSync } = await import('node:fs');
    const s = JSON.parse(readFileSync(new URL('../signing.json', import.meta.url), 'utf8')) as { extensionId: string; publicKey: string; updateUrl: string };
    expect(extensionId(Buffer.from(s.publicKey, 'base64'))).toBe(s.extensionId);
    expect(s.updateUrl).toBe('https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml');
  });
});
