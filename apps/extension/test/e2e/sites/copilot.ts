// Microsoft Copilot (copilot.microsoft.com now redirects to copilot.com): a React-controlled
// <textarea id="userInput" data-testid="composer-input">, Enter sends, a submit button
// (data-testid="submit-button") that is disabled while empty, and a hidden file input behind
// "Upload". The live composer needs a login; the composer is a real React 19 controlled field.
import { createElement as e, useState, type KeyboardEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { record, state } from './common.js';

function Composer() {
  const [value, setValue] = useState('');
  const send = () => {
    if (record(value)) setValue('');
  };
  return e(
    'div',
    { className: 'composer' },
    e('textarea', {
      id: 'userInput',
      'data-testid': 'composer-input',
      placeholder: 'Message Copilot',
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
      'data-testid': 'file-input',
      onChange: (ev: { target: HTMLInputElement }) => {
        for (const f of Array.from(ev.target.files ?? [])) void f.text().then((t) => state.files.push(t));
      },
    }),
    e('button', { type: 'button', 'data-testid': 'submit-button', 'aria-label': 'Submit message', disabled: value.trim() === '', onClick: send }),
  );
}

const mount = document.createElement('div');
document.body.append(mount);
createRoot(mount).render(e(Composer));
