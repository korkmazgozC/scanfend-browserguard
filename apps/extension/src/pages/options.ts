// Options page (ADR-0015). Personal mode: edit the policy kept on this device. Managed: read-only.
import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { ActivityReply, SaveReply, SettingsReply } from '../shared/messages.js';
import { activityRows } from './activity-view.js';
import { t } from '../shared/i18n.js';
import { applyI18n } from './common.js';
import { buildActionRows, fillForm, readForm } from './settings-form.js';

const status = document.getElementById('status');
const say = (text: string) => {
  if (status) status.textContent = text;
};

let base: Policy = DEFAULT_POLICY;

const keptField = () => document.getElementById('pw-kept') as HTMLTextAreaElement | null;
/** Personal mode only: the sites where the user chose to keep using a reused password. */
function showKept(sites: string[] | undefined): void {
  const row = document.getElementById('pw-kept-row');
  const field = keptField();
  if (!row || !field) return;
  row.hidden = sites === undefined;
  field.value = (sites ?? []).join('\n');
}
const readKept = (): string[] => [...new Set((keptField()?.value ?? '').split(/[\s,;]+/).map((d) => d.trim().toLowerCase()).filter((d) => d.length > 0 && d.length <= 253))].slice(0, 500);

async function load(): Promise<void> {
  const reply = SettingsReply.safeParse(await chrome.runtime.sendMessage({ kind: 'getSettings' }).catch(() => undefined));
  if (!reply.success) {
    say(t('opt_error'));
    return;
  }
  base = reply.data.policy;
  document.getElementById(reply.data.managed ? 'mode-managed' : 'mode-personal')?.removeAttribute('hidden');
  fillForm(document, base, reply.data.managed);
  showKept(reply.data.managed ? undefined : (reply.data.keptSites ?? []));
  document.getElementById('settings')?.removeAttribute('hidden');
  if (reply.data.managed) await showActivity();
}

/** ADR-0028 (managed only): the events this browser sent to the organisation, newest first. */
async function showActivity(): Promise<void> {
  const reply = ActivityReply.safeParse(await chrome.runtime.sendMessage({ kind: 'getActivity' }).catch(() => undefined));
  const body = document.getElementById('activity-rows');
  if (!reply.success || !reply.data.managed || !body) return;
  const rows = activityRows(reply.data, (k, subs) => t(k, subs), (ts) => new Date(ts).toLocaleString());
  body.replaceChildren(
    ...rows.map((r) => {
      const tr = document.createElement('tr');
      if (r.pending) tr.className = 'pending';
      for (const text of [r.time, r.type, r.where, r.action, r.detail]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
  document.getElementById(rows.length > 0 ? 'activity-table' : 'activity-none')?.removeAttribute('hidden');
  document.getElementById('activity')?.removeAttribute('hidden');
}

async function save(): Promise<void> {
  const form = readForm(document, base);
  if (!form.ok) {
    say(t('opt_bad_domains', [form.invalidDomains.slice(0, 5).join(', ')]));
    return;
  }
  const reply = SaveReply.safeParse(await chrome.runtime.sendMessage({ kind: 'saveSettings', policy: form.policy, keptSites: readKept() }).catch(() => undefined));
  if (reply.success && reply.data.ok) {
    base = form.policy;
    say(t('opt_saved'));
  } else {
    say(t('opt_error'));
  }
}

async function reset(): Promise<void> {
  const reply = SaveReply.safeParse(await chrome.runtime.sendMessage({ kind: 'resetSettings' }).catch(() => undefined));
  if (reply.success && reply.data.ok) {
    base = DEFAULT_POLICY;
    fillForm(document, base, false);
    showKept([]);
    say(t('opt_saved'));
  } else {
    say(t('opt_error'));
  }
}

const actions = document.getElementById('actions');
if (actions) buildActionRows(document, actions, (k) => t(k));
applyI18n();
document.getElementById('settings')?.addEventListener('submit', (e) => {
  e.preventDefault();
  void save();
});
document.getElementById('reset')?.addEventListener('click', () => void reset());
void load();
