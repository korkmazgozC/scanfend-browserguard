import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { getItem, setItem, type DeviceCreds } from '../shared/storage.js';
import { applyBlocklist } from './dnr.js';
import { fetchBlocklist, fetchPolicy } from './transport.js';

/** Last known policy; defaults until the first successful fetch (works offline). */
export async function currentPolicy(): Promise<Policy> {
  return (await getItem('policy'))?.policy ?? DEFAULT_POLICY;
}

export async function refreshPolicy(creds: DeviceCreds): Promise<void> {
  const stored = await getItem('policy');
  const res = await fetchPolicy(creds, stored?.etag);
  if (res.status === 'ok') {
    await setItem('policy', { policy: res.policy, etag: res.etag });
  }
  const policy = await currentPolicy();
  const blocklist = await getItem('blocklist');
  if (policy.phishing.enabled && blocklist?.version !== policy.phishing.blocklistVersion) {
    const fresh = await fetchBlocklist(creds);
    await setItem('blocklist', fresh);
    await applyBlocklist(fresh.domains);
  } else if (!policy.phishing.enabled && blocklist) {
    await applyBlocklist([]);
  }
}
