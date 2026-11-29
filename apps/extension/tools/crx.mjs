// CRX3 packaging and update manifests for installs outside the browser stores (ADR-0016).
// Format: "Cr24", version 3, header length, CrxFileHeader (protobuf), then the zip archive.
// The private key is read from a file or the CRX_PRIVATE_KEY environment variable and is never
// written anywhere.
import { createHash, createPrivateKey, createPublicKey, createSign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function varint(n) {
  const out = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return Buffer.from(out);
}

/** Length-delimited protobuf field (wire type 2). */
function bytesField(field, value) {
  return Buffer.concat([varint(field * 8 + 2), varint(value.length), value]);
}

/** First 16 bytes of SHA-256 of the DER SubjectPublicKeyInfo. */
export function crxId(spkiDer) {
  return createHash('sha256').update(spkiDer).digest().subarray(0, 16);
}

/** Chrome's extension id: the crx id in hex, written with the letters a-p. */
export function extensionId(spkiDer) {
  return crxId(spkiDer)
    .toString('hex')
    .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
}

export function publicKeyDer(privateKeyPem) {
  return createPublicKey(createPrivateKey(privateKeyPem)).export({ type: 'spki', format: 'der' });
}

export function packCrx3(zip, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem);
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const signedData = bytesField(1, crxId(spki)); // SignedData { crx_id = 1 }
  const len = Buffer.alloc(4);
  len.writeUInt32LE(signedData.length);
  const signer = createSign('sha256');
  signer.update(Buffer.from('CRX3 SignedData\x00', 'latin1'));
  signer.update(len);
  signer.update(signedData);
  signer.update(zip);
  const signature = signer.sign(key); // RSASSA-PKCS1-v1_5
  const proof = Buffer.concat([bytesField(1, spki), bytesField(2, signature)]); // AsymmetricKeyProof
  // CrxFileHeader { sha256_with_rsa = 2; signed_header_data = 10000 }
  const header = Buffer.concat([bytesField(2, proof), bytesField(10000, signedData)]);
  const frame = Buffer.alloc(12);
  frame.write('Cr24', 0, 'latin1');
  frame.writeUInt32LE(3, 4);
  frame.writeUInt32LE(header.length, 8);
  return Buffer.concat([frame, header, zip]);
}

/** gupdate response for ExtensionInstallForcelist / update_url. */
export function updateManifest({ appId, version, codebase }) {
  if (!/^[a-p]{32}$/.test(appId)) throw new Error('bad extension id');
  const parts = String(version).split('.');
  if (parts.length < 2 || parts.length > 4 || !parts.every((p) => /^\d{1,9}$/.test(p))) throw new Error('bad version');
  if (!/^https:\/\/[^\s'"<>&]+$/.test(codebase)) throw new Error('bad codebase URL');
  return [
    "<?xml version='1.0' encoding='UTF-8'?>",
    "<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>",
    `  <app appid='${appId}'>`,
    `    <updatecheck codebase='${codebase}' version='${version}' />`,
    '  </app>',
    '</gupdate>',
    '',
  ].join('\n');
}

// CLI:
//   node tools/crx.mjs id      [--key <pem>]                       print the extension id
//   node tools/crx.mjs pubkey  [--key <pem>]                       print the manifest "key" value
//   node tools/crx.mjs pack    --zip <in.zip> --out <out.crx> [--key <pem>]
//   node tools/crx.mjs update  --id <id> --version <v> --codebase <url> --out <updates.xml>
function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function privateKeyPem() {
  const file = arg('key');
  const pem = file ? readFileSync(file, 'utf8') : process.env.CRX_PRIVATE_KEY;
  if (!pem) throw new Error('give --key <pem> or set CRX_PRIVATE_KEY');
  return pem;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  if (cmd === 'id') console.log(extensionId(publicKeyDer(privateKeyPem())));
  else if (cmd === 'pubkey') console.log(publicKeyDer(privateKeyPem()).toString('base64'));
  else if (cmd === 'pack') writeFileSync(arg('out'), packCrx3(readFileSync(arg('zip')), privateKeyPem()));
  else if (cmd === 'update') {
    writeFileSync(arg('out'), updateManifest({ appId: arg('id'), version: arg('version'), codebase: arg('codebase') }));
  } else {
    console.error('usage: crx.mjs id|pubkey|pack|update …');
    process.exit(2);
  }
}
