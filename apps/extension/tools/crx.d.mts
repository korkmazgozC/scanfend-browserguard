export function crxId(spkiDer: Buffer): Buffer;
export function extensionId(spkiDer: Buffer): string;
export function publicKeyDer(privateKeyPem: string): Buffer;
export function packCrx3(zip: Buffer, privateKeyPem: string): Buffer;
export function updateManifest(input: { appId: string; version: string; codebase: string }): string;
