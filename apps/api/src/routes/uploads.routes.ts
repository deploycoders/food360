import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { hasPermission } from "@food360/types";

import { uploadImageToCloudinary } from "../lib/cloudinary.js";
import { receiveImage } from "../lib/image-upload.js";
import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";

export const uploadsRouter: Router = Router();

export const uploadsRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: "Demasiadas subidas de imágenes. Inténtalo de nuevo en un minuto.",
  keyGenerator: (req) =>
    `uploads:${req.restaurantId ?? "none"}:${req.user?.id ?? resolveClientIp(req)}`,
});

function requireUploadPermission(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (
    !hasPermission(req.userRole, "menu.create") &&
    !hasPermission(req.userRole, "menu.update")
  ) {
    return res.status(403).json({
      success: false,
      error: "No tienes permisos para subir imágenes del menú.",
    });
  }
  return next();
}

// POST /api/v1/uploads/image
// Verificar permisos y rate limit ANTES de recibir el archivo en RAM (receiveImage).
uploadsRouter.post(
  "/image",
  requireUploadPermission,
  uploadsRateLimiter,
  receiveImage,
  async (req: Request, res: Response) => {
    if (!req.restaurantId || !req.file) {
      return res.status(400).json({
        success: false,
        error: "No se pudo identificar el restaurante o la imagen.",
      });
    }

    try {
      const result = await uploadImageToCloudinary(req.file.buffer, {
        folder: `food360/restaurants/${req.restaurantId}`,
        publicId: `image-${randomUUID()}`,
      });

      return res.status(201).json({
        success: true,
        data: { secure_url: result.secureUrl },
      });
    } catch (error) {
      console.error("POST /uploads/image failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo subir la imagen. Inténtalo de nuevo.",
      });
    }
  },
);
