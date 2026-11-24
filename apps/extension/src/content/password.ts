// Password protection (PRD F4). The password value is only ever passed to the service worker
// over extension IPC for hashing; it is never stored, logged or put into an event.
import type { Policy } from '@sbg/contracts';
import { t } from '../shared/i18n.js';
import { capturePassword, checkPassword, policyRef, reportError, sendEvent } from './bus.js';
import { isOwnUiEvent, showCard } from './ui/card.js';

const CHECK_DEBOUNCE_MS = 350;
const MIN_LENGTH = 4;

export function hostIn(host: string, list: readonly string[]): boolean {
  return list.some((d) => {
    const x = d.toLowerCase();
    return host === x || host.endsWith(`.${x}`);
  });
}

export type PageRole = 'idp' | 'allowed' | 'other';
export function pageRole(host: string, policy: Policy): PageRole {
  if (hostIn(host, policy.password.idpDomains)) return 'idp';
  if (hostIn(host, policy.password.allowDomains)) return 'allowed';
  return 'other';
}

function filledPasswordField(scope: ParentNode = document): HTMLInputElement | undefined {
  for (const el of Array.from(scope.querySelectorAll('input[type="password"]'))) {
    if (el instanceof HTMLInputElement && el.value.length > 0) return el;
  }
  return undefined;
}

function clearField(el: HTMLInputElement): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function installPasswordGuard(host: string): void {
  // Last check result for the current field value (kept only in this isolated world's memory).
  let last: { value: string; reuse: boolean | undefined } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let blockedValue: string | undefined;
  let bypass = false;

  const role = () => (policyRef.current.password.enabled ? pageRole(host, policyRef.current) : 'allowed');
  // monitor_only (trial / Shadow AI report): reuse is recorded, never blocked or shown (S4-03).
  const monitorOnly = () => policyRef.current.mode === 'monitor_only';

  async function onReuse(field: HTMLInputElement, value: string): Promise<void> {
    if (blockedValue === value) return; // one event per typed value
    blockedValue = value;
    if (monitorOnly()) {
      sendEvent({ type: 'password_reuse', action: 'monitor', channel: 'submit' });
      return;
    }
    clearField(field);
    sendEvent({ type: 'password_reuse', action: 'block', channel: 'submit' });
    await showCard({ variant: 'block', title: t('pw_reuse_title'), body: t('pw_reuse_body', [host]) });
  }

  async function check(field: HTMLInputElement): Promise<boolean | undefined> {
    const value = field.value;
    if (last?.value === value && last.reuse !== undefined) return last.reuse;
    last = { value, reuse: undefined };
    const reuse = await checkPassword(value);
    if (last.value === value) last.reuse = reuse;
    return reuse;
  }

  // Check while typing (debounced) so the verdict is usually ready before submit.
  function onInput(e: Event): void {
    if (role() !== 'other' || !(e.target instanceof HTMLInputElement) || e.target.type !== 'password') return;
    const field = e.target;
    if (timer) clearTimeout(timer);
    if (field.value.length < MIN_LENGTH) return;
    timer = setTimeout(() => {
      const value = field.value;
      check(field)
        .then(async (reuse) => {
          if (reuse && field.value === value) await onReuse(field, value);
        })
        .catch(() => reportError('pw_check'));
    }, CHECK_DEBOUNCE_MS);
  }

  function onSubmitAttempt(e: Event, resend: () => void): void {
    if (bypass || isOwnUiEvent(e)) return;
    const scope = e.target instanceof Element ? (e.target.closest('form') ?? document) : document;
    const field = filledPasswordField(scope) ?? filledPasswordField();
    if (!field) return;
    const r = role();
    if (r === 'idp') {
      capturePassword(field.value);
      return;
    }
    if (r !== 'other' || field.value.length < MIN_LENGTH) return;
    if (last?.value === field.value && last.reuse === false) return; // known clean
    if (monitorOnly()) {
      // Never hold the submission; record in the background if it turns out to be reused.
      const value = field.value;
      check(field)
        .then((reuse) => (reuse ? onReuse(field, value) : undefined))
        .catch(() => reportError('pw_submit'));
      return;
    }
    // Reused or still unknown: hold this submission until we know.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (blockedValue === field.value) return;
    const value = field.value;
    check(field)
      .then((reuse) => {
        if (reuse) return onReuse(field, value);
        bypass = true;
        try {
          resend();
        } finally {
          bypass = false;
        }
        return undefined;
      })
      .catch(() => reportError('pw_submit'));
  }

  function onSubmit(e: SubmitEvent): void {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const submitter = e.submitter;
    onSubmitAttempt(e, () => form.requestSubmit(submitter instanceof HTMLElement ? submitter : null));
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
    const target = e.target;
    onSubmitAttempt(e, () =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })),
    );
  }

  function onClick(e: MouseEvent): void {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest('button, input[type="submit"], [role="button"]');
    if (!(btn instanceof HTMLElement)) return;
    onSubmitAttempt(e, () => btn.click());
  }

  const safe =
    <E extends Event>(fn: (e: E) => void) =>
    (e: E) => {
      try {
        fn(e);
      } catch {
        reportError('pw_handler');
      }
    };
  window.addEventListener('input', safe(onInput), true);
  window.addEventListener('submit', safe(onSubmit), true);
  window.addEventListener('keydown', safe(onKeyDown), true);
  window.addEventListener('click', safe(onClick), true);
}
