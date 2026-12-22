// Password protection (PRD F4). The password value is only ever passed to the service worker
// over extension IPC for hashing; it is never stored, logged or put into an event.
import type { Policy } from '@sbg/contracts';
import { t } from '../shared/i18n.js';
import { allowPasswordSite, capturePassword, checkPassword, policyRef, reportError, sendEvent } from './bus.js';
import { deepTarget } from './deep-target.js';
import { pageVerdict } from './page-verdict.js';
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

function clearField(el: HTMLInputElement): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Remembers, per field, the last value the user put there with a real (trusted) input event:
 * typing, pasting, the browser's own autofill. Only such a value is checked, so a page cannot
 * set a guess and read the verdict (code review: reuse oracle). Kept only in this world's memory.
 */
export function createTypedTracker() {
  const typed = new WeakMap<object, string>();
  return {
    note(field: { value: string }, trusted: boolean): void {
      if (trusted) typed.set(field, field.value);
    },
    isTyped(field: { value: string }): boolean {
      return field.value.length > 0 && typed.get(field) === field.value;
    },
  };
}

const RE_NOT_SUBMIT = /show|hide|reveal|forgot|reset|cancel|back|göster|gizle|unuttum|sıfırla|iptal|geri|vazgeç/i;

/** True when a click on `el` cannot be the submission of `field`'s form. */
export function isOtherControl(el: Element, field: HTMLInputElement): boolean {
  const btn = el.closest('button, input[type="submit"], [role="button"], a');
  if (!btn) return false; // Enter in the field, or the form itself
  const form = btn.closest('form');
  if (form && field.form && form !== field.form) return true;
  if (btn.hasAttribute('aria-pressed') || btn.getAttribute('aria-controls') === field.id) return true;
  // The submit button of the field's own form sends the password, whatever it is called.
  const submits = (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) && btn.type === 'submit';
  if (submits && form !== null && form === field.form) return false;
  const label = `${btn.getAttribute('aria-label') ?? ''} ${btn.getAttribute('title') ?? ''} ${btn.textContent ?? ''}`.slice(0, 200);
  return RE_NOT_SUBMIT.test(label);
}

