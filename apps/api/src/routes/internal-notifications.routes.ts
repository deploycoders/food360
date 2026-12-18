import { Router, type Request, type Response } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { processPendingNotificationEvents } from "../lib/notifications.service.js";
import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";

export const internalNotificationsRouter: Router = Router();

export const internalCronRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: "Demasiadas solicitudes internas.",
  keyGenerator: (req) => `internal-notifications:${resolveClientIp(req)}`,
});

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function isAuthorizedCronRequest(req: Request): boolean {
  const configuredSecret = process.env.NOTIFICATIONS_CRON_SECRET?.trim();
  if (!configuredSecret) return false;

  // Nunca aceptar secretos en parámetros de URL (req.query).
  const headerSecret = req.get("x-internal-cron-secret")?.trim();
  const bearerHeader = req.get("authorization");
  const bearerSecret = bearerHeader?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

  const provided = headerSecret || bearerSecret || "";
  if (!provided) return false;

  // Comparar digests SHA-256 de longitud fija (32 bytes) para evitar filtrar la longitud del secreto.
  return timingSafeEqual(sha256Digest(configuredSecret), sha256Digest(provided));
}

internalNotificationsRouter.post(
  "/process",
  internalCronRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    if (!process.env.NOTIFICATIONS_CRON_SECRET?.trim()) {
      return res.status(503).json({
        success: false,
        error: "El procesador interno de notificaciones no está configurado.",
      });
    }

    if (!isAuthorizedCronRequest(req)) {
      return res.status(401).json({
        success: false,
        error: "No autorizado",
      });
    }

    const limitParam = Number(req.body?.limit ?? req.query.limit ?? 25);
    const limit = Number.isFinite(limitParam)
      ? Math.max(1, Math.min(Math.trunc(limitParam), 100))
      : 25;

    try {
      const summary = await processPendingNotificationEvents({ limit });
      return res.json({ success: true, data: summary });
    } catch (error) {
      console.error("Error procesando outbox de notificaciones:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudieron procesar los eventos pendientes",
      });
    }
  },
);
