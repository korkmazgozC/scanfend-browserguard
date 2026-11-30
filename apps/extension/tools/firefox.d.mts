export const GECKO_ID: string;
export const GECKO_MIN_VERSION: string;
export function toFirefoxManifest(manifest: Record<string, unknown>, options?: { updateUrl?: string }): Record<string, unknown>;
export function updatesJson(input: { version: string; link: string }): string;
