// chat.deepseek.com: a React-controlled <textarea id="chat-input">, Enter sends; the send control
// is a <div role="button"> whose aria-disabled follows the text; files go through a hidden input.
// The live composer needs a login; this follows the catalog selectors with a real React field.
import { createElement as e, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { record, state } from './common.js';

function Composer() {
  const [value, setValue] = useState('');
  const empty = value.trim() === '';
  const send = () => {
    if (record(value)) setValue('');
  };
  return e(
    'div',
    { className: 'chat-input-area' },
    e('textarea', {
      id: 'chat-input',
      placeholder: "DeepSeek'e mesaj gönder",
      value,
      onChange: (ev: { target: HTMLTextAreaElement }) => setValue(ev.target.value),
      onKeyDown: (ev: KeyboardEvent<HTMLTextAreaElement>) => {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) {
          ev.preventDefault();
          send();
        }
      },
    }),
    e('input', {
      type: 'file',
      hidden: true,
      multiple: true,
      onChange: (ev: { target: HTMLInputElement }) => {
        for (const f of Array.from(ev.target.files ?? [])) void f.text().then((t) => state.files.push(t));
      },
    }),
    e('div', { role: 'button', className: 'ds-icon-button send', 'aria-disabled': String(empty), onClick: () => !empty && send() }, '↑'),
  );
}

const mount = document.createElement('div');
document.body.append(mount);
createRoot(mount).render(e(Composer));
