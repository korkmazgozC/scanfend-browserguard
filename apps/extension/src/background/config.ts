// Managed configuration pushed by GPO / Intune / Google Admin (storage.managed).
// Dev builds may fall back to storage.local `devManagedConfig` (ROADMAP S1-06).
import { z } from 'zod';
import { getItem } from '../shared/storage.js';

declare const __DEV__: boolean;

const httpsUrl = z
  .string()
  .url()
  .max(2048)
  .refine((u) => {
    const url = new URL(u);
    if (url.protocol === 'https:') return true;
    // Local API is only acceptable in dev builds.
    return __DEV__ && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  }, 'https required');

export const ManagedConfig = z
  .object({
    tenantId: z.string().uuid(),
    enrollmentToken: z.string().min(16).max(256),
    apiBaseUrl: httpsUrl,
    privacyNoticeUrl: httpsUrl.optional(),
  })
  .strip();
export type ManagedConfig = z.infer<typeof ManagedConfig>;

export async function readManagedConfig(): Promise<ManagedConfig | undefined> {
  try {
    const managed: unknown = await chrome.storage.managed.get(null);
    const parsed = ManagedConfig.safeParse(managed);
    if (parsed.success) return parsed.data;
  } catch {
    // storage.managed is unavailable in unmanaged profiles; fall through.
  }
  if (__DEV__) {
    const dev = ManagedConfig.safeParse(await getItem('devManagedConfig'));
    if (dev.success) return dev.data;
  }
  return undefined;
}
