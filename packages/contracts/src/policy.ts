import { z } from 'zod';
import { DataType, DrillScenario } from './common.js';

export const Action = z.enum(['monitor', 'warn', 'mask', 'block']);
export type Action = z.infer<typeof Action>;

/** Longest drill campaign (ADR-0013). */
export const MAX_DRILL_DAYS = 14;

/** A drill campaign: each device sees at most one drill at a random moment in [startsAt, endsAt). */
export const Drill = z
  .object({
    campaign: z.string().uuid(),
    scenarios: z.array(DrillScenario).min(1).max(2),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
  })
  .strict();
export type Drill = z.infer<typeof Drill>;

const DomainList = z.array(z.string().max(253)).max(1000);

export const Policy = z
  .object({
    version: z.number().int(),
    mode: z.enum(['monitor_only', 'enforce']),
    dlp: z
      .object({
        enabled: z.boolean(),
        actions: z.partialRecord(DataType, Action),
        allowedAiTools: z.array(z.string().max(64)).max(100),
        /** Text longer than the DLP scan limit (5 MB): what to do with the unscanned rest. Absent = block. */
        oversize: z.enum(['warn', 'block']).optional(),
        /**
         * Files that cannot be rewritten with values masked (images, PDF, Office; ADR-0019): what
         * "mask" means for them. Absent = block. Needs extension 0.6.0 or later: older extensions
         * reject a policy carrying this field and keep their previous policy.
         */
        unmaskableFiles: z.enum(['monitor', 'warn', 'block']).optional(),
        /** Apply the same rules in web messaging apps (WhatsApp, Telegram; ADR-0011). Absent = on. */
        messaging: z.boolean().optional(),
      })
      .strict(),
    password: z
      .object({
        enabled: z.boolean(),
        idpDomains: DomainList,
        allowDomains: DomainList,
        /**
         * The sign-in password typed on another site in a managed browser (ADR-0031). Absent =
         * warn: the user may keep using it on that site, and the choice is reported. `block`
         * refuses, as every extension before 0.9.2 does; those reject a policy that sets the
         * field, so warn is stored as absent.
         */
        reuse: z.enum(['warn', 'block']).optional(),
      })
      .strict(),
    phishing: z
      .object({
        enabled: z.boolean(),
        blocklistVersion: z.string().max(64),
        /**
         * Genuine Microsoft / Google sign-in page on a foreign host (AiTM proxy, ADR-0020).
         * Absent = block. Extensions before 0.7.0 reject a policy that sets it, so block is
         * stored as absent.
         */
        aitm: z.enum(['warn', 'block']).optional(),
      })
      .strict(),
    clickfix: z.object({ enabled: z.boolean(), action: z.enum(['warn', 'block']) }).strict(),
    /** IBAN-change fraud warning in web mail (ADR-0009). Absent = enabled. */
    bec: z.object({ enabled: z.boolean() }).strict().optional(),
    /** Phishing / ClickFix drill campaign (ADR-0013). Absent = no campaign. */
    drill: Drill.optional(),
    privacyNoticeUrl: z.string().url().max(2048).optional(),
  })
  .strict();
export type Policy = z.infer<typeof Policy>;

/** Safe defaults used before the first policy arrives. */
export const DEFAULT_POLICY: Policy = {
  version: 0,
  mode: 'enforce',
  dlp: {
    enabled: true,
    actions: { tckn: 'warn', vkn: 'warn', iban: 'warn', card: 'block', email_bulk: 'warn', phone_bulk: 'warn', secret: 'warn' },
    allowedAiTools: [],
    oversize: 'block',
  },
  password: {
    enabled: true,
    idpDomains: ['login.microsoftonline.com', 'accounts.google.com'],
    allowDomains: [],
  },
  phishing: { enabled: true, blocklistVersion: '0' },
  clickfix: { enabled: true, action: 'block' },
};

/** ADR-0031: what a managed browser does when the sign-in password is typed on another site. */
export function passwordReuseAction(policy: Policy): 'warn' | 'block' {
  return policy.password.reuse ?? 'warn';
}

/**
 * Action for data types added after a policy was saved (ADR-0017): a policy from an older console
 * or options page has no entry for them, and a new protection should not start silent.
 */
const LATER_TYPE_DEFAULTS: Partial<Record<DataType, Action>> = { secret: 'warn' };

/** The action configured for a type; a missing entry means `monitor`, except for later types. */
export function configuredAction(policy: Policy, type: DataType): Action {
  return policy.dlp.actions[type] ?? LATER_TYPE_DEFAULTS[type] ?? 'monitor';
}

/** In monitor_only mode every action degrades to `monitor`. */
export function effectiveAction(policy: Policy, type: DataType): Action {
  if (policy.mode === 'monitor_only') return 'monitor';
  return configuredAction(policy, type);
}

const ACTION_RANK: Record<Action, number> = { monitor: 0, warn: 1, mask: 2, block: 3 };

/** Picks the strictest action among the detected types. */
export function strictestAction(policy: Policy, types: readonly DataType[]): Action {
  let best: Action = 'monitor';
  for (const t of types) {
    const a = effectiveAction(policy, t);
    if (ACTION_RANK[a] > ACTION_RANK[best]) best = a;
  }
  return best;
}
