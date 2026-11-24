import type { ExtensionInfo } from '@sbg/contracts';

const cut = (s: string, n: number) => s.slice(0, n);

export function toExtensionInfo(ext: chrome.management.ExtensionInfo): ExtensionInfo {
  return {
    id: cut(ext.id, 64),
    name: cut(ext.name, 128),
    version: cut(ext.version, 32),
    permissions: [...ext.permissions, ...ext.hostPermissions].slice(0, 100).map((p) => cut(p, 128)),
    installType: cut(ext.installType, 32),
  };
}

/** Installed extensions (excluding this one and themes), daily (PRD F7). */
export async function collectInventory(): Promise<ExtensionInfo[]> {
  const all = await chrome.management.getAll();
  return all
    .filter((e) => e.id !== chrome.runtime.id && e.type !== 'theme')
    .slice(0, 500)
    .map(toExtensionInfo);
}
