// claude.ai composer: a ProseMirror (tiptap) editor, div.ProseMirror[contenteditable], Enter
// sends, Shift+Enter breaks the line; a "Send message" button and a hidden file input
// (data-testid="file-upload"). The live composer needs a login, so this follows the catalog
// selectors and the public DOM; the editor is the real ProseMirror.
import { baseKeymap } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { schema } from 'prosemirror-schema-basic';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { attachButton, fileInput, h, record } from './common.js';

const mount = h('div', { 'aria-label': 'Write your prompt to Claude' });
const send = h('button', { type: 'button', 'aria-label': 'Send message', disabled: '' });
const files = fileInput({ 'data-testid': 'file-upload' });

const text = (s: EditorState) => s.doc.textBetween(0, s.doc.content.size, '\n');

const view: EditorView = new EditorView(mount, {
  state: EditorState.create({
    schema,
    plugins: [
      keymap({
        Enter: () => {
          doSend();
          return true;
        },
        'Shift-Enter': baseKeymap['Enter'] ?? (() => false),
      }),
      keymap(baseKeymap),
    ],
  }),
  attributes: { translate: 'no', enterkeyhint: 'enter', role: 'textbox', 'aria-multiline': 'true' },
  dispatchTransaction(tr) {
    view.updateState(view.state.apply(tr));
    send.toggleAttribute('disabled', text(view.state).trim() === '');
  },
});

function doSend(): void {
  if (!record(text(view.state))) return;
  view.dispatch(view.state.tr.delete(0, view.state.doc.content.size));
}
send.addEventListener('click', doSend);

document.body.append(h('fieldset', { class: 'flex w-full' }, mount, files, attachButton('Add files', files), send));
view.focus();
