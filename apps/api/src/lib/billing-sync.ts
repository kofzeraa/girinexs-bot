import { prisma } from "@girinexs/db";
import { log } from "@girinexs/shared";
import { addFrequency } from "./entitlement";
import {
  getAuthorizedPayment,
  getPayment,
  getPreapproval,
  getPreapprovalPlan,
  setPreapprovalStatus,
  type MpPayment,
} from "./mp";

/**
 * Toda a liberação/suspensão de Premium nasce aqui, a partir do que o
 * Mercado Pago responde ao ser CONSULTADO — nunca do corpo do webhook
 * e nunca do redirecionamento de retorno do checkout.
 */

const STATUS_MAP: Record<string, string> = {
  pending: "pending",
  authorized: "authorized",
  paused: "paused",
  cancelled: "cancelled",
};

export async function syncPreapproval(mpId: string) {
  const pre = await getPreapproval(mpId);
  let sub = await prisma.subscription.findUnique({ where: { mercadopagoSubscriptionId: mpId } });
  if (!sub && pre.external_reference?.startsWith("sub:")) {
    sub = await prisma.subscription.findUnique({ where: { id: pre.external_reference.slice(4) } });
  }
  if (!sub) {
    log("warn", "preapproval sem assinatura local", { mpId });
    return null;
  }
  let status = STATUS_MAP[pre.status] ?? sub.status;
  // payment_failed só é limpo por um pagamento aprovado
  if (pre.status === "authorized" && sub.status === "payment_failed") status = "payment_failed";

  const data: Record<string, unknown> = {
    mercadopagoSubscriptionId: mpId,
    status,
    nextBillingAt: pre.next_payment_date ? new Date(pre.next_payment_date) : sub.nextBillingAt,
  };
  if (pre.status === "authorized" && !sub.startedAt) data.startedAt = new Date();
  if (pre.status === "cancelled" && !sub.cancelledAt) data.cancelledAt = new Date();
  const updated = await prisma.subscription.update({ where: { id: sub.id }, data });

  // Troca de plano: ao autorizar a nova assinatura, cancela as outras do mesmo servidor
  if (pre.status === "authorized") await cancelSupersededSubscriptions(updated.id, updated.guildId);
  return updated;
}

async function cancelSupersededSubscriptions(keepId: string, guildId: string) {
  const others = await prisma.subscription.findMany({
    where: { guildId, id: { not: keepId }, status: { in: ["authorized", "payment_failed", "paused"] }, mercadopagoSubscriptionId: { not: null } },
  });
  for (const o of others) {
    try {
      await setPreapprovalStatus(o.mercadopagoSubscriptionId!, "cancelled");
      await prisma.subscription.update({ where: { id: o.id }, data: { status: "cancelled", cancelledAt: new Date() } });
    } catch (e) {
      log("error", "falha ao cancelar assinatura substituída", { id: o.id });
    }
  }
}

export async function syncAuthorizedPayment(id: string) {
  const ap = await getAuthorizedPayment(id);
  if (ap.preapproval_id) await syncPreapproval(ap.preapproval_id);
  if (ap.payment?.id) return syncPayment(String(ap.payment.id), ap.preapproval_id);
  return null;
}

type Target =
  | { kind: "subscription"; subscriptionId: string }
  | { kind: "pix"; userId: string; guildId: string; planId: string }
  | null;

async function resolveTarget(p: MpPayment, preapprovalHint?: string): Promise<Target> {
  const ref = p.external_reference ?? "";
  if (ref.startsWith("sub:")) return { kind: "subscription", subscriptionId: ref.slice(4) };
  if (ref.startsWith("pix|")) {
    const [, userId, guildId, planId] = ref.split("|");
    if (userId && guildId && planId) return { kind: "pix", userId, guildId, planId };
  }
  const preId = preapprovalHint ?? (p.metadata?.preapproval_id as string | undefined);
  if (preId) {
    const sub = await prisma.subscription.findUnique({ where: { mercadopagoSubscriptionId: preId } });
    if (sub) return { kind: "subscription", subscriptionId: sub.id };
  }
  return null;
}

