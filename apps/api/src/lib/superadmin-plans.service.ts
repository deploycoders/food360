import { supabaseAdmin } from "@food360/database";
import {
  isPlanBillingPeriod,
  normalizeCurrencyCode,
  PLAN_CODE_PATTERN,
  SUPPORTED_CURRENCY_CODES,
  validatePlanFeatures,
  validatePlanLimits,
  type PlanBillingPeriod,
  type PlanFeatures,
  type PlanLimits,
  type PlatformPlanItem,
} from "@food360/types";

import { SuperadminServiceError } from "./superadmin.service.js";

const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCY_CODES);

export interface RawPlanRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  price_amount: number | string;
  currency: string;
  billing_period: string;
  limits: Record<string, unknown> | null;
  features: Record<string, unknown> | null;
  is_active: boolean;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

const PLAN_SELECT =
  "id, code, name, description, price_amount, currency, billing_period, limits, features, is_active, sort_order, created_by, created_at, updated_at";

function parsePriceAmount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value < 0 || value > 9_999_999_999.99) return null;
    return Math.round(value * 100) / 100;
  }
  return null;
}

function parseSortOrder(value: unknown): number | null {
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= -10_000 &&
    value <= 10_000
  ) {
    return value;
  }
  return null;
}

function normalizeSupportedCurrency(value: unknown): string | null {
  const code = normalizeCurrencyCode(
    typeof value === "string" ? value : undefined,
  );
  if (!code || !SUPPORTED_CURRENCY_SET.has(code)) {
    return null;
  }
  return code;
}

function mapRawPlan(
  row: RawPlanRow,
  currentSubscriptionsCount?: number,
): PlatformPlanItem {
  const numericPrice =
    typeof row.price_amount === "number"
      ? row.price_amount
      : Number(row.price_amount);

  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description ?? null,
    priceAmount: Number.isFinite(numericPrice) ? numericPrice : 0,
    currency: row.currency,
    billingPeriod: isPlanBillingPeriod(row.billing_period)
      ? row.billing_period
      : "monthly",
    limits: (row.limits ?? {}) as PlanLimits,
    features: (row.features ?? {}) as PlanFeatures,
    isActive: Boolean(row.is_active),
    sortOrder: Number.isFinite(row.sort_order) ? row.sort_order : 0,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(currentSubscriptionsCount !== undefined
      ? { currentSubscriptionsCount }
      : {}),
  };
}

function unwrapSingleRpcRow<T>(data: unknown): T | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    return (data[0] as T | undefined) ?? null;
  }
  return data as T;
}

function mapPlanRpcError(error: unknown): never {
  const pgError = error as { code?: string; message?: string };
  const code = pgError?.code ?? "";
  const message = pgError?.message ?? "";

  if (code === "23505" || message.includes("plans_code_unique")) {
    throw new SuperadminServiceError(
      409,
      "PLAN_CODE_ALREADY_EXISTS",
      "Ya existe un plan registrado con ese código técnico.",
    );
  }

  if (code === "P0002" || message.includes("PLAN_NOT_FOUND")) {
    throw new SuperadminServiceError(
      404,
      "PLAN_NOT_FOUND",
      "No se encontró el plan solicitado.",
    );
  }

  if (code === "42501" || message.includes("SUPERADMIN_REQUIRED")) {
    throw new SuperadminServiceError(
      403,
      "SUPERADMIN_REQUIRED",
      "No tienes permisos de plataforma para administrar planes.",
    );
  }

  if (message.includes("PLAN_CODE_IMMUTABLE")) {
    throw new SuperadminServiceError(
      400,
      "PLAN_CODE_IMMUTABLE",
      "El código técnico del plan es inmutable después de su creación.",
    );
  }

  if (code === "22023") {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_INPUT",
      "Los datos del plan no cumplen las validaciones requeridas.",
    );
  }

  throw error;
}

