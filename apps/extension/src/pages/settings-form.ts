// Options page form <-> policy (ADR-0015). Values are read and written only via .value / .checked.
import { Action, DataType, configuredAction, isHostname, type Policy } from '@sbg/contracts';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function field(doc: Document, id: string): Field {
  const el = doc.getElementById(id);
  if (el === null || !('value' in el) || !('disabled' in el)) throw new Error(`missing #${id}`);
  return el as Field;
}
const checkbox = (doc: Document, id: string) => field(doc, id) as HTMLInputElement;

/** One domain per line (commas and spaces also separate); lower-cased, de-duplicated. */
export function parseDomains(text: string): { domains: string[]; invalid: string[] } {
  const items = [...new Set(text.split(/[\s,;]+/).map((d) => d.trim().toLowerCase()).filter((d) => d.length > 0))];
  return { domains: items.filter((d) => isHostname(d)), invalid: items.filter((d) => !isHostname(d)) };
}

/** Block is the default and is stored as an absent field, which every extension version accepts. */
function unmaskable(value: string): { unmaskableFiles?: 'monitor' | 'warn' } {
  return value === 'monitor' || value === 'warn' ? { unmaskableFiles: value } : {};
}

export function fillForm(doc: Document, policy: Policy, readOnly: boolean): void {
  checkbox(doc, 'dlp-enabled').checked = policy.dlp.enabled;
  for (const type of DataType.options) field(doc, `act-${type}`).value = configuredAction(policy, type);
  field(doc, 'oversize').value = policy.dlp.oversize ?? 'block';
  field(doc, 'unmaskable').value = policy.dlp.unmaskableFiles ?? 'block';
  checkbox(doc, 'messaging').checked = policy.dlp.messaging !== false;
  checkbox(doc, 'pw-enabled').checked = policy.password.enabled;
  field(doc, 'pw-idp').value = policy.password.idpDomains.join('\n');
  field(doc, 'pw-allow').value = policy.password.allowDomains.join('\n');
  checkbox(doc, 'phishing-enabled').checked = policy.phishing.enabled;
  field(doc, 'aitm').value = policy.phishing.aitm ?? 'block';
  checkbox(doc, 'bec-enabled').checked = policy.bec?.enabled !== false;
  checkbox(doc, 'clickfix-enabled').checked = policy.clickfix.enabled;
  field(doc, 'clickfix-action').value = policy.clickfix.action;
  for (const el of Array.from(doc.querySelectorAll<Field>('#settings input, #settings select, #settings textarea, #settings button'))) {
    el.disabled = readOnly;
  }
}

export type FormResult = { ok: true; policy: Policy } | { ok: false; invalidDomains: string[] };

/** Reads the form on top of `base`; fields the form does not show keep their base values. */
export function readForm(doc: Document, base: Policy): FormResult {
  const actions: Partial<Record<DataType, Action>> = {};
  for (const type of DataType.options) {
    const a = Action.safeParse(field(doc, `act-${type}`).value);
    actions[type] = a.success ? a.data : 'monitor';
  }
  const idp = parseDomains(field(doc, 'pw-idp').value);
  const allow = parseDomains(field(doc, 'pw-allow').value);
  const invalidDomains = [...idp.invalid, ...allow.invalid];
  if (invalidDomains.length > 0) return { ok: false, invalidDomains };
  const rest: Policy = { ...base };
  delete rest.drill; // organisation-only fields (ADR-0015)
  delete rest.privacyNoticeUrl;
  const baseDlp = { ...base.dlp };
  delete baseDlp.unmaskableFiles; // set below from the form; block is stored as absent
  const basePhishing = { ...base.phishing };
  delete basePhishing.aitm; // likewise (ADR-0020)
  return {
    ok: true,
    policy: {
      ...rest,
      version: 0,
      dlp: {
        ...baseDlp,
        enabled: checkbox(doc, 'dlp-enabled').checked,
        actions,
        oversize: field(doc, 'oversize').value === 'warn' ? 'warn' : 'block',
        ...unmaskable(field(doc, 'unmaskable').value),
        messaging: checkbox(doc, 'messaging').checked,
      },
      password: { enabled: checkbox(doc, 'pw-enabled').checked, idpDomains: idp.domains, allowDomains: allow.domains },
      phishing: {
        ...basePhishing,
        enabled: checkbox(doc, 'phishing-enabled').checked,
        ...(field(doc, 'aitm').value === 'warn' ? { aitm: 'warn' as const } : {}),
      },
      bec: { enabled: checkbox(doc, 'bec-enabled').checked },
      clickfix: {
        enabled: checkbox(doc, 'clickfix-enabled').checked,
        action: field(doc, 'clickfix-action').value === 'warn' ? 'warn' : 'block',
      },
    },
  };
}

const ACTION_LABEL: Record<Action, string> = { monitor: 'opt_monitor', warn: 'opt_warn', mask: 'opt_mask', block: 'opt_block' };

/** One row per data type: label + action select (#act-<type>). Text via textContent only. */
export function buildActionRows(doc: Document, container: HTMLElement, t: (key: string) => string): void {
  for (const type of DataType.options) {
    const row = doc.createElement('label');
    row.className = 'row';
    const name = doc.createElement('span');
    name.textContent = t(`opt_type_${type}`);
    const sel = doc.createElement('select');
    sel.id = `act-${type}`;
    for (const a of Action.options) {
      const opt = doc.createElement('option');
      opt.value = a;
      opt.textContent = t(ACTION_LABEL[a]);
      sel.append(opt);
    }
    row.append(name, sel);
    container.append(row);
  }
}
