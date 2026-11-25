// chatgpt.com, logged-out composer as seen on the live site (2026-11-25): a plain
// <textarea id="mobile-composer-prompt" name="prompt"> inside a <form>; the submit button
// (data-composer-submit) is hidden until there is text; Enter submits the form. The page also has
// unrelated dialogs whose buttons are type="submit" too ("Kapat"), in their own forms.
import { attachButton, fileInput, h, record } from './common.js';

const files = fileInput({ id: 'octane-mobile-composer-files-input', 'aria-hidden': 'true' });
const ta = h('textarea', {
  id: 'mobile-composer-prompt',
  name: 'prompt',
  'aria-label': 'ChatGPT ile sohbet',
  placeholder: "ChatGPT'ye sor",
  enterkeyhint: 'enter',
  spellcheck: 'true',
}) as HTMLTextAreaElement;
const submit = h('button', {
  type: 'submit',
  'data-composer-submit': '',
  'aria-label': 'Mesaj gönder',
  'aria-disabled': 'true',
  hidden: '',
});
const form = h(
  'form',
  { 'data-mobile-composer': '', 'data-logged-out': '' },
  h('input', { type: 'hidden', name: 'conversationState' }),
  files,
  h('div', { 'data-composer-primary': '' }, h('div', { 'data-composer-editor-host': '' }, ta)),
  attachButton('Dosyaları ve daha fazlasını ekle', files),
  submit,
) as HTMLFormElement;

const sync = () => {
  const empty = ta.value.trim() === '';
  submit.toggleAttribute('hidden', empty);
  submit.setAttribute('aria-disabled', String(empty));
};
ta.addEventListener('input', sync);
ta.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit(submit);
  }
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (record(ta.value)) {
    ta.value = '';
    sync();
  }
});

// A site dialog with its own submit button (e.g. the logged-out upsell's "Kapat").
const dialog = h('dialog', { id: 'upsell' }, h('form', { method: 'dialog' }, h('p', {}, 'Oturum aç'), h('button', { type: 'submit', 'aria-label': 'Kapat' }, 'Kapat')));

document.body.append(h('main', {}, form), dialog);
ta.focus();
