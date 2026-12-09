// Warning card. Rendered by Preact inside a CLOSED shadow root so the page can neither read nor
// restyle it; Preact writes text via text nodes (no HTML strings anywhere — CLAUDE.md rule 4).
// The card never shows matched values, only data-type names and counts (SECURITY.md §2).
import { render } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../shared/i18n.js';
import { CARD_CSS } from './styles.js';

export type CardVariant = 'block' | 'warn' | 'info';
export interface CardOptions {
  variant: CardVariant;
  title: string;
  body: string;
  /** Label of the proceed button on a warn card (default: "Continue"). */
  proceedLabel?: string;
  /** Block card only: a second button that resolves with `proceed: true` (no reason asked). */
  altLabel?: string;
  /** Block card only: label of the closing button (default: "OK"). */
  okLabel?: string;
}
export interface CardResult {
  proceed: boolean;
  reason?: string;
}

const MAX_REASON = 200;
const HOST_TAG = 'sbg-guard-ui';

let hostEl: HTMLElement | undefined;
let mountEl: HTMLElement | undefined;
let pending: ((r: CardResult) => void) | undefined;
/** Resolves when the card now on screen is closed; later cards wait for it. */
let queue: Promise<unknown> = Promise.resolve();

/** A card ignores answers this soon after it appears: the Enter that submitted a form is still down. */
export const CARD_ARM_MS = 400;

/** True when the event originated inside our own UI (so DLP/password handlers ignore it). */
export function isOwnUiEvent(e: Event): boolean {
  return hostEl !== undefined && e.composedPath().includes(hostEl);
}

const SHIELDED_EVENTS = [
  'keydown',
  'keyup',
  'keypress',
  'beforeinput',
  'input',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'paste',
  'copy',
  'cut',
];

/** Key events the card itself never listens to, so they can be stopped at the window. */
const KEY_EVENTS = ['keydown', 'keyup', 'keypress'];

/**
 * Hides keystrokes typed into the card from the page. Must run at document_start, before any
 * page script: a window capture listener registered first runs first, so stopping propagation
 * here keeps pages that steal focus on keydown (chatgpt.com refocuses its composer) from moving
 * the reason text into their own input. Only key events: stopping in the capture phase also
 * hides the event from the card's own listeners, and the card reads `input`. Default actions
 * (typing, Tab, Enter on a button) are untouched.
 */
export function installCardShield(): void {
  for (const type of KEY_EVENTS) {
    window.addEventListener(
      type,
      (e) => {
        if (hostEl?.isConnected && isOwnUiEvent(e)) e.stopImmediatePropagation();
      },
      true,
    );
  }
}

function ensureHost(): HTMLElement {
  if (hostEl?.isConnected && mountEl) return mountEl;
  hostEl = document.createElement(HOST_TAG);
  hostEl.style.setProperty('all', 'initial');
  const shadow = hostEl.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = CARD_CSS;
  mountEl = document.createElement('div');
  shadow.append(style, mountEl);
  // Keep keystrokes typed into the card from bubbling out to page listeners (bubble phase; the
  // capture phase is covered by installCardShield).
  for (const type of SHIELDED_EVENTS) {
    shadow.addEventListener(type, (e) => e.stopPropagation());
  }
  (document.body ?? document.documentElement).append(hostEl);
  return mountEl;
}

function Card(props: CardOptions & { onDone: (r: CardResult) => void }) {
  const shownAt = useRef(performance.now());
  const armed = () => performance.now() - shownAt.current >= CARD_ARM_MS;
  const [reason, setReason] = useState('');
  const first = useRef<HTMLTextAreaElement | HTMLButtonElement>(null);
  // Synchronous focus so keystrokes go to the card, not the page underneath.
  useLayoutEffect(() => first.current?.focus(), []);
  const trimmed = reason.trim();
  const isWarn = props.variant === 'warn';
  return (
    <div class="backdrop" role="presentation">
      <div class={`card ${props.variant}`} role="alertdialog" aria-modal="true" aria-labelledby="sbg-t" aria-describedby="sbg-b">
        <div class="brand">{t('brand')}</div>
        <h2 id="sbg-t">{props.title}</h2>
        <p id="sbg-b">{props.body}</p>
        {isWarn && (
          <label class="reason">
            <span>{t('reason_label')}</span>
            <textarea
              ref={first as preact.Ref<HTMLTextAreaElement>}
              maxLength={MAX_REASON}
              rows={3}
              placeholder={t('reason_placeholder')}
              value={reason}
              onInput={(e) => setReason(e.currentTarget.value.slice(0, MAX_REASON))}
            />
          </label>
        )}
        <div class="actions">
          {isWarn ? (
            <>
              <button type="button" class="secondary" onClick={() => props.onDone({ proceed: false })}>
                {t('btn_cancel')}
              </button>
              <button
                type="button"
                class="primary"
                disabled={trimmed.length === 0}
                onClick={() => props.onDone({ proceed: true, reason: trimmed })}
              >
                {props.proceedLabel ?? t('btn_continue')}
              </button>
            </>
          ) : (
            <>
              {props.altLabel !== undefined && (
                // Only a real click counts: a page script cannot choose this for the user.
                <button type="button" class="secondary" onClick={(e) => e.isTrusted && armed() && props.onDone({ proceed: true })}>
                  {props.altLabel}
                </button>
              )}
              <button
                type="button"
                class="primary"
                ref={first as preact.Ref<HTMLButtonElement>}
                onClick={() => armed() && props.onDone({ proceed: false })}
              >
                {props.okLabel ?? t('btn_ok')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function close(): void {
  if (mountEl) render(null, mountEl);
  hostEl?.remove();
}

/**
 * Shows a card; resolves when the user closes it. A card that arrives while another is on screen
 * waits its turn: closing the first one for the user would answer it with a choice nobody made.
 */
export function showCard(opts: CardOptions): Promise<CardResult> {
  const shown = queue.then(
    () =>
      new Promise<CardResult>((resolve) => {
        const done = (r: CardResult) => {
          if (pending !== done) return;
          pending = undefined;
          close();
          resolve(r);
        };
        pending = done;
        try {
          render(<Card {...opts} onDone={done} />, ensureHost());
        } catch {
          done({ proceed: false }); // fail open: never break the page
        }
      }),
  );
  queue = shown.catch(() => undefined);
  return shown;
}
