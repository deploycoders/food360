export const PLAN_BILLING_PERIODS = [
  "monthly",
  "quarterly",
  "annual",
  "custom",
] as const;

export type PlanBillingPeriod = (typeof PLAN_BILLING_PERIODS)[number];

export const PLAN_BILLING_PERIOD_LABELS: Record<PlanBillingPeriod, string> = {
  monthly: "Mensual",
  quarterly: "Trimestral",
  annual: "Anual",
  custom: "Personalizado",
};

export const SUBSCRIPTION_STATUSES = [
  "trial",
  "active",
  "past_due",
  "expired",
  "cancelled",
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const INITIAL_SUBSCRIPTION_STATUSES = ["trial", "active"] as const;

export type InitialSubscriptionStatus =
  (typeof INITIAL_SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trial: "Prueba",
  active: "Activa",
  past_due: "Vencimiento pendiente",
  expired: "Vencida",
  cancelled: "Cancelada",
};

export const PLAN_LIMIT_KEYS = [
  "max_products",
  "max_categories",
  "max_tables",
  "max_team_members",
  "max_models_3d",
] as const;

export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];

export interface PlanLimitDefinition {
  key: PlanLimitKey;
  label: string;
  description: string;
  unitLabel: string;
}

/**
 * Catálogo controlado de límites basado exclusivamente en entidades existentes
 * en Food360 (products, categories, tables, restaurant_members y modelos 3D/AR).
 * Valor `null` representa sin límite (ilimitado).
 */
export const PLAN_LIMIT_CATALOG: readonly PlanLimitDefinition[] = [
  {
    key: "max_products",
    label: "Productos en carta",
    description: "Cantidad máxima de platillos/productos registrados en el menú.",
    unitLabel: "productos",
  },
  {
    key: "max_categories",
    label: "Categorías de menú",
    description: "Cantidad máxima de categorías para organizar la carta.",
    unitLabel: "categorías",
  },
  {
    key: "max_tables",
    label: "Mesas y códigos QR",
    description: "Cantidad máxima de mesas configurables con QR.",
    unitLabel: "mesas",
  },
  {
    key: "max_team_members",
    label: "Miembros de equipo",
    description: "Cantidad máxima de usuarios activos vinculados al restaurante.",
    unitLabel: "miembros",
  },
  {
    key: "max_models_3d",
    label: "Modelos 3D / AR",
    description: "Cantidad máxima de platillos con modelo 3D/AR habilitado.",
    unitLabel: "modelos 3D",
  },
] as const;

export const PLAN_FEATURE_KEYS = [
  "public_orders",
  "qr_table_ordering",
  "kds",
  "sales_module",
  "models_3d_ar",
  "web_push_notifications",
  "reservations",
  "custom_domain",
] as const;

export type PlanFeatureKey = (typeof PLAN_FEATURE_KEYS)[number];

export interface PlanFeatureDefinition {
  key: PlanFeatureKey;
  label: string;
  description: string;
}

/**
 * Catálogo controlado de funcionalidades basado exclusivamente en módulos
 * implementados en el repositorio real de Food360.
 */
export const PLAN_FEATURE_CATALOG: readonly PlanFeatureDefinition[] = [
  {
    key: "public_orders",
    label: "Pedidos públicos en línea",
    description: "Recepción de pedidos desde la carta digital pública (apps/client).",
  },
  {
    key: "qr_table_ordering",
    label: "Pedidos en mesa con QR",
    description: "Escaneo de códigos QR de mesa y gestión de sesiones de mesa.",
  },
  {
    key: "kds",
    label: "Pantalla de cocina (KDS)",
    description: "Vista operativa de cocina para preparar y despachar comandas.",
  },
  {
    key: "sales_module",
    label: "Módulo de Ventas",
    description: "Historial de ventas, métricas comerciales y exportación.",
  },
  {
    key: "models_3d_ar",
    label: "Visor 3D y Realidad Aumentada",
    description: "Visualización de platillos en 3D/AR sobre mesa desde el teléfono.",
  },
  {
    key: "web_push_notifications",
    label: "Notificaciones Web Push",
    description: "Alertas push para personal del restaurante y seguimiento del cliente.",
  },
  {
    key: "reservations",
    label: "Gestión de reservas",
    description: "Registro y seguimiento de reservaciones de mesas.",
  },
  {
    key: "custom_domain",
    label: "Dominio personalizado",
    description: "Uso de dominio propio para la carta digital del restaurante.",
  },
] as const;

export type PlanLimits = Partial<Record<PlanLimitKey, number | null>>;
export type PlanFeatures = Partial<Record<PlanFeatureKey, boolean>>;

const ALLOWED_LIMIT_KEYS_SET = new Set<string>(PLAN_LIMIT_KEYS);
const ALLOWED_FEATURE_KEYS_SET = new Set<string>(PLAN_FEATURE_KEYS);

export const PLAN_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,48}[a-z0-9]$/;

export function isPlanBillingPeriod(value: unknown): value is PlanBillingPeriod {
  return (
    typeof value === "string" &&
    (PLAN_BILLING_PERIODS as readonly string[]).includes(value)
  );
}

