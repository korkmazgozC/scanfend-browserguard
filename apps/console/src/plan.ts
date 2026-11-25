// ADR-0014: which plan warning the console shows (pure, unit-tested).
import { SEAT_WARN_RATIO, type ConsolePlan } from '@sbg/contracts';

export type PlanBanner =
  | { kind: 'expired' }
  | { kind: 'grace' }
  | { kind: 'full' }
  | { kind: 'over' }
  | { kind: 'near' }
  | null;

export function planBanner(plan: ConsolePlan | null): PlanBanner {
  if (plan === null || plan.state === 'unlimited') return null;
  if (plan.state === 'expired') return { kind: 'expired' };
  if (plan.state === 'grace') return { kind: 'grace' };
  if (plan.seatLimit === null || plan.seatAllowance === null) return null;
  if (plan.activeSeats >= plan.seatAllowance) return { kind: 'full' };
  if (plan.activeSeats > plan.seatLimit) return { kind: 'over' };
  if (plan.activeSeats >= Math.ceil(plan.seatLimit * SEAT_WARN_RATIO)) return { kind: 'near' };
  return null;
}

/** After the plan and its grace period end, the console is read-only (policy save, reports). */
export function isReadOnly(plan: ConsolePlan | null): boolean {
  return plan?.state === 'expired';
}
