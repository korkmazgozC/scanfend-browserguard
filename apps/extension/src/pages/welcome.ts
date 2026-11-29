import { WelcomeInfoReply } from '../shared/messages.js';
import { applyI18n } from './common.js';

applyI18n();

/** Personal mode (ADR-0015): no organisation, nothing reported; point to the settings instead. */
const PERSONAL: Record<string, string> = {
  intro: 'welcome_intro_personal',
  does4: 'welcome_does_4_personal',
  not2: 'welcome_not_2_personal',
  not3: 'welcome_not_3_personal',
};

async function showInfo(): Promise<void> {
  const reply = WelcomeInfoReply.safeParse(await chrome.runtime.sendMessage({ kind: 'getWelcomeInfo' }).catch(() => undefined));
  if (!reply.success) return;
  if (reply.data.managed === false) {
    for (const [id, key] of Object.entries(PERSONAL)) {
      const el = document.getElementById(id);
      if (el) el.dataset.i18n = key;
    }
    applyI18n();
    document.getElementById('settings')?.removeAttribute('hidden');
  }
  const link = document.getElementById('notice');
  if (!reply.data.privacyNoticeUrl || !(link instanceof HTMLAnchorElement)) return;
  const url = new URL(reply.data.privacyNoticeUrl);
  if (url.protocol !== 'https:') return;
  link.href = url.toString();
  link.hidden = false;
}

void showInfo();
document.getElementById('ok')?.addEventListener('click', () => window.close());
document.getElementById('settings')?.addEventListener('click', () => void chrome.runtime.openOptionsPage());
