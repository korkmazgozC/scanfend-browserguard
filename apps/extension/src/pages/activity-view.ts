// ADR-0028: turns the events this browser sent into table rows for the options page. Pure: the
// page fills cells with textContent.
import type { ActivityReply, SentItem } from '../shared/messages.js';
import { describeCounts } from '../shared/i18n.js';

export interface ActivityRow {
  time: string;
  type: string;
  where: string;
  action: string;
  detail: string;
  pending: boolean;
}
type Translate = (key: string, subs?: string[]) => string;

function detail(e: SentItem, t: Translate): string {
  const parts: string[] = [];
  if (e.counts && Object.keys(e.counts).length > 0) parts.push(describeCounts(e.counts));
  if (e.fileMeta) parts.push(t('act_file', [e.fileMeta.ext, String(e.fileMeta.sizeKb)]));
  if (e.overrideReason !== undefined && e.overrideReason !== '') parts.push(t('act_reason', [e.overrideReason]));
  if (e.extensionCount !== undefined) parts.push(t('act_extensions', [String(e.extensionCount)]));
  if (e.errorCode !== undefined) parts.push(t('act_error', [e.errorCode]));
  if (e.drill) parts.push(`${e.drill.scenario}: ${e.drill.outcome}`);
  return parts.join(' · ');
}

function row(e: SentItem, pending: boolean, t: Translate, time: (ts: string) => string): ActivityRow {
  return {
    time: pending ? `${time(e.ts)} (${t('act_pending')})` : time(e.ts),
    type: t(`act_type_${e.type}`),
    where: [e.domain, e.aiTool].filter((v) => v !== undefined).join(' · '),
    action: e.action === undefined ? '' : t(`act_action_${e.action}`),
    detail: detail(e, t),
    pending,
  };
}

/** Newest first: what still waits in the queue, then what was sent. */
export function activityRows(data: Pick<ActivityReply, 'queued' | 'sent'>, t: Translate, time: (ts: string) => string): ActivityRow[] {
  const byTime = (a: SentItem, b: SentItem) => b.ts.localeCompare(a.ts);
  return [...[...data.queued].sort(byTime).map((e) => row(e, true, t, time)), ...[...data.sent].sort(byTime).map((e) => row(e, false, t, time))];
}
