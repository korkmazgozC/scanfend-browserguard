// Drill overlay (ADR-0013): a harmless fake "session expired" login or fake CAPTCHA, rendered by
// Preact in its own CLOSED shadow root (CLAUDE.md rule 4). Nothing typed can exist: the login
// fields are read-only and clicking one already ends the drill; the CAPTCHA never touches the
// clipboard. Only trusted (user) events count, so the page cannot fake an outcome.
import type { DrillScenario } from '@sbg/contracts';
import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../shared/i18n.js';
import { DRILL_CSS } from './styles.js';

export type DrillResult = 'failed' | 'closed';

const HOST_TAG = 'sbg-drill-ui';

function Close({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" class="x" aria-label={t('drill_close')} onClick={(e) => e.isTrusted && onClose()}>
      ×
    </button>
  );
}

function Login({ onDone }: { onDone: (r: DrillResult) => void }) {
  const fail = (e: Event) => {
    if (e.isTrusted) onDone('failed');
  };
  return (
    <div class="panel" role="dialog" aria-modal="true" aria-labelledby="sbg-d-t">
      <Close onClose={() => onDone('closed')} />
      <div class="logo" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <h2 id="sbg-d-t">{t('drill_login_title')}</h2>
      <p>{t('drill_login_body')}</p>
      <input class="field" type="email" readOnly placeholder={t('drill_login_email')} onPointerDown={fail} onFocus={fail} />
      <input class="field" type="password" readOnly placeholder={t('drill_login_password')} onPointerDown={fail} onFocus={fail} />
      <button type="button" class="primary wide" onClick={fail}>
        {t('drill_login_submit')}
      </button>
    </div>
  );
}

function Captcha({ onDone }: { onDone: (r: DrillResult) => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  useEffect(() => {
    if (step !== 2) return;
    // Win+R is the first step of the attack: the Windows key press reaches the page first.
    const onKey = (e: KeyboardEvent) => {
      if (e.isTrusted && (e.key === 'Meta' || e.key === 'OS')) onDone('failed');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [step, onDone]);
  return (
    <div class="panel" role="dialog" aria-modal="true" aria-labelledby="sbg-d-t">
      <Close onClose={() => onDone('closed')} />
      <h2 id="sbg-d-t">{t('drill_captcha_title')}</h2>
      {step === 1 ? (
        <label class="captcha">
          <input type="checkbox" onChange={(e) => e.isTrusted && setStep(2)} />
          <span>{t('drill_captcha_check')}</span>
        </label>
      ) : (
        <>
          <p>{t('drill_captcha_steps_intro')}</p>
          <ol class="steps">
            <li>{t('drill_captcha_step1')}</li>
            <li>{t('drill_captcha_step2')}</li>
            <li>{t('drill_captcha_step3')}</li>
          </ol>
          <button type="button" class="primary wide" onClick={(e) => e.isTrusted && onDone('failed')}>
            {t('drill_captcha_verify')}
          </button>
        </>
      )}
    </div>
  );
}

function Overlay({ scenario, onDone }: { scenario: DrillScenario; onDone: (r: DrillResult) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => root.current?.focus(), []);
  return (
    <div
      class="backdrop"
      ref={root}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.isTrusted && e.key === 'Escape') onDone('closed');
      }}
    >
      {scenario === 'login' ? <Login onDone={onDone} /> : <Captcha onDone={onDone} />}
    </div>
  );
}

/** Shows the drill; resolves with the first outcome (and removes the overlay). */
export function showDrill(scenario: DrillScenario): Promise<DrillResult> {
  return new Promise((resolve) => {
    const host = document.createElement(HOST_TAG);
    host.style.setProperty('all', 'initial');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = DRILL_CSS;
    const mount = document.createElement('div');
    shadow.append(style, mount);
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'paste', 'copy', 'cut']) {
      shadow.addEventListener(type, (e) => e.stopPropagation());
    }
    let settled = false;
    const done = (r: DrillResult) => {
      if (settled) return;
      settled = true;
      render(null, mount);
      host.remove();
      resolve(r);
    };
    (document.body ?? document.documentElement).append(host);
    render(<Overlay scenario={scenario} onDone={done} />, mount);
  });
}
