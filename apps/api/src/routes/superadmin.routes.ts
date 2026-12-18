import { Router, type Request, type Response } from "express";
import {
  isSubscriptionStatus,
  type OwnerInvitationStatus,
  type RestaurantStatus,
  type SubscriptionStatus,
} from "@food360/types";

import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";
import { listPlatformAuditLogs } from "../lib/platform-audit.service.js";
import {
  getSuperadminOverview,
  getSuperadminRestaurantDetail,
  isValidRestaurantStatus,
  listSuperadminRestaurants,
  SuperadminServiceError,
  updateSuperadminRestaurantStatus,
} from "../lib/superadmin.service.js";
import {
  createOwnerInvitationForRestaurant,
  getOwnerInvitationById,
  listOwnerInvitationsForRestaurant,
  listPlatformOwnerInvitations,
  renewOwnerInvitationLink,
  revokeOwnerInvitation,
  VALID_INVITATION_STATUSES,
} from "../lib/superadmin-owner-invitations.service.js";
import {
  createPlatformPlan,
  getPlatformPlanById,
  listPlatformPlans,
  updatePlatformPlan,
} from "../lib/superadmin-plans.service.js";
import {
  assignRestaurantSubscription,
  getRestaurantSubscriptionDetail,
  listSuperadminSubscriptions,
  renewRestaurantSubscription,
  updateRestaurantSubscription,
} from "../lib/superadmin-subscriptions.service.js";
import {
  SUPERADMIN_CAPABILITIES,
  verifySuperadmin,
} from "../middlewares/superadmin.middleware.js";

export const superadminRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const superadminRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  message:
    "Demasiadas solicitudes de plataforma. Espera unos segundos e inténtalo de nuevo.",
  keyGenerator: (req) =>
    `superadmin:${req.platformAdmin?.userId ?? resolveClientIp(req)}`,
});

superadminRouter.use(verifySuperadmin);
superadminRouter.use(superadminRateLimiter);

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

