import { Router, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { processPendingNotificationEvents } from "../lib/notifications.service.js";

export const internalNotificationsRouter: Router = Router();

function isAuthorizedCronRequest(req: Request): boolean {
  const configuredSecret = process.env.NOTIFICATIONS_CRON_SECRET?.trim();
  if (!configuredSecret) return false;

  const provided =
    req.get("x-internal-cron-secret")?.trim() ??
    req.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ??
    "";

  if (!provided) return false;

  const a = Buffer.from(configuredSecret, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

internalNotificationsRouter.post("/process", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  if (!process.env.NOTIFICATIONS_CRON_SECRET?.trim()) {
    return res.status(503).json({
      success: false,
      error: "NOTIFICATIONS_CRON_SECRET no está configurado en el servidor",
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
});