export function isSubscriptionStatus(
  value: unknown,
): value is SubscriptionStatus {
  return (
    typeof value === "string" &&
    (SUBSCRIPTION_STATUSES as readonly string[]).includes(value)
  );
}

export function isInitialSubscriptionStatus(
  value: unknown,
): value is InitialSubscriptionStatus {
  return (
    typeof value === "string" &&
    (INITIAL_SUBSCRIPTION_STATUSES as readonly string[]).includes(value)
  );
}

export function validatePlanLimits(
  raw: unknown,
): { valid: true; value: PlanLimits } | { valid: false; error: string } {
  if (raw === undefined) {
    return { valid: true, value: {} };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      valid: false,
      error: "Los límites del plan deben enviarse como un objeto válido.",
    };
  }

  const normalized: PlanLimits = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_LIMIT_KEYS_SET.has(key)) {
      return {
        valid: false,
        error: `La clave de límite '${key}' no pertenece al catálogo permitido.`,
      };
    }

    if (entry === null) {
      normalized[key as PlanLimitKey] = null;
      continue;
    }

    if (
      typeof entry !== "number" ||
      !Number.isFinite(entry) ||
      !Number.isInteger(entry) ||
      entry < 0 ||
      entry > 1_000_000_000
    ) {
      return {
        valid: false,
        error: `El valor del límite '${key}' debe ser un entero mayor o igual a 0, o null para ilimitado.`,
      };
    }

    normalized[key as PlanLimitKey] = entry;
  }

  return { valid: true, value: normalized };
}

export function validatePlanFeatures(
  raw: unknown,
): { valid: true; value: PlanFeatures } | { valid: false; error: string } {
  if (raw === undefined) {
    return { valid: true, value: {} };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      valid: false,
      error: "Las funcionalidades del plan deben enviarse como un objeto válido.",
    };
  }

  const normalized: PlanFeatures = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_FEATURE_KEYS_SET.has(key)) {
      return {
        valid: false,
        error: `La funcionalidad '${key}' no pertenece al catálogo permitido.`,
      };
    }

    if (typeof entry !== "boolean") {
      return {
        valid: false,
        error: `El valor de la funcionalidad '${key}' debe ser booleano (true/false).`,
      };
    }

    normalized[key as PlanFeatureKey] = entry;
  }

  return { valid: true, value: normalized };
}

export interface PlatformPlanItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  priceAmount: number;
  currency: string;
  billingPeriod: PlanBillingPeriod;
  limits: PlanLimits;
  features: PlanFeatures;
  isActive: boolean;
  sortOrder: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  currentSubscriptionsCount?: number;
}

export interface CreatePlatformPlanInput {
  code: string;
  name: string;
  description?: string | null;
  priceAmount: number;
  currency: string;
  billingPeriod: PlanBillingPeriod;
  limits?: PlanLimits;
  features?: PlanFeatures;
  isActive?: boolean;
  sortOrder?: number;
}

export interface UpdatePlatformPlanInput {
  name?: string;
  description?: string | null;
  priceAmount?: number;
  currency?: string;
  billingPeriod?: PlanBillingPeriod;
  limits?: PlanLimits;
  features?: PlanFeatures;
  isActive?: boolean;
  sortOrder?: number;
  reason?: string | null;
}

export interface SubscriptionPlanSnapshot {
  code: string;
  name: string;
  priceAmount: number;
  currency: string;
  billingPeriod: PlanBillingPeriod;
  limits: PlanLimits;
  features: PlanFeatures;
}

export interface RestaurantSubscriptionSummary {
  id: string;
  planId: string;
  status: SubscriptionStatus;
  effectiveStatus: SubscriptionStatus;
  isExpiredByDate: boolean;
  startsAt: string;
  endsAt: string;
  planSnapshot: SubscriptionPlanSnapshot;
}

export interface RestaurantSubscriptionItem extends RestaurantSubscriptionSummary {
  restaurantId: string;
  restaurantName?: string | null;
  restaurantSlug?: string | null;
  isCurrent: boolean;
  notes: string | null;
  assignedBy: string;
  supersededAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RestaurantSubscriptionDetail {
  restaurantId: string;
  current: RestaurantSubscriptionItem | null;
  history: RestaurantSubscriptionItem[];
}

export interface AssignRestaurantSubscriptionInput {
  planId: string;
  startsAt: string;
  endsAt: string;
  status: InitialSubscriptionStatus;
  notes?: string | null;
  reason?: string | null;
}

export interface UpdateRestaurantSubscriptionInput {
  status?: SubscriptionStatus;
  startsAt?: string;
  endsAt?: string;
  notes?: string | null;
  cancellationReason?: string | null;
  reason?: string | null;
}

export interface RenewRestaurantSubscriptionInput {
  endsAt: string;
  reactivateToActive?: boolean;
  notes?: string | null;
  reason?: string | null;
}

export interface SuperadminSubscriptionsOverview {
  active: number;
  trial: number;
  pastDue: number;
  expired: number;
  cancelled: number;
  withoutSubscription: number;
  expiringSoon: number;
}