function parsePositiveInt(
  value: unknown,
  fallback: number,
  max: number,
): number {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    return fallback;
  }
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/me
// Identidad y capacidades del Superadmin autenticado
// ─────────────────────────────────────────────
superadminRouter.get("/me", (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const admin = req.platformAdmin;
  const user = req.user;
  if (!admin || !user) {
    return res.status(403).json({
      success: false,
      error: "Acceso restringido a administradores de plataforma",
    });
  }

  const metadataName =
    typeof user.user_metadata?.full_name === "string" &&
    user.user_metadata.full_name.trim()
      ? user.user_metadata.full_name.trim()
      : null;

  return res.json({
    success: true,
    data: {
      userId: admin.userId,
      email: user.email ?? "",
      fullName: metadataName ?? user.email?.split("@")[0] ?? "Superadmin",
      role: admin.role,
      isActive: admin.isActive,
      permissions: SUPERADMIN_CAPABILITIES,
    },
  });
});

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/overview
// Indicadores reales de plataforma y actividad reciente
// ─────────────────────────────────────────────
superadminRouter.get("/overview", async (_req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  try {
    const overview = await getSuperadminOverview();
    return res.json({
      success: true,
      data: overview,
    });
  } catch (error) {
    console.error("GET /superadmin/overview failed:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo cargar el resumen de plataforma.",
    });
  }
});

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/restaurants
// Listado paginado con búsqueda y filtro de estado
// ─────────────────────────────────────────────
superadminRouter.get("/restaurants", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const rawStatus =
    typeof req.query.status === "string" ? req.query.status.trim() : "";
  let statusFilter: RestaurantStatus | undefined;

  if (rawStatus && rawStatus !== "all") {
    if (!isValidRestaurantStatus(rawStatus)) {
      return res.status(400).json({
        success: false,
        error: "El filtro de estado no es válido.",
      });
    }
    statusFilter = rawStatus;
  }

  const search =
    typeof req.query.search === "string" ? req.query.search.trim().slice(0, 120) : "";
  const page = parsePositiveInt(req.query.page, 1, 10_000);
  const limit = parsePositiveInt(req.query.limit, 20, 100);

  try {
    const result = await listSuperadminRestaurants({
      search: search || undefined,
      status: statusFilter,
      page,
      limit,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error("GET /superadmin/restaurants failed:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo cargar el listado de restaurantes.",
    });
  }
});

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/restaurants/:id
// Detalle completo de un restaurante
// ─────────────────────────────────────────────
superadminRouter.get(
  "/restaurants/:id",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    try {
      const detail = await getSuperadminRestaurantDetail(id.trim());
      if (!detail) {
        return res.status(404).json({
          success: false,
          error: "Restaurante no encontrado.",
        });
      }

      return res.json({
        success: true,
        data: detail,
      });
    } catch (error) {
      console.error("GET /superadmin/restaurants/:id failed:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo cargar el detalle del restaurante.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// PATCH /api/v1/superadmin/restaurants/:id/status
// Cambiar estado del restaurante con auditoría obligatoria
// ─────────────────────────────────────────────
superadminRouter.patch(
  "/restaurants/:id/status",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as { status?: unknown; reason?: unknown })
        : {};

    if (!isValidRestaurantStatus(body.status)) {
      return res.status(400).json({
        success: false,
        error: "El estado debe ser active, inactive o suspended.",
      });
    }

    if (
      body.reason !== undefined &&
      body.reason !== null &&
      typeof body.reason !== "string"
    ) {
      return res.status(400).json({
        success: false,
        error: "El motivo debe ser una cadena de texto válida.",
      });
    }

    try {
      const updated = await updateSuperadminRestaurantStatus({
        restaurantId: id.trim(),
        nextStatus: body.status,
        reason: typeof body.reason === "string" ? body.reason : null,
        actorUserId: req.platformAdmin!.userId,
        ipAddress: resolveClientIp(req),
      });

      return res.json({
        success: true,
        data: updated,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error("PATCH /superadmin/restaurants/:id/status failed:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo actualizar el estado del restaurante.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/restaurants/:id/audit-logs
// Historial de auditoría de un restaurante
// ─────────────────────────────────────────────
superadminRouter.get(
  "/restaurants/:id/audit-logs",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    const page = parsePositiveInt(req.query.page, 1, 10_000);
    const limit = parsePositiveInt(req.query.limit, 20, 100);

    try {
      const existing = await getSuperadminRestaurantDetail(id.trim());
      if (!existing) {
        return res.status(404).json({
          success: false,
          error: "Restaurante no encontrado.",
        });
      }

      const logs = await listPlatformAuditLogs({
        restaurantId: id.trim(),
        page,
        limit,
      });

      return res.json({
        success: true,
        data: logs,
      });
    } catch (error) {
      console.error(
        "GET /superadmin/restaurants/:id/audit-logs failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo cargar el historial de auditoría.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/owner-invitations
// Consultar invitaciones de propietario (por defecto pendientes)
// ─────────────────────────────────────────────
superadminRouter.get(
  "/owner-invitations",
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    const rawStatus =
      typeof req.query.status === "string"
        ? req.query.status.trim()
        : "pending";
    let statusFilter: OwnerInvitationStatus | undefined;

    if (rawStatus && rawStatus !== "all") {
      if (
        !(VALID_INVITATION_STATUSES as readonly string[]).includes(rawStatus)
      ) {
        return res.status(400).json({
          success: false,
          error: "El filtro de estado de invitación no es válido.",
        });
      }
      statusFilter = rawStatus as OwnerInvitationStatus;
    }

    const restaurantId =
      typeof req.query.restaurantId === "string" &&
      req.query.restaurantId.trim()
        ? req.query.restaurantId.trim()
        : undefined;

    if (restaurantId && !isValidUuid(restaurantId)) {
      return res.status(400).json({
        success: false,
        error: "El filtro de restaurante no es válido.",
      });
    }

    const page = parsePositiveInt(req.query.page, 1, 10_000);
    const limit = parsePositiveInt(req.query.limit, 20, 100);

    try {
      const result = await listPlatformOwnerInvitations({
        status: statusFilter,
        restaurantId,
        page,
        limit,
      });

      return res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      console.error("GET /superadmin/owner-invitations failed:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudieron cargar las invitaciones de propietarios.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/owner-invitations/:invitationId
// Consultar el estado de una invitación de propietario
// ─────────────────────────────────────────────
superadminRouter.get(
  "/owner-invitations/:invitationId",
  async (req: Request<{ invitationId: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const invitationId = req.params.invitationId;
    if (!isValidUuid(invitationId)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de invitación no válido.",
      });
    }

    try {
      const invitation = await getOwnerInvitationById(invitationId.trim());
      if (!invitation) {
        return res.status(404).json({
          success: false,
          error: "Invitación de propietario no encontrada.",
        });
      }

      return res.json({
        success: true,
        data: invitation,
      });
    } catch (error) {
      console.error(
        "GET /superadmin/owner-invitations/:invitationId failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo consultar el estado de la invitación.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/restaurants/:id/owner-invitations
// Listar invitaciones de propietario de un restaurante
// ─────────────────────────────────────────────
superadminRouter.get(
  "/restaurants/:id/owner-invitations",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    try {
      const items = await listOwnerInvitationsForRestaurant(id.trim());
      return res.json({
        success: true,
        data: items,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "GET /superadmin/restaurants/:id/owner-invitations failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudieron cargar las invitaciones del restaurante.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/superadmin/restaurants/:id/owner-invitations
// Crear invitación de propietario (rol fijo = owner, scope = platform_owner)
// ─────────────────────────────────────────────
superadminRouter.post(
  "/restaurants/:id/owner-invitations",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as { name?: unknown; email?: unknown; phone?: unknown })
        : {};

    try {
      const result = await createOwnerInvitationForRestaurant({
        restaurantId: id.trim(),
        name: body.name,
        email: body.email,
        phone: body.phone,
        actorUserId: req.platformAdmin!.userId,
        ipAddress: resolveClientIp(req),
      });

      return res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "POST /superadmin/restaurants/:id/owner-invitations failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo crear la invitación de propietario.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/superadmin/restaurants/:id/owner-invitations/:invitationId/link
// Rotar token y devolver nuevo enlace compartible
// ─────────────────────────────────────────────
superadminRouter.post(
  "/restaurants/:id/owner-invitations/:invitationId/link",
  async (
    req: Request<{ id: string; invitationId: string }>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const { id, invitationId } = req.params;
    if (!isValidUuid(id) || !isValidUuid(invitationId)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante o invitación no válido.",
      });
    }

    try {
      const result = await renewOwnerInvitationLink({
        restaurantId: id.trim(),
        invitationId: invitationId.trim(),
        actorUserId: req.platformAdmin!.userId,
        ipAddress: resolveClientIp(req),
      });

      return res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "POST /superadmin/restaurants/:id/owner-invitations/:invitationId/link failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo generar un nuevo enlace de invitación.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/superadmin/restaurants/:id/owner-invitations/:invitationId/revoke
// Revocar invitación de propietario
// ─────────────────────────────────────────────
superadminRouter.post(
  "/restaurants/:id/owner-invitations/:invitationId/revoke",
  async (
    req: Request<{ id: string; invitationId: string }>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const { id, invitationId } = req.params;
    if (!isValidUuid(id) || !isValidUuid(invitationId)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante o invitación no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as { reason?: unknown })
        : {};

    try {
      const revoked = await revokeOwnerInvitation({
        restaurantId: id.trim(),
        invitationId: invitationId.trim(),
        actorUserId: req.platformAdmin!.userId,
        reason: typeof body.reason === "string" ? body.reason : null,
        ipAddress: resolveClientIp(req),
      });

      return res.json({
        success: true,
        data: revoked,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "POST /superadmin/restaurants/:id/owner-invitations/:invitationId/revoke failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo revocar la invitación de propietario.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// GET /api/v1/superadmin/audit-logs
// Historial global de auditoría de plataforma
// ─────────────────────────────────────────────
superadminRouter.get("/audit-logs", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const restaurantId =
    typeof req.query.restaurantId === "string" && req.query.restaurantId.trim()
      ? req.query.restaurantId.trim()
      : undefined;

  if (restaurantId && !isValidUuid(restaurantId)) {
    return res.status(400).json({
      success: false,
      error: "El filtro de restaurante no es válido.",
    });
  }

  const action =
    typeof req.query.action === "string" && req.query.action.trim()
      ? req.query.action.trim().slice(0, 120)
      : undefined;

  const page = parsePositiveInt(req.query.page, 1, 10_000);
  const limit = parsePositiveInt(req.query.limit, 20, 100);

  try {
    const logs = await listPlatformAuditLogs({
      restaurantId,
      action,
      page,
      limit,
    });

    return res.json({
      success: true,
      data: logs,
    });
  } catch (error) {
    console.error("GET /superadmin/audit-logs failed:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo cargar el historial global de auditoría.",
    });
  }
});

// ─────────────────────────────────────────────
// CATÁLOGO COMERCIAL DE PLANES
// ─────────────────────────────────────────────

// GET /api/v1/superadmin/plans
superadminRouter.get("/plans", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const rawIncludeInactive =
    typeof req.query.includeInactive === "string"
      ? req.query.includeInactive.trim().toLowerCase()
      : "true";

  if (rawIncludeInactive !== "true" && rawIncludeInactive !== "false") {
    return res.status(400).json({
      success: false,
      error: "El parámetro includeInactive debe ser true o false.",
    });
  }

  try {
    const plans = await listPlatformPlans({
      includeInactive: rawIncludeInactive === "true",
    });

    return res.json({
      success: true,
      data: plans,
    });
  } catch (error) {
    console.error("GET /superadmin/plans failed:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo cargar el catálogo de planes.",
    });
  }
});

// GET /api/v1/superadmin/plans/:planId
superadminRouter.get(
  "/plans/:planId",
  async (req: Request<{ planId: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const planId = req.params.planId;
    if (!isValidUuid(planId)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de plan no válido.",
      });
    }

    try {
      const plan = await getPlatformPlanById(planId.trim());
      if (!plan) {
        return res.status(404).json({
          success: false,
          error: "Plan no encontrado.",
        });
      }

      return res.json({
        success: true,
        data: plan,
      });
    } catch (error) {
      console.error("GET /superadmin/plans/:planId failed:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo consultar el plan solicitado.",
      });
    }
  },
);

// POST /api/v1/superadmin/plans
superadminRouter.post("/plans", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};

  try {
    const plan = await createPlatformPlan({
      actorUserId: req.platformAdmin!.userId,
      code: body.code,
      name: body.name,
      description: body.description,
      priceAmount: body.priceAmount,
      currency: body.currency,
      billingPeriod: body.billingPeriod,
      limits: body.limits,
      features: body.features,
      isActive: body.isActive,
      sortOrder: body.sortOrder,
      ipAddress: resolveClientIp(req),
    });

    return res.status(201).json({
      success: true,
      data: plan,
    });
  } catch (error) {
    if (error instanceof SuperadminServiceError) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        error: error.message,
      });
    }

    console.error("POST /superadmin/plans failed:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo crear el plan.",
    });
  }
});

// PATCH /api/v1/superadmin/plans/:planId
superadminRouter.patch(
  "/plans/:planId",
  async (req: Request<{ planId: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const planId = req.params.planId;
    if (!isValidUuid(planId)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de plan no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    try {
      const updated = await updatePlatformPlan({
        actorUserId: req.platformAdmin!.userId,
        planId: planId.trim(),
        body,
        ipAddress: resolveClientIp(req),
      });

      return res.json({
        success: true,
        data: updated,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error("PATCH /superadmin/plans/:planId failed:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo actualizar el plan.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// SUSCRIPCIONES COMERCIALES POR RESTAURANTE
// ─────────────────────────────────────────────

// GET /api/v1/superadmin/subscriptions
superadminRouter.get("/subscriptions", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const planId =
    typeof req.query.planId === "string" && req.query.planId.trim()
      ? req.query.planId.trim()
      : undefined;
  if (planId && !isValidUuid(planId)) {
    return res.status(400).json({
      success: false,
      error: "El filtro planId no es válido.",
    });
  }

  const rawStatus =
    typeof req.query.status === "string" ? req.query.status.trim() : "";
  let statusFilter: SubscriptionStatus | undefined;
  if (rawStatus && rawStatus !== "all") {
    if (!isSubscriptionStatus(rawStatus)) {
      return res.status(400).json({
        success: false,
        error: "El filtro de estado de suscripción no es válido.",
      });
    }
    statusFilter = rawStatus;
  }

  let expiringInDays: number | undefined;
  if (
    typeof req.query.expiringInDays === "string" &&
    req.query.expiringInDays.trim() !== ""
  ) {
    if (!/^\d+$/.test(req.query.expiringInDays.trim())) {
      return res.status(400).json({
        success: false,
        error: "El parámetro expiringInDays debe ser un entero entre 1 y 365.",
      });
    }
    const parsedDays = Number.parseInt(req.query.expiringInDays.trim(), 10);
    if (parsedDays < 1 || parsedDays > 365) {
      return res.status(400).json({
        success: false,
        error: "El parámetro expiringInDays debe estar entre 1 y 365 días.",
      });
    }
    expiringInDays = parsedDays;
  }

  const page = parsePositiveInt(req.query.page, 1, 10_000);
  const limit = parsePositiveInt(req.query.limit, 20, 100);

  try {
    const result = await listSuperadminSubscriptions({
      planId,
      status: statusFilter,
      expiringInDays,
      page,
      limit,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error("GET /superadmin/subscriptions failed:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudieron cargar las suscripciones.",
    });
  }
});

// GET /api/v1/superadmin/restaurants/:id/subscription
superadminRouter.get(
  "/restaurants/:id/subscription",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    try {
      const detail = await getRestaurantSubscriptionDetail(id.trim());
      return res.json({
        success: true,
        data: detail,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "GET /superadmin/restaurants/:id/subscription failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo consultar la suscripción del restaurante.",
      });
    }
  },
);

// POST /api/v1/superadmin/restaurants/:id/subscription
superadminRouter.post(
  "/restaurants/:id/subscription",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    try {
      const created = await assignRestaurantSubscription({
        actorUserId: req.platformAdmin!.userId,
        restaurantId: id.trim(),
        planId: body.planId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        status: body.status,
        notes: body.notes,
        reason: body.reason,
        ipAddress: resolveClientIp(req),
      });

      return res.status(201).json({
        success: true,
        data: created,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "POST /superadmin/restaurants/:id/subscription failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo asignar el plan al restaurante.",
      });
    }
  },
);

// PATCH /api/v1/superadmin/restaurants/:id/subscription
superadminRouter.patch(
  "/restaurants/:id/subscription",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    try {
      const updated = await updateRestaurantSubscription({
        actorUserId: req.platformAdmin!.userId,
        restaurantId: id.trim(),
        body,
        ipAddress: resolveClientIp(req),
      });

      return res.json({
        success: true,
        data: updated,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "PATCH /superadmin/restaurants/:id/subscription failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo actualizar la suscripción del restaurante.",
      });
    }
  },
);

// POST /api/v1/superadmin/restaurants/:id/subscription/renew
superadminRouter.post(
  "/restaurants/:id/subscription/renew",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");

    const id = req.params.id;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de restaurante no válido.",
      });
    }

    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    try {
      const renewed = await renewRestaurantSubscription({
        actorUserId: req.platformAdmin!.userId,
        restaurantId: id.trim(),
        endsAt: body.endsAt,
        reactivateToActive: body.reactivateToActive,
        hasNotes: Object.prototype.hasOwnProperty.call(body, "notes"),
        notes: body.notes,
        reason: body.reason,
        ipAddress: resolveClientIp(req),
      });

      return res.json({
        success: true,
        data: renewed,
      });
    } catch (error) {
      if (error instanceof SuperadminServiceError) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error(
        "POST /superadmin/restaurants/:id/subscription/renew failed:",
        error,
      );
      return res.status(500).json({
        success: false,
        error: "No se pudo renovar la suscripción del restaurante.",
      });
    }
  },
);
