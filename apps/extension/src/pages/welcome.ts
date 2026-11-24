import { WelcomeInfoReply } from '../shared/messages.js';
import { applyI18n } from './common.js';

applyI18n();

async function showNotice(): Promise<void> {
  const reply = WelcomeInfoReply.safeParse(await chrome.runtime.sendMessage({ kind: 'getWelcomeInfo' }).catch(() => undefined));
  const link = document.getElementById('notice');
  if (!reply.success || !reply.data.privacyNoticeUrl || !(link instanceof HTMLAnchorElement)) return;
  const url = new URL(reply.data.privacyNoticeUrl);
  if (url.protocol !== 'https:') return;
  link.href = url.toString();
  link.hidden = false;
}

void showNotice();
document.getElementById('ok')?.addEventListener('click', () => window.close());
