// IBAN-change fraud (BEC) guard for web mail (ADR-0009). Reads the open message on the device,
// shows an information card and never blocks anything. Sender domains go to the service worker
// (hashed there); only "a warning was shown on this mail service" leaves the device.
import { scan } from '@sbg/detectors-tr';
import { BEC_THRESHOLD, becReason, becScore, emailDomains, isFreemail, textSignals } from '../shared/bec.js';
import { t } from '../shared/i18n.js';
import { BecCheckReply } from '../shared/messages.js';
import { policyRef, reportError, sendEvent, sendRaw } from './bus.js';
import { isOwnUiEvent, showCard } from './ui/card.js';

const SCAN_INTERVAL_MS = 1500;
const MAX_TEXT = 300_000;
const MAX_MESSAGE_TEXT = 20_000;
const MAX_LEARN = 50;
const IBAN_HINT = /TR\s?\d{2}/i;
const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT
const SENDER_ATTRS = '[email],[data-hovercard-id*="@"],[title*="@"],[aria-label*="@"]';
// Message lists (Gmail grid rows, Outlook listbox options): previews there are not an opened
// message, and warning on them would repeat on every visit to the inbox.
const MESSAGE_LIST = '[role="grid"],[role="row"],[role="listbox"],[role="option"]';
const ANGLE_EMAIL =/<[^<>\s@]{1,64}@[^<>\s@]{3,253}>/;

interface Sender {
  domain: string;
  node: Node;
  /** From a header attribute (preferred) rather than "<address>" text. */
  fromAttr: boolean;
}

const enabled = () => policyRef.current.bec?.enabled !== false;

function attrSenders(root: Element): Sender[] {
  const out: Sender[] = [];
  for (const el of Array.from(root.querySelectorAll(SENDER_ATTRS)).slice(0, 500)) {
    const src = el.getAttribute('email') ?? el.getAttribute('data-hovercard-id') ?? `${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''}`;
    const domain = emailDomains(src)[0];
    if (domain) out.push({ domain, node: el, fromAttr: true });
  }
  return out;
}

function textSenders(root: Element): Sender[] {
  const out: Sender[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, SHOW_TEXT);
  for (let n = walker.nextNode(); n !== null && out.length < 500; n = walker.nextNode()) {
    const v = n.nodeValue ?? '';
    if (v.length > 300 || !ANGLE_EMAIL.test(v)) continue;
    const domain = emailDomains(v)[0];
    if (domain) out.push({ domain, node: n, fromAttr: false });
  }
  return out;
}

const precedes = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/** Nearest sender before the IBAN in document order; header attributes win over "<address>" text. */
function senderFor(ibanNode: Node, senders: Sender[]): Sender | undefined {
  const before = senders.filter((s) => s.node === ibanNode || precedes(s.node, ibanNode));
  return before.filter((s) => s.fromAttr).at(-1) ?? before.at(-1);
}

/** Text of the smallest element that holds both the sender and the IBAN (the message). */
function messageText(ibanNode: Node, sender: Sender | undefined): string {
  let box: Node | null = ibanNode.parentNode;
  if (sender) while (box && !box.contains(sender.node)) box = box.parentNode;
  else for (let i = 0; i < 6 && box?.parentNode; i++) box = box.parentNode;
  return (box?.textContent ?? ibanNode.nodeValue ?? '').slice(0, MAX_MESSAGE_TEXT);
}

async function checkDomain(domain: string): Promise<BecCheckReply> {
  const reply = BecCheckReply.safeParse(await sendRaw({ kind: 'becCheck', domain }));
  return reply.success ? reply.data : { known: true, lookalike: false }; // fail open: no warning
}

const normalizeIban = (s: string) => s.replace(/\s/g, '').toUpperCase();

export function installBecGuard(): void {
  const warned = new Set<string>();
  const flaggedIbans = new Set<string>();
  const learned = new Set<string>();
  let scheduled = false;
  let running = false;

  const warn = (channel: 'page' | 'copy', title: string, body: string) => {
    const monitor = policyRef.current.mode === 'monitor_only';
    sendEvent({ type: 'bec_warn', action: monitor ? 'monitor' : 'warn', channel });
    if (!monitor) void showCard({ variant: 'block', title, body });
  };

  const scanOnce = async () => {
    const root = document.querySelector('[role="main"]') ?? document.body;
    if (!root) return;
    const text = (root.textContent ?? '').slice(0, MAX_TEXT);
    const senders = attrSenders(root);
    const suspicious = new Set<string>();

    if (IBAN_HINT.test(text)) {
      const all = [...senders, ...textSenders(root)];
      const walker = document.createTreeWalker(root, SHOW_TEXT);
      for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
        const v = n.nodeValue ?? '';
        if (!IBAN_HINT.test(v) || n.parentElement?.closest(MESSAGE_LIST)) continue;
        for (const m of scan(v).matches) {
          if (m.type !== 'iban') continue;
          const iban = normalizeIban(v.slice(m.start, m.end));
          const sender = senderFor(n, all);
          const key = `${iban}|${sender?.domain ?? ''}`;
          if (warned.has(key)) continue;
          const mem = sender ? await checkDomain(sender.domain) : { known: true, lookalike: false };
          const signals = {
            ...textSignals(messageText(n, sender)),
            freemail: sender ? isFreemail(sender.domain) : false,
            unknown: !mem.known,
            lookalike: mem.lookalike,
            sibling: mem.sibling === true,
          };
          if (becScore(signals) < BEC_THRESHOLD) continue;
          warned.add(key);
          flaggedIbans.add(iban);
          if (sender) suspicious.add(sender.domain);
          const reason = becReason(signals);
          warn('page', t('bec_title'), reason === 'lookalike' || reason === 'sibling' ? t(`bec_body_${reason}`, [sender?.domain ?? '']) : t(`bec_body_${reason}`));
        }
      }
    }

    const fresh = [...new Set(senders.map((s) => s.domain))].filter((d) => !learned.has(d) && !suspicious.has(d)).slice(0, MAX_LEARN);
    if (fresh.length > 0) {
      fresh.forEach((d) => learned.add(d));
      void sendRaw({ kind: 'becLearn', domains: fresh });
    }
  };

  const run = () => {
    scheduled = false;
    if (running || !enabled()) return;
    running = true;
    scanOnce()
      .catch(() => reportError('bec_scan'))
      .finally(() => {
        running = false;
      });
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(run, SCAN_INTERVAL_MS);
  };

  document.addEventListener(
    'copy',
    (e) => {
      if (flaggedIbans.size === 0 || isOwnUiEvent(e) || !enabled()) return;
      const selected = normalizeIban(document.getSelection()?.toString() ?? '');
      if ([...flaggedIbans].some((iban) => selected.includes(iban))) warn('copy', t('bec_copy_title'), t('bec_copy_body'));
    },
    true,
  );

  const start = () => {
    schedule();
    new MutationObserver(schedule).observe(document.body ?? document.documentElement, { childList: true, subtree: true, characterData: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
