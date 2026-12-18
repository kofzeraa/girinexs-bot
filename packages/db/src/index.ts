export * from "@prisma/client";
export { prisma } from "./client";
export * from "./entitlement";

import type { Prisma as PrismaNs } from "@prisma/client";
/** Converte um valor já validado para o tipo aceito pelas colunas Json do Prisma. */
export const asJson = (v: unknown) => v as PrismaNs.InputJsonValue;