export const superadminPlansDb = {
  listPlans: async (includeInactive: boolean) => {
    let query = supabaseAdmin.from("plans").select(PLAN_SELECT);
    if (!includeInactive) {
      query = query.eq("is_active", true);
    }
    return query
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });
  },

  getPlanById: async (planId: string) =>
    supabaseAdmin
      .from("plans")
      .select(PLAN_SELECT)
      .eq("id", planId)
      .maybeSingle(),

  listCurrentSubscriptionPlanIds: async () =>
    supabaseAdmin
      .from("restaurant_subscriptions")
      .select("plan_id")
      .eq("is_current", true),

  createPlanRpc: async (params: {
    p_actor_user_id: string;
    p_code: string;
    p_name: string;
    p_description: string | null;
    p_price_amount: number;
    p_currency: string;
    p_billing_period: PlanBillingPeriod;
    p_limits: PlanLimits;
    p_features: PlanFeatures;
    p_is_active: boolean;
    p_sort_order: number;
    p_ip_address: string | null;
  }) => supabaseAdmin.rpc("create_platform_plan", params),

  updatePlanRpc: async (params: {
    p_actor_user_id: string;
    p_plan_id: string;
    p_name: string | null;
    p_has_description: boolean;
    p_description: string | null;
    p_price_amount: number | null;
    p_currency: string | null;
    p_billing_period: PlanBillingPeriod | null;
    p_limits: PlanLimits | null;
    p_features: PlanFeatures | null;
    p_is_active: boolean | null;
    p_sort_order: number | null;
    p_reason: string | null;
    p_ip_address: string | null;
  }) => supabaseAdmin.rpc("update_platform_plan", params),
};

export async function listPlatformPlans(params?: {
  includeInactive?: boolean;
}): Promise<PlatformPlanItem[]> {
  const includeInactive = params?.includeInactive ?? true;

  const [plansRes, subsRes] = await Promise.all([
    superadminPlansDb.listPlans(includeInactive),
    superadminPlansDb.listCurrentSubscriptionPlanIds(),
  ]);

  if (plansRes.error) throw plansRes.error;
  if (subsRes.error) throw subsRes.error;

  const countByPlanId = new Map<string, number>();
  for (const row of (subsRes.data ?? []) as Array<{ plan_id: string }>) {
    countByPlanId.set(row.plan_id, (countByPlanId.get(row.plan_id) ?? 0) + 1);
  }

  return ((plansRes.data ?? []) as RawPlanRow[]).map((row) =>
    mapRawPlan(row, countByPlanId.get(row.id) ?? 0),
  );
}

export async function getPlatformPlanById(
  planId: string,
): Promise<PlatformPlanItem | null> {
  const [planRes, subsRes] = await Promise.all([
    superadminPlansDb.getPlanById(planId),
    superadminPlansDb.listCurrentSubscriptionPlanIds(),
  ]);

  if (planRes.error) throw planRes.error;
  if (subsRes.error) throw subsRes.error;
  if (!planRes.data) return null;

  const row = planRes.data as RawPlanRow;
  const count = ((subsRes.data ?? []) as Array<{ plan_id: string }>).filter(
    (item) => item.plan_id === row.id,
  ).length;

  return mapRawPlan(row, count);
}

