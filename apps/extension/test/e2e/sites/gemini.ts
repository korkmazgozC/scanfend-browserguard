// gemini.google.com as seen on the live site (2026-11-25): a Quill editor inside <rich-textarea>
// (div.ql-editor[contenteditable][role=textbox]); Enter sends; the send button is
// <gem-icon-button class="send-button"><button aria-label="Mesaj gönder"> and only appears with
// text; uploads go through "Yükleme ve araçlar". Gemini runs its own Quill build; this uses Quill 2.
import Quill from 'quill';
import { attachButton, fileInput, h, record } from './common.js';

const host = h('rich-textarea', { class: 'text-input-field_textarea', enterkeyhint: 'send' });
const sendBtn = h('button', { 'aria-label': 'Mesaj gönder', 'aria-disabled': 'false' });
const sendBox = h('div', { class: 'send-button-container', hidden: '' }, h('gem-icon-button', { class: 'send-button submit' }, sendBtn));
const files = fileInput();

const quill = new Quill(host, {
  formats: [],
  modules: {
    toolbar: false,
    keyboard: {
      bindings: {
        send: {
          key: 'Enter',
          shiftKey: false,
          handler: () => {
            doSend();
            return false;
          },
        },
      },
    },
  },
});
quill.root.setAttribute('role', 'textbox');
quill.root.setAttribute('aria-multiline', 'true');
quill.root.setAttribute('aria-label', 'Gemini için bir istem girin');
quill.root.classList.add('textarea', 'new-input-ui');

const text = () => quill.getText().replace(/\n$/, '');
quill.on('text-change', () => sendBox.toggleAttribute('hidden', text().trim() === ''));

function doSend(): void {
  if (record(text())) quill.setText('');
}
sendBtn.addEventListener('click', doSend);

document.body.append(
  h('div', { class: 'text-input-field' }, h('div', { class: 'text-input-field_textarea-inner' }, h('div', { class: 'textarea-wrapper' }, host)), attachButton('Yükleme ve araçlar', files), files, sendBox),
);
quill.focus();
