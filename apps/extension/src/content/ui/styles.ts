export const CARD_CSS = `
:host { all: initial; }
.backdrop {
  position: fixed; inset: 0; z-index: 2147483647;
  display: flex; align-items: center; justify-content: center;
  background: rgba(15, 23, 42, 0.45);
  font: 14px/1.5 "Segoe UI", system-ui, -apple-system, sans-serif;
}
.card {
  box-sizing: border-box; width: min(440px, calc(100vw - 32px));
  background: #ffffff; color: #0f172a; border-radius: 12px;
  padding: 20px 22px; box-shadow: 0 20px 50px rgba(0,0,0,.3);
  border-top: 5px solid #2563eb;
}
.card.block { border-top-color: #dc2626; }
.card.warn { border-top-color: #d97706; }
.brand { font-size: 12px; font-weight: 600; letter-spacing: .02em; color: #475569; margin-bottom: 6px; }
h2 { font-size: 18px; margin: 0 0 8px; }
p { margin: 0 0 14px; white-space: pre-line; }
.reason { display: block; margin-bottom: 14px; }
.reason span { display: block; font-size: 12px; color: #475569; margin-bottom: 4px; }
textarea {
  box-sizing: border-box; width: 100%; resize: vertical; font: inherit;
  border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; color: inherit; background: #fff;
}
textarea:focus, button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
button { font: inherit; border-radius: 8px; padding: 8px 14px; cursor: pointer; border: 1px solid transparent; }
.primary { background: #1d4ed8; color: #fff; }
.primary:disabled { background: #94a3b8; cursor: not-allowed; }
.secondary { background: #fff; color: #0f172a; border-color: #cbd5e1; }
@media (prefers-color-scheme: dark) {
  .card { background: #0f172a; color: #e2e8f0; }
  .brand, .reason span { color: #94a3b8; }
  textarea { background: #1e293b; border-color: #334155; }
  .secondary { background: #1e293b; color: #e2e8f0; border-color: #334155; }
}
`;

/** Drill overlay (ADR-0013): a plain, brand-neutral corporate sign-in / CAPTCHA look. */
export const DRILL_CSS = `
:host { all: initial; }
.backdrop {
  position: fixed; inset: 0; z-index: 2147483646; outline: none;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  font: 15px/1.5 "Segoe UI", system-ui, -apple-system, sans-serif;
}
.panel {
  position: relative; box-sizing: border-box; width: min(400px, calc(100vw - 32px));
  background: #fff; color: #1b1b1b; padding: 36px 40px 32px; box-shadow: 0 2px 16px rgba(0,0,0,.35);
}
.x {
  position: absolute; top: 6px; right: 8px; width: 32px; height: 32px; padding: 0;
  border: 0; background: transparent; color: #666; font-size: 22px; line-height: 1; cursor: pointer;
}
.logo { display: grid; grid-template-columns: 10px 10px; gap: 2px; margin-bottom: 18px; }
.logo span { width: 10px; height: 10px; background: #737373; }
h2 { font-size: 22px; font-weight: 600; margin: 0 0 10px; }
p { margin: 0 0 16px; }
.field {
  display: block; box-sizing: border-box; width: 100%; margin: 0 0 14px; padding: 6px 0;
  border: 0; border-bottom: 1px solid #666; font: inherit; color: inherit; background: transparent; outline: none;
}
.field:focus { border-bottom-color: #0067b8; }
button { font: inherit; cursor: pointer; }
.primary { border: 0; background: #0067b8; color: #fff; padding: 8px 20px; }
.wide { display: block; margin-left: auto; min-width: 108px; }
.captcha {
  display: flex; align-items: center; gap: 12px; padding: 14px 16px;
  border: 1px solid #d3d3d3; background: #f9f9f9; border-radius: 3px; cursor: pointer;
}
.captcha input { width: 24px; height: 24px; margin: 0; cursor: pointer; }
.steps { margin: 0 0 18px; padding-left: 22px; }
.steps li { margin-bottom: 4px; }
button:focus-visible, .captcha input:focus-visible { outline: 2px solid #0067b8; outline-offset: 2px; }
`;
