import type { DeviceInfo } from '@sbg/contracts';
import { getItem, setItem, type DeviceCreds } from '../shared/storage.js';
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

/** Returns device credentials, enrolling first if needed. Undefined when not configured. */
export async function ensureEnrolled(): Promise<DeviceCreds | undefined> {
  const cfg = await readManagedConfig();
  if (!cfg) return undefined;
  const existing = await getItem('device');
  if (existing && existing.tenantId === cfg.tenantId && existing.apiBaseUrl === cfg.apiBaseUrl) return existing;
  const res = await enroll(cfg.apiBaseUrl, {
    tenantId: cfg.tenantId,
    enrollmentToken: cfg.enrollmentToken,
    deviceInfo: await deviceInfo(),
  });
  const creds: DeviceCreds = { ...res, apiBaseUrl: cfg.apiBaseUrl, tenantId: cfg.tenantId };
  await setItem('device', creds);
  return creds;
}