export async function createPlatformPlan(params: {
  actorUserId: string;
  code: unknown;
  name: unknown;
  description?: unknown;
  priceAmount: unknown;
  currency: unknown;
  billingPeriod: unknown;
  limits?: unknown;
  features?: unknown;
  isActive?: unknown;
  sortOrder?: unknown;
  ipAddress?: string | null;
}): Promise<PlatformPlanItem> {
  const code =
    typeof params.code === "string" ? params.code.trim().toLowerCase() : "";
  if (!PLAN_CODE_PATTERN.test(code)) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_CODE",
      "El código del plan debe tener entre 3 y 50 caracteres (minúsculas, números, guiones o guiones bajos).",
    );
  }

  const name = typeof params.name === "string" ? params.name.trim() : "";
  if (!name || name.length > 120) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_NAME",
      "El nombre del plan es obligatorio y debe tener como máximo 120 caracteres.",
    );
  }

  let description: string | null = null;
  if (params.description !== undefined && params.description !== null) {
    if (typeof params.description !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_DESCRIPTION",
        "La descripción debe ser texto.",
      );
    }
    const trimmed = params.description.trim();
    if (trimmed.length > 1000) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_DESCRIPTION",
        "La descripción no puede superar los 1000 caracteres.",
      );
    }
    description = trimmed || null;
  }

  const priceAmount = parsePriceAmount(params.priceAmount);
  if (priceAmount === null) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_PRICE",
      "El precio debe ser un importe numérico mayor o igual a 0.",
    );
  }

  const currency = normalizeSupportedCurrency(params.currency);
  if (!currency) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_CURRENCY",
      "La moneda debe ser un código ISO 4217 admitido por Food360.",
    );
  }

  if (!isPlanBillingPeriod(params.billingPeriod)) {
    throw new SuperadminServiceError(
      400,
      "INVALID_BILLING_PERIOD",
      "El período debe ser monthly, quarterly, annual o custom.",
    );
  }

  const limitsValidation = validatePlanLimits(params.limits);
  if (!limitsValidation.valid) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_LIMITS",
      limitsValidation.error,
    );
  }

  const featuresValidation = validatePlanFeatures(params.features);
  if (!featuresValidation.valid) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_FEATURES",
      featuresValidation.error,
    );
  }

  if (params.isActive !== undefined && typeof params.isActive !== "boolean") {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_ACTIVE_FLAG",
      "El campo isActive debe ser booleano.",
    );
  }

  let sortOrder = 0;
  if (params.sortOrder !== undefined) {
    const parsedOrder = parseSortOrder(params.sortOrder);
    if (parsedOrder === null) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_SORT_ORDER",
        "El orden del plan debe ser un número entero válido.",
      );
    }
    sortOrder = parsedOrder;
  }

  const { data, error } = await superadminPlansDb.createPlanRpc({
    p_actor_user_id: params.actorUserId,
    p_code: code,
    p_name: name,
    p_description: description,
    p_price_amount: priceAmount,
    p_currency: currency,
    p_billing_period: params.billingPeriod,
    p_limits: limitsValidation.value,
    p_features: featuresValidation.value,
    p_is_active: params.isActive ?? true,
    p_sort_order: sortOrder,
    p_ip_address: params.ipAddress ?? null,
  });

  if (error) {
    mapPlanRpcError(error);
  }

  const created = unwrapSingleRpcRow<RawPlanRow>(data);
  if (!created) {
    throw new Error("No se recibió el plan creado desde la base de datos.");
  }

  return mapRawPlan(created, 0);
}

