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
p { margin: 0 0 14px; }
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
