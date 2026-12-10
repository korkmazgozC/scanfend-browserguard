import { type DeviceInfo, type DeviceVersions, ReportedVersion } from '@sbg/contracts';
import { getItem, removeItem, setItem, type DeviceCreds } from '../shared/storage.js';
import { readManagedConfig } from './config.js';
import { enroll } from './transport.js';

interface UaBrand {
  brand: string;
  version: string;
}
interface UaData {
  brands?: UaBrand[];
  platform?: string;
}

async function userEmail(): Promise<string | undefined> {
  try {
    const info = await chrome.identity.getProfileUserInfo({ accountStatus: chrome.identity.AccountStatus.ANY });
    return info.email || undefined;
  } catch {
    return undefined;
  }
}

export async function deviceInfo(): Promise<DeviceInfo> {
  const ua = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
  const brands = ua?.brands ?? [];
  const edge = brands.find((b) => b.brand === 'Microsoft Edge');
  const chrome_ = brands.find((b) => b.brand === 'Google Chrome' || b.brand === 'Chromium');
  const email = await userEmail();
  return {
    browser: edge ? 'edge' : chrome_ ? 'chrome' : 'other',
    browserVersion: (edge ?? chrome_)?.version.slice(0, 32) ?? 'unknown',
    extensionVersion: chrome.runtime.getManifest().version.slice(0, 32),
    os: (ua?.platform ?? 'unknown').slice(0, 32),
    ...(email ? { userEmail: email } : {}),
  };
}

/**
 * ADR-0030: the versions running now, sent with every event batch. A value that is unknown or
 * has an unexpected shape is left out; never throws (the queue must keep sending).
 */
export function deviceVersions(): DeviceVersions {
  try {
    const brands = (navigator as Navigator & { userAgentData?: UaData }).userAgentData?.brands ?? [];
    const browser = (brands.find((b) => b.brand === 'Microsoft Edge') ?? brands.find((b) => b.brand === 'Google Chrome' || b.brand === 'Chromium'))?.version;
    const ext = ReportedVersion.safeParse(chrome.runtime.getManifest().version);
    const br = ReportedVersion.safeParse(browser);
    return { ...(ext.success ? { extensionVersion: ext.data } : {}), ...(br.success ? { browserVersion: br.data } : {}) };
  } catch {
    return {};
  }
}

const BASE_RETRY_MS = 60_000;
const MAX_RETRY_MS = 6 * 60 * 60_000;

let pending: Promise<DeviceCreds | undefined> | undefined;

/**
 * Returns device credentials, enrolling first if needed. Undefined when not configured, or while
 * waiting to retry a failed enrollment. Callers at the same moment share one attempt: boot, the
 * alarms and a full queue all ask at once, and each separate request registered another device.
 */
export function ensureEnrolled(now: () => number = Date.now): Promise<DeviceCreds | undefined> {
  pending ??= enrollOnce(now).finally(() => {
    pending = undefined;
  });
  return pending;
}

async function enrollOnce(now: () => number): Promise<DeviceCreds | undefined> {
  const cfg = await readManagedConfig();
  if (!cfg) return undefined;
  const existing = await getItem('device');
  if (existing && existing.tenantId === cfg.tenantId && existing.apiBaseUrl === cfg.apiBaseUrl) return existing;
  if (existing) {
    // Another organisation or server: what was collected and fetched for the old one stays behind.
    for (const key of ['device', 'queue', 'sentLog', 'flushState', 'policy', 'enrollState'] as const) await removeItem(key);
  }
  const state = (await getItem('enrollState')) ?? { failures: 0, backoffUntil: 0 };
  if (state.backoffUntil > now()) return undefined;
  let res;
  try {
    res = await enroll(cfg.apiBaseUrl, {
      tenantId: cfg.tenantId,
      enrollmentToken: cfg.enrollmentToken,
      deviceInfo: await deviceInfo(),
    });
  } catch (err) {
    // A wrong token or an unreachable server stays wrong for a while: back off instead of asking
    // again on every alarm.
    const failures = state.failures + 1;
    await setItem('enrollState', { failures, backoffUntil: now() + Math.min(BASE_RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS) });
    throw err;
  }
  const creds: DeviceCreds = { ...res, apiBaseUrl: cfg.apiBaseUrl, tenantId: cfg.tenantId };
  await setItem('device', creds);
  await removeItem('enrollState');
  return creds;
}