export async function updatePlatformPlan(params: {
  actorUserId: string;
  planId: string;
  body: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<PlatformPlanItem> {
  const { body } = params;

  // Regla explícita: el código técnico es inmutable tras la creación.
  if (Object.prototype.hasOwnProperty.call(body, "code")) {
    throw new SuperadminServiceError(
      400,
      "PLAN_CODE_IMMUTABLE",
      "El código técnico del plan no se puede modificar después de crearlo.",
    );
  }

  let name: string | null = null;
  if (body.name !== undefined) {
    if (typeof body.name !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_NAME",
        "El nombre del plan debe ser texto.",
      );
    }
    const trimmed = body.name.trim();
    if (!trimmed || trimmed.length > 120) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_NAME",
        "El nombre del plan es obligatorio (máximo 120 caracteres).",
      );
    }
    name = trimmed;
  }

  let hasDescription = false;
  let description: string | null = null;
  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    hasDescription = true;
    if (body.description === null) {
      description = null;
    } else if (typeof body.description === "string") {
      const trimmed = body.description.trim();
      if (trimmed.length > 1000) {
        throw new SuperadminServiceError(
          400,
          "INVALID_PLAN_DESCRIPTION",
          "La descripción no puede superar los 1000 caracteres.",
        );
      }
      description = trimmed || null;
    } else {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_DESCRIPTION",
        "La descripción debe ser texto o null.",
      );
    }
  }

  let priceAmount: number | null = null;
  if (body.priceAmount !== undefined) {
    const parsed = parsePriceAmount(body.priceAmount);
    if (parsed === null) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_PRICE",
        "El precio debe ser un importe numérico mayor o igual a 0.",
      );
    }
    priceAmount = parsed;
  }

  let currency: string | null = null;
  if (body.currency !== undefined) {
    const normalized = normalizeSupportedCurrency(body.currency);
    if (!normalized) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_CURRENCY",
        "La moneda debe ser un código ISO 4217 admitido por Food360.",
      );
    }
    currency = normalized;
  }

  let billingPeriod: PlanBillingPeriod | null = null;
  if (body.billingPeriod !== undefined) {
    if (!isPlanBillingPeriod(body.billingPeriod)) {
      throw new SuperadminServiceError(
        400,
        "INVALID_BILLING_PERIOD",
        "El período debe ser monthly, quarterly, annual o custom.",
      );
    }
    billingPeriod = body.billingPeriod;
  }

  let limits: PlanLimits | null = null;
  if (body.limits !== undefined) {
    const limitsValidation = validatePlanLimits(body.limits);
    if (!limitsValidation.valid) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_LIMITS",
        limitsValidation.error,
      );
    }
    limits = limitsValidation.value;
  }

  let features: PlanFeatures | null = null;
  if (body.features !== undefined) {
    const featuresValidation = validatePlanFeatures(body.features);
    if (!featuresValidation.valid) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_FEATURES",
        featuresValidation.error,
      );
    }
    features = featuresValidation.value;
  }

  let isActive: boolean | null = null;
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_ACTIVE_FLAG",
        "El campo isActive debe ser booleano.",
      );
    }
    isActive = body.isActive;
  }

  let sortOrder: number | null = null;
  if (body.sortOrder !== undefined) {
    const parsed = parseSortOrder(body.sortOrder);
    if (parsed === null) {
      throw new SuperadminServiceError(
        400,
        "INVALID_PLAN_SORT_ORDER",
        "El orden del plan debe ser un número entero válido.",
      );
    }
    sortOrder = parsed;
  }

  let reason: string | null = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_REASON",
        "El motivo debe ser una cadena de texto.",
      );
    }
    const trimmed = body.reason.trim();
    if (trimmed.length > 500) {
      throw new SuperadminServiceError(
        400,
        "REASON_TOO_LONG",
        "El motivo no puede superar los 500 caracteres.",
      );
    }
    reason = trimmed || null;
  }

  const hasAnyMutation =
    name !== null ||
    hasDescription ||
    priceAmount !== null ||
    currency !== null ||
    billingPeriod !== null ||
    limits !== null ||
    features !== null ||
    isActive !== null ||
    sortOrder !== null;

  if (!hasAnyMutation) {
    throw new SuperadminServiceError(
      400,
      "EMPTY_PLAN_UPDATE",
      "Debes enviar al menos un campo válido para actualizar el plan.",
    );
  }

  const { data, error } = await superadminPlansDb.updatePlanRpc({
    p_actor_user_id: params.actorUserId,
    p_plan_id: params.planId,
    p_name: name,
    p_has_description: hasDescription,
    p_description: description,
    p_price_amount: priceAmount,
    p_currency: currency,
    p_billing_period: billingPeriod,
    p_limits: limits,
    p_features: features,
    p_is_active: isActive,
    p_sort_order: sortOrder,
    p_reason: reason,
    p_ip_address: params.ipAddress ?? null,
  });

  if (error) {
    mapPlanRpcError(error);
  }

  const updated = unwrapSingleRpcRow<RawPlanRow>(data);
  if (!updated) {
    throw new SuperadminServiceError(
      404,
      "PLAN_NOT_FOUND",
      "No se encontró el plan solicitado.",
    );
  }

  return mapRawPlan(updated);
}
