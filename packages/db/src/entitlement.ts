import {
  DEFAULT_PLAN_LIMITS,
  hasPaidAccess,
  type PlanLimits,
  type PlanTier,
  type SubscriptionStatus,
} from "@girinexs/shared";
import { prisma } from "./client";

export interface BillingPolicy {
  graceDays: number;
  pausedPolicy: "keep_until_period_end" | "revoke";
}

const DEFAULT_POLICY: BillingPolicy = { graceDays: 3, pausedPolicy: "revoke" };

export async function getBillingPolicy(): Promise<BillingPolicy> {
  const row = await prisma.platformSetting.findUnique({ where: { key: "billing_policy" } });
  return { ...DEFAULT_POLICY, ...((row?.value as Partial<BillingPolicy>) ?? {}) };
}

const TIER_RANK: Record<string, number> = { FREE: 0, PREMIUM: 1, BUSINESS: 2 };

export interface Entitlement {
  tier: PlanTier;
  limits: PlanLimits;
  subscriptionId: string | null;
  accessUntil: Date | null;
}

/** Plano efetivo de UM servidor, calculado apenas a partir do banco (confirmado por webhook/API). */
export async function getGuildEntitlement(guildId: string): Promise<Entitlement> {
  const [subs, policy] = await Promise.all([
    prisma.subscription.findMany({ where: { guildId }, include: { plan: true } }),
    getBillingPolicy(),
  ]);
  let best: Entitlement = {
    tier: "FREE",
    limits: DEFAULT_PLAN_LIMITS.FREE,
    subscriptionId: null,
    accessUntil: null,
  };
  for (const s of subs) {
    const ok = hasPaidAccess({
      status: s.status as SubscriptionStatus,
      currentPeriodEnd: s.currentPeriodEnd,
      graceDays: policy.graceDays,
      pausedPolicy: policy.pausedPolicy,
      lastFailedAt: s.lastFailedAt,
    });
    if (!ok) continue;
    const tier = s.plan.tier as PlanTier;
    if (TIER_RANK[tier] > TIER_RANK[best.tier]) {
      best = {
        tier,
        limits: { ...DEFAULT_PLAN_LIMITS[tier], ...((s.plan.limits as Partial<PlanLimits>) ?? {}) },
        subscriptionId: s.id,
        accessUntil: s.currentPeriodEnd,
      };
    }
  }
  return best;
}

export function addFrequency(from: Date, frequency: number, type: string): Date {
  const d = new Date(from);
  if (type === "days") d.setDate(d.getDate() + frequency);
  else d.setMonth(d.getMonth() + frequency);
  return d;
}
