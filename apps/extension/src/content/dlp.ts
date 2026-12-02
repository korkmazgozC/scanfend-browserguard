// GenAI DLP (PRD F2). Active only on catalog AI sites. All listeners are capture-phase on
// window so they run before the site's own handlers.
import type { AiTool } from '@sbg/ai-catalog';
import type { Action, EventChannel } from '@sbg/contracts';
import { mask, type Counts } from '@sbg/detectors-tr';
import { describeCounts, t } from '../shared/i18n.js';
import { policyRef, reportError, sendEvent } from './bus.js';
import { addCounts, allApproved, approveValues, detectedTypes, dlpPolicyFor, evaluate, fileExt, isScannableFile, stricter, unmaskableAction, type DlpSiteKind, type Evaluation } from './dlp-core.js';
import { extractFileText } from './file-text.js';
import { transferText } from './transfer-text.js';
import { editableFrom, insertText, readText, replaceAll, saveSelection, type Editable } from './editing.js';
import { isOwnUiEvent, showCard } from './ui/card.js';

type DlpChannel = Extract<EventChannel, 'paste' | 'submit' | 'file' | 'drop'>;

export function installDlp(tool: AiTool, kind: DlpSiteKind = 'ai'): void {
  const policy = () => dlpPolicyFor(policyRef.current, kind);
  /** Messaging apps: only the message composer is guarded (not search or other fields). */
  const composerSelector = tool.inputSelectors.join(',');
  const inScope = (el: Editable): boolean => kind === 'ai' || el.closest(composerSelector) !== null;
  /** Values the user explicitly approved with a reason in this page; avoids double prompts on send. */
  let approved = new Set<string>();
  /** The user approved (warn + reason) sending text too large to scan fully. */
  let approvedOversize = false;
  const bypass = { submit: false, drop: false, paste: false };
  const releasing = new WeakSet<HTMLInputElement>();
  const held = new WeakSet<HTMLInputElement>();

  const report = (action: Action | 'warn_override', channel: DlpChannel, counts: Counts | undefined, extra?: { reason?: string; ext?: string; sizeKb?: number }) =>
    sendEvent({
      type: 'dlp',
      action,
      channel,
      ...(counts && Object.keys(counts).length > 0 ? { counts } : {}),
      ...(extra?.reason ? { overrideReason: extra.reason.slice(0, 200) } : {}),
      ...(extra?.ext !== undefined && extra.sizeKb !== undefined ? { fileMeta: { ext: extra.ext, sizeKb: extra.sizeKb } } : {}),
    });

  /** Messaging apps are not "tools": their card bodies have their own wording (`*_msg`). */
  const bodyKey = (key: string) => (kind === 'messaging' ? `${key}_msg` : key);
  const body = (key: string, counts: Counts) => t(bodyKey(key), [tool.name, describeCounts(counts)]);
  /** Oversize texts with nothing found in the scanned part get their own wording. */
  const texts = (ev: Evaluation, verdict: 'block' | 'warn') =>
    ev.oversize && detectedTypes(ev.counts).length === 0
      ? { title: t('dlp_oversize_title'), body: t(bodyKey(`dlp_oversize_${verdict}_body`), [tool.name]) }
      : { title: t(`dlp_${verdict}_title`), body: body(`dlp_${verdict}_body`, ev.counts) };

  function findComposer(): Editable | undefined {
    for (const sel of tool.inputSelectors) {
      const el = editableFrom(document.querySelector(sel));
      if (el) return el;
    }
    return undefined;
  }

  // ---------------- text: paste / drop-text / submit ----------------
  async function handleText(
    ev: Evaluation,
    channel: DlpChannel,
    onAllow: () => void,
    onMask: (masked: string) => void,
    originalText: string,
  ): Promise<void> {
    switch (ev.action) {
      case 'monitor':
        report('monitor', channel, ev.counts);
        return;
      case 'block':
        report('block', channel, ev.counts);
        await showCard({ variant: 'block', ...texts(ev, 'block') });
        return;
      case 'mask':
        onMask(mask(originalText, ev.matches));
        report('mask', channel, ev.counts);
        await showCard({ variant: 'info', title: t('dlp_mask_title'), body: body('dlp_mask_body', ev.counts) });
        return;
      case 'warn': {
        const res = await showCard({ variant: 'warn', ...texts(ev, 'warn') });
        if (res.proceed && res.reason) {
          approved = approveValues(approved, originalText, ev.matches);
          if (ev.oversize) approvedOversize = true;
          report('warn_override', channel, ev.counts, { reason: res.reason });
          onAllow();
        } else {
          report('warn', channel, ev.counts);
        }
      }
    }
  }

  function onPaste(e: ClipboardEvent): void {
    if (bypass.paste || isOwnUiEvent(e) || !e.clipboardData) return;
    const files = Array.from(e.clipboardData.files);
    if (files.length > 0) {
      holdFiles(e, files, 'paste', (list) => {
        const dt = new DataTransfer();
        for (const f of list) dt.items.add(f);
        bypass.paste = true;
        try {
          (e.target ?? document).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        } finally {
          bypass.paste = false;
        }
      });
      return;
    }
    const target = editableFrom(e.target);
    if (kind === 'messaging' && !(target && inScope(target))) return;
    const text = transferText(e.clipboardData);
    const ev = evaluate(text, policy());
    if (!ev) return;
    if (ev.action === 'monitor') return void handleText(ev, 'paste', () => undefined, () => undefined, text);
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = editableFrom(e.target) ?? findComposer();
    const saved = el ? saveSelection(el) : undefined;
    void handleText(
      ev,
      'paste',
      () => el && insertText(el, text, saved),
      (masked) => el && insertText(el, masked, saved),
      text,
    );
  }

  function trySubmit(e: Event, el: Editable, resend: () => void): void {
    const text = readText(el);
    const ev = evaluate(text, policy());
    if (!ev || (allApproved(text, ev.matches, approved) && (!ev.oversize || approvedOversize))) return;
    if (ev.action === 'monitor') return void handleText(ev, 'submit', () => undefined, () => undefined, text);
    e.preventDefault();
    e.stopImmediatePropagation();
    void handleText(
      ev,
      'submit',
      () => {
        bypass.submit = true;
        try {
          resend();
        } finally {
          bypass.submit = false;
        }
      },
      (masked) => replaceAll(el, masked),
      text,
    );
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (bypass.submit || e.key !== 'Enter' || e.shiftKey || e.isComposing || isOwnUiEvent(e)) return;
    const el = editableFrom(e.target);
    if (!el || !inScope(el)) return;
    trySubmit(e, el, () => {
      // Editors such as Quill ignore keys unless they have focus; the card had it until now.
      el.focus();
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    });
  }

  const sendSelector = tool.sendSelectors.join(',');
  function onClick(e: MouseEvent): void {
    if (bypass.submit || isOwnUiEvent(e) || !(e.target instanceof Element)) return;
    const btn = e.target.closest(sendSelector);
    if (!(btn instanceof HTMLElement)) return;
    const el = findComposer();
    if (!el) return;
    // A submit button of another form (a site dialog's "Close") does not send the composer.
    if (btn instanceof HTMLButtonElement && btn.form !== null && !btn.form.contains(el)) return;
    trySubmit(e, el, () => btn.click());
  }

  // ---------------- files: <input type=file>, drop, paste ----------------
  interface FileOutcome {
    release: boolean;
    files: File[];
  }

  async function processFiles(files: File[], channel: DlpChannel): Promise<FileOutcome> {
    type Item = { file: File; ext: string; sizeKb: number; ev?: Evaluation; text?: string };
    const items: Item[] = [];
    for (const file of files) {
      const item: Item = { file, ext: fileExt(file.name), sizeKb: Math.ceil(file.size / 1024) };
      if (isScannableFile(file.name, file.size)) {
        const text = await file.text();
        const ev = evaluate(text, policy());
        if (ev) {
          item.ev = ev;
          item.text = text;
        }
      } else {
        // ADR-0018/0019: Office, PDF and image files cannot be rewritten with the values masked,
        // so mask becomes block. Unsupported or unreadable files come back undefined.
        const text = await extractFileText(file, item.ext);
        const ev = text === undefined ? undefined : evaluate(text, policy());
        if (ev) item.ev = { ...ev, action: unmaskableAction(ev.action, policy()) };
      }
      items.push(item);
    }
    const detected = items.filter((i) => i.ev);
    // Non-scannable or clean files: record type and size only (PRD F2).
    for (const i of items.filter((x) => !x.ev)) report('monitor', channel, undefined, { ext: i.ext, sizeKb: i.sizeKb });
    if (detected.length === 0) return { release: true, files };

    let action: Action = 'monitor';
    let total: Counts = {};
    for (const i of detected) {
      if (i.ev) {
        action = stricter(action, i.ev.action);
        total = addCounts(total, i.ev.counts);
      }
    }
    // A file that was scanned but cannot be rewritten (Office, PDF, image) is never let through
    // masked: with text files in the same upload, the policy's choice for such files applies to all.
    if (action === 'mask' && detected.some((i) => i.text === undefined)) action = unmaskableAction(action, policy());
    const each = (a: Action | 'warn_override', reason?: string) => {
      for (const i of detected) report(a, channel, i.ev?.counts, { ext: i.ext, sizeKb: i.sizeKb, ...(reason ? { reason } : {}) });
    };

    switch (action) {
      case 'monitor':
        each('monitor');
        return { release: true, files };
      case 'block':
        each('block');
        void showCard({ variant: 'block', title: t('dlp_block_title'), body: body('dlp_block_body', total) });
        return { release: false, files: [] };
      case 'mask': {
        const out = items.map((i) =>
          i.ev && i.text !== undefined ? new File([mask(i.text, i.ev.matches)], i.file.name, { type: i.file.type, lastModified: i.file.lastModified }) : i.file,
        );
        each('mask');
        void showCard({ variant: 'info', title: t('dlp_mask_title'), body: body('dlp_file_mask_body', total) });
        return { release: true, files: out };
      }
      case 'warn': {
        const res = await showCard({ variant: 'warn', title: t('dlp_warn_title'), body: body('dlp_warn_body', total) });
        if (res.proceed && res.reason) {
          each('warn_override', res.reason);
          return { release: true, files };
        }
        each('warn');
        return { release: false, files: [] };
      }
    }
  }

  function holdFiles(e: Event, files: File[], channel: DlpChannel, release: (files: File[]) => void): void {
    if (!policy().dlp.enabled) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    processFiles(files, channel)
      .then((o) => o.release && release(o.files))
      .catch(() => {
        reportError('dlp_files');
        release(files); // fail open
      });
  }

  function onFileInput(e: Event): void {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || releasing.has(input)) return;
    const files = input.files ? Array.from(input.files) : [];
    if (files.length === 0 || !policy().dlp.enabled) return;
    e.stopImmediatePropagation();
    if (held.has(input)) return; // 'change' following the 'input' we are already handling
    held.add(input);
    processFiles(files, 'file')
      .then((o) => {
        if (!o.release) {
          input.value = '';
          return;
        }
        if (o.files !== files) {
          const dt = new DataTransfer();
          for (const f of o.files) dt.items.add(f);
          input.files = dt.files;
        }
        releasing.add(input);
        try {
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        } finally {
          releasing.delete(input);
        }
      })
      .catch(() => reportError('dlp_file_input'))
      .finally(() => held.delete(input));
  }

  function onDrop(e: DragEvent): void {
    if (bypass.drop || isOwnUiEvent(e) || !e.dataTransfer) return;
    const files = Array.from(e.dataTransfer.files);
    const target = e.target ?? document;
    if (files.length > 0) {
      const { clientX, clientY } = e;
      holdFiles(e, files, 'drop', (list) => {
        const dt = new DataTransfer();
        for (const f of list) dt.items.add(f);
        bypass.drop = true;
        try {
          target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX, clientY }));
        } finally {
          bypass.drop = false;
        }
      });
      return;
    }
    const text = transferText(e.dataTransfer);
    const ev = evaluate(text, policy());
    if (!ev) return;
    if (ev.action === 'monitor') return void handleText(ev, 'drop', () => undefined, () => undefined, text);
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = editableFrom(target) ?? findComposer();
    void handleText(
      ev,
      'drop',
      () => el && insertText(el, text),
      (masked) => el && insertText(el, masked),
      text,
    );
  }

  const safe =
    <E extends Event>(fn: (e: E) => void) =>
    (e: E) => {
      try {
        fn(e);
      } catch {
        reportError('dlp_handler'); // fail open: never break the page
      }
    };

  window.addEventListener('paste', safe(onPaste), true);
  window.addEventListener('keydown', safe(onKeyDown), true);
  window.addEventListener('click', safe(onClick), true);
  window.addEventListener('input', safe(onFileInput), true);
  window.addEventListener('change', safe(onFileInput), true);
  window.addEventListener('drop', safe(onDrop), true);
}
