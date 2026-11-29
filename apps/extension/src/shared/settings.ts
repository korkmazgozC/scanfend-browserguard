// Personal mode (ADR-0015): without managed configuration the user sets the policy on the
// options page. It must be a plain policy: no drill campaign, no notice URL, version 0.
import { PolicyInput } from '@sbg/contracts';

export const PersonalPolicy = PolicyInput.refine(
  (p) => p.version === 0 && p.drill === undefined && p.privacyNoticeUrl === undefined,
  'not a personal policy',
);
