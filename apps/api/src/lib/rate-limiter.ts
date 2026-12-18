import type { Request, Response, NextFunction } from "express";

export interface RateLimiterOptions {
  windowMs?: number;
  max?: number;
  message?: string;
  skip?: (req: Request) => boolean;
  /**
   * Generador opcional de clave (por IP, usuario, restaurante o recurso).
   * Por defecto utiliza la IP resuelta de forma segura por Express (`req.ip`
   * cuando `trust proxy` está configurado, o `req.socket.remoteAddress`).
   * Nunca confía directamente en cabeceras `x-forwarded-for` sin `trust proxy`.
   */
  keyGenerator?: (req: Request) => string;
  /** Límite máximo de claves simultáneas en memoria para evitar agotamiento de RAM. */
  maxEntries?: number;
}

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

/**
 * Resuelve la IP del cliente sin confiar ciegamente en `x-forwarded-for`.
 * Solo cuando Express tiene `trust proxy` habilitado (`app.set("trust proxy", ...)`)
 * `req.ip` utiliza el proxy confiable; en caso contrario usa `req.socket.remoteAddress`.
 */
export function resolveClientIp(req: Request): string {
  const trustProxy = req.app?.get?.("trust proxy");
  if (trustProxy && typeof req.ip === "string" && req.ip.trim()) {
    return req.ip.trim();
  }
  const remote = req.socket?.remoteAddress;
  if (typeof remote === "string" && remote.trim()) {
    return remote.trim();
  }
  if (typeof req.ip === "string" && req.ip.trim()) {
    return req.ip.trim();
  }
  return "127.0.0.1";
}

/**
 * Rate limiter en memoria por instancia Node.
 * LIMITACIÓN CONOCIDA: en despliegues serverless multi-instancia (p. ej. Vercel),
 * el contador no es compartido entre instancias. Para protección distribuida
 * estricta se recomienda incorporar un almacén externo (Redis/Upstash o Postgres).
 */
export function createRateLimiter(options: RateLimiterOptions = {}) {
  const windowMs = options.windowMs ?? 60_000;
  const max = options.max ?? 30;
  const maxEntries = options.maxEntries ?? 10_000;
  const message =
    options.message ?? "Demasiadas solicitudes. Por favor intente más tarde.";

  const hits = new Map<string, RateLimitRecord>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    hits.forEach((record, key) => {
      if (record.resetTime <= now) {
        hits.delete(key);
      }
    });
  }, Math.min(windowMs, 60_000));

  if (typeof cleanupTimer.unref === "function") {
    cleanupTimer.unref();
  }

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    if (options.skip?.(req)) {
      return next();
    }

    const key = options.keyGenerator
      ? options.keyGenerator(req)
      : resolveClientIp(req);

    const now = Date.now();
    let record = hits.get(key);

    if (!record || record.resetTime <= now) {
      // Evitar crecimiento ilimitado en memoria ante inundaciones de IPs.
      if (!record && hits.size >= maxEntries) {
        hits.forEach((existing, existingKey) => {
          if (existing.resetTime <= now) {
            hits.delete(existingKey);
          }
        });
        if (hits.size >= maxEntries) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) {
            hits.delete(oldestKey);
          }
        }
      }

      record = { count: 1, resetTime: now + windowMs };
      hits.set(key, record);
    } else {
      record.count += 1;
    }

    const remaining = Math.max(0, max - record.count);
    const resetSeconds = Math.ceil((record.resetTime - now) / 1000);

    res.setHeader("X-RateLimit-Limit", max);
    res.setHeader("X-RateLimit-Remaining", remaining);
    res.setHeader("X-RateLimit-Reset", resetSeconds);

    if (record.count > max) {
      res.setHeader("Retry-After", resetSeconds);
      return res.status(429).json({
        success: false,
        error: message,
      });
    }

    return next();
  };

  middleware.reset = () => {
    hits.clear();
  };

  middleware.close = () => {
    clearInterval(cleanupTimer);
    hits.clear();
  };

  return middleware;
}