export function installPasswordGuard(host: string): void {
  // Last check result for the current field value (kept only in this isolated world's memory).
  let last: { value: string; reuse: boolean | undefined; canAllow?: boolean; managed?: boolean } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let blockedValue: string | undefined;
  let bypass = false;
  const tracker = createTypedTracker();

  // The field typed into last. A field inside a web component's shadow root is not found by a
  // document query, and events from it name the component as their target.
  let lastField: HTMLInputElement | undefined;

  function typedPasswordField(scope: ParentNode = document): HTMLInputElement | undefined {
    for (const el of Array.from(scope.querySelectorAll('input[type="password"]'))) {
      if (el instanceof HTMLInputElement && tracker.isTyped(el)) return el;
    }
    return lastField?.isConnected && lastField.type === 'password' && tracker.isTyped(lastField) ? lastField : undefined;
  }

  /** The element the event really started on, also inside open and closed shadow roots. */
  const origin = (e: Event): EventTarget | null => deepTarget(e);

  const role = () => (policyRef.current.password.enabled ? pageRole(host, policyRef.current) : 'allowed');
  // monitor_only (trial / Shadow AI report): reuse is recorded, never blocked or shown (S4-03).
  const monitorOnly = () => policyRef.current.mode === 'monitor_only';

  /**
   * The user may keep the password on this site: always in a browser nobody manages (ADR-0015),
   * and in a managed one unless the organisation's policy blocks reuse (ADR-0031). Never on a
   * page that looks like phishing.
   */
  function mayAllow(value: string): boolean {
    if (last?.value !== value || last.canAllow !== true) return false;
    try {
      return pageVerdict(document, host, policyRef.current) === undefined;
    } catch {
      return false;
    }
  }

  /** Resolves true when the user chose to keep using the password on this site. */
  async function onReuse(field: HTMLInputElement, value: string): Promise<boolean> {
    if (blockedValue === value) return false; // one event per typed value
    blockedValue = value;
    if (monitorOnly()) {
      sendEvent({ type: 'password_reuse', action: 'monitor', channel: 'submit' });
      return false;
    }
    if (mayAllow(value)) {
      const managed = last?.managed === true;
      const choice = await showCard({
        variant: 'block',
        title: t('pw_reuse_personal_title'),
        body: t(managed ? 'pw_reuse_managed_body' : 'pw_reuse_personal_body', [host]),
        altLabel: t('btn_pw_allow_site'),
        okLabel: t('btn_pw_clear'),
      });
      if (choice.proceed && (await allowPasswordSite())) {
        // The organisation sees that the user chose to continue (nothing is kept in personal mode).
        sendEvent({ type: 'password_reuse', action: 'warn_override', channel: 'submit' });
        blockedValue = undefined;
        last = { value, reuse: false }; // the worker now answers the same for this host
        return true;
      }
      clearField(field);
      sendEvent({ type: 'password_reuse', action: 'block', channel: 'submit' });
      return false;
    }
    clearField(field);
    sendEvent({ type: 'password_reuse', action: 'block', channel: 'submit' });
    await showCard({ variant: 'block', title: t('pw_reuse_title'), body: t('pw_reuse_body', [host]) });
    return false;
  }

  async function check(field: HTMLInputElement): Promise<boolean | undefined> {
    const value = field.value;
    if (last?.value === value && last.reuse !== undefined) return last.reuse;
    last = { value, reuse: undefined };
    const reply = await checkPassword(value);
    if (last.value === value) {
      last = { value, reuse: reply?.reuse, ...(reply?.canAllow === true ? { canAllow: true } : {}), ...(reply?.managed === true ? { managed: true } : {}) };
    }
    return reply?.reuse;
  }

  // Check while typing (debounced) so the verdict is usually ready before submit.
  function onInput(e: Event): void {
    const field = origin(e);
    if (!(field instanceof HTMLInputElement) || field.type !== 'password') return;
    tracker.note(field, e.isTrusted);
    if (e.isTrusted) lastField = field;
    // The user typed again: a password blocked before is judged afresh (card and all), instead
    // of leaving a form that silently refuses to submit.
    if (e.isTrusted) blockedValue = undefined;
    // A value set by a script (also our own clearField) is never checked.
    if (!e.isTrusted || role() !== 'other') return;
    if (timer) clearTimeout(timer);
    if (field.value.length < MIN_LENGTH) return;
    timer = setTimeout(() => {
      const value = field.value;
      if (!tracker.isTyped(field)) return;
      check(field)
        .then(async (reuse) => {
          if (reuse && field.value === value) await onReuse(field, value);
        })
        .catch(() => reportError('pw_check'));
    }, CHECK_DEBOUNCE_MS);
  }

  function onSubmitAttempt(e: Event, resend: () => void): void {
    if (bypass || isOwnUiEvent(e)) return;
    const from = origin(e);
    const scope = from instanceof Element ? (from.closest('form') ?? document) : document;
    // Only a password the user typed is checked; a value set by a page script is let through
    // (checking it would tell the page whether its guess is the corporate password).
    const field = typedPasswordField(scope) ?? typedPasswordField();
    if (!field) return;
    const r = role();
    if (r === 'idp') {
      // "Show password", "Forgot password" and buttons of another form are not a sign-in.
      if (!(from instanceof Element) || !isOtherControl(from, field)) capturePassword(field.value);
      return;
    }
    if (r !== 'other' || field.value.length < MIN_LENGTH) return;
    if (last?.value === field.value && last.reuse === false) return; // known clean
    if (monitorOnly()) {
      // Never hold the submission; record in the background if it turns out to be reused.
      const value = field.value;
      check(field)
        .then(async (reuse) => {
          if (reuse) await onReuse(field, value);
        })
        .catch(() => reportError('pw_submit'));
      return;
    }
    // Reused or still unknown: hold this submission until we know.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (blockedValue === field.value) return;
    const value = field.value;
    check(field)
      .then(async (reuse) => {
        // Held until the user decides; sent only when the password is clean or kept for this site.
        if (reuse && !(await onReuse(field, value))) return;
        bypass = true;
        try {
          resend();
        } finally {
          bypass = false;
        }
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
    const target = origin(e);
    if (e.key !== 'Enter' || !(target instanceof HTMLInputElement)) return;
    onSubmitAttempt(e, () => {
      // A script-made key press reaches the page's own handlers but never submits a form by
      // itself; when the page did not handle it, submit the form the way Enter would have.
      const unhandled = target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }),
      );
      if (unhandled && target.form) target.form.requestSubmit();
    });
  }

  function onClick(e: MouseEvent): void {
    const from = origin(e);
    if (!(from instanceof Element)) return;
    const btn = from.closest('button, input[type="submit"], [role="button"]');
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