export async function syncPayment(paymentId: string, preapprovalHint?: string) {
  const p = await getPayment(paymentId);
  const target = await resolveTarget(p, preapprovalHint);
  if (!target) {
    log("warn", "pagamento sem vínculo com assinatura/PIX", { paymentId });
    return null;
  }

  const existing = await prisma.payment.findUnique({ where: { externalPaymentId: String(p.id) } });
  const wasApproved = existing?.status === "approved";
  const isApproved = p.status === "approved";
  const amountCents = Math.round(p.transaction_amount * 100);
  const paidAt = isApproved ? new Date(p.date_approved ?? Date.now()) : null;

  if (target.kind === "subscription") {
    const sub = await prisma.subscription.findUnique({ where: { id: target.subscriptionId }, include: { plan: true } });
    if (!sub) return null;
    await prisma.$transaction(async (tx) => {
      await tx.payment.upsert({
        where: { externalPaymentId: String(p.id) },
        create: {
          subscriptionId: sub.id, userId: sub.userId, guildId: sub.guildId, planId: sub.planId,
          amountCents, currency: p.currency_id ?? "BRL", paymentMethod: p.payment_type_id ?? p.payment_method_id ?? null,
          kind: "subscription", externalPaymentId: String(p.id), status: p.status, paidAt,
        },
        update: { status: p.status, paidAt: paidAt ?? existing?.paidAt ?? null, amountCents },
      });
      if (isApproved && !wasApproved) {
        const base = sub.currentPeriodEnd && sub.currentPeriodEnd > new Date() ? sub.currentPeriodEnd : new Date();
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            currentPeriodEnd: addFrequency(base, sub.plan.frequency, sub.plan.frequencyType),
            status: sub.status === "cancelled" || sub.status === "paused" ? sub.status : "authorized",
            lastFailedAt: null,
            startedAt: sub.startedAt ?? new Date(),
          },
        });
      } else if (!isApproved && ["rejected", "cancelled"].includes(p.status) && !wasApproved) {
        if (["authorized", "payment_failed"].includes(sub.status)) {
          await tx.subscription.update({ where: { id: sub.id }, data: { status: "payment_failed", lastFailedAt: new Date() } });
        }
      }
    });
    return sub.id;
  }

  // PIX avulso: concede período empilhável numa assinatura "manual" (sem id no Mercado Pago)
  const plan = await prisma.plan.findUnique({ where: { id: target.planId } });
  if (!plan) return null;
  await prisma.$transaction(async (tx) => {
    let manual = await tx.subscription.findFirst({
      where: { guildId: target.guildId, planId: plan.id, mercadopagoSubscriptionId: null },
    });
    if (!manual) {
      manual = await tx.subscription.create({
        data: { userId: target.userId, guildId: target.guildId, planId: plan.id, status: "pending", amountCents },
      });
    }
    await tx.payment.upsert({
      where: { externalPaymentId: String(p.id) },
      create: {
        subscriptionId: manual.id, userId: target.userId, guildId: target.guildId, planId: plan.id,
        amountCents, currency: p.currency_id ?? "BRL", paymentMethod: "pix", kind: "pix_oneoff",
        externalPaymentId: String(p.id), status: p.status, paidAt,
      },
      update: { status: p.status, paidAt: paidAt ?? existing?.paidAt ?? null },
    });
    if (isApproved && !wasApproved) {
      const base = manual.currentPeriodEnd && manual.currentPeriodEnd > new Date() ? manual.currentPeriodEnd : new Date();
      await tx.subscription.update({
        where: { id: manual.id },
        data: {
          status: "authorized",
          startedAt: manual.startedAt ?? new Date(),
          currentPeriodEnd: addFrequency(base, plan.frequency, plan.frequencyType),
        },
      });
    }
  });
  return "pix";
}

export async function syncPlan(mpPlanId: string) {
  // Apenas confirma que o plano existe; preço/benefícios são geridos pela aplicação.
  const remote = await getPreapprovalPlan(mpPlanId);
  const local = await prisma.plan.findUnique({ where: { mercadopagoPlanId: mpPlanId } });
  if (!local) log("warn", "plano MP sem plano local", { mpPlanId });
  return { remote, local };
}

/** Job periódico: converte em "expired" o que já perdeu o direito de acesso. */
export async function expireLapsedSubscriptions(graceDays: number) {
  const now = new Date();
  const graceCut = new Date(now.getTime() - graceDays * 86_400_000);
  const r1 = await prisma.subscription.updateMany({
    where: { status: "cancelled", currentPeriodEnd: { lt: now } },
    data: { status: "expired" },
  });
  const r2 = await prisma.subscription.updateMany({
    where: { status: "payment_failed", currentPeriodEnd: { lt: now }, lastFailedAt: { lt: graceCut } },
    data: { status: "expired" },
  });
  return r1.count + r2.count;
}
