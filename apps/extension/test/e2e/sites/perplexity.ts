// perplexity.ai as seen on the live site (2026-11-25): a Lexical editor without an id,
// div[contenteditable][role=textbox][data-lexical-editor], no <form>; Enter sends; the send button
// is <button type="button" aria-label="Gönder">; a hidden multi-file input behind the attach button.
import { $createParagraphNode, $getRoot, COMMAND_PRIORITY_HIGH, KEY_ENTER_COMMAND, createEditor } from 'lexical';
import { registerPlainText } from '@lexical/plain-text';
import { attachButton, fileInput, h, record } from './common.js';

const root = h('div', { contenteditable: 'true', role: 'textbox', 'aria-label': 'Bağlayıcılar için @ yazın', spellcheck: 'true' });
const sendBtn = h('button', { type: 'button', 'aria-label': 'Gönder' });
const files = fileInput({ accept: '.txt,.csv,.md,.json,.pdf' });

const editor = createEditor({
  namespace: 'ask',
  onError: (e) => {
    throw e;
  },
});
editor.setRootElement(root);
registerPlainText(editor);

const text = () => editor.getEditorState().read(() => $getRoot().getTextContent());

function doSend(): void {
  if (!record(text())) return;
  editor.update(() => {
    $getRoot().clear().append($createParagraphNode());
  });
}
editor.registerCommand(
  KEY_ENTER_COMMAND,
  (e) => {
    if (e?.shiftKey) return false;
    e?.preventDefault();
    doSend();
    return true;
  },
  COMMAND_PRIORITY_HIGH,
);
sendBtn.addEventListener('click', doSend);

document.body.append(h('div', { class: 'relative' }, h('div', { class: 'relative min-w-0 w-full' }, root), attachButton('Dosya, eklenti ve daha fazlasını ekle', files), files, sendBtn));
root.focus();
