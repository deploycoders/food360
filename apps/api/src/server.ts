import bodyParser from "body-parser";
import express, { type Express } from "express";
import morgan from "morgan";
import cors from "cors";
import swaggerUi from "swagger-ui-express";

import { dashboardRouter } from "./routes/dashboard.routes.js";
import { tablesRouter } from "./routes/tables.routes.js";
import { ordersRouter } from "./routes/orders.routes.js";
import { salesRouter } from "./routes/sales.routes.js";
import { reservationsRouter } from "./routes/reservations.routes.js";
import { configurationRouter } from "./routes/configuration.routes.js";
import { productsRouter } from "./routes/products.routes.js";
import { profileRouter } from "./routes/profile.routes.js";
import { categoriesRouter } from "./routes/categories.routes.js";
import { teamRouter } from "./routes/team.routes.js";
import { teamInvitationAcceptRouter } from "./routes/team-invitations-public.routes.js";
import { onboardingRouter } from "./routes/onboarding.routes.js";
import { uploadsRouter } from "./routes/uploads.routes.js";
import { publicRestaurantsRouter } from "./routes/public-restaurants.routes.js";
import { publicTablesRouter } from "./routes/public-tables.routes.js";
import { publicOrdersRouter } from "./routes/public-orders.routes.js";
import { notificationsRouter } from "./routes/notifications.routes.js";
import { internalNotificationsRouter } from "./routes/internal-notifications.routes.js";
import { superadminRouter } from "./routes/superadmin.routes.js";

import { swaggerSpec } from "./swagger.js";
import {
  blockSuspendedMutations,
  verifyAuth,
} from "../auth.middleware.js";

const { json, urlencoded } = bodyParser;

export const createServer = (): Express => {
  const app = express();

  // Configurar trust proxy de forma explícita y segura:
  // En Vercel (1 hop de proxy) o mediante FOOD360_TRUST_PROXY se habilita;
  // en local/pruebas permanece false para que cabeceras x-forwarded-for falsificadas no afecten req.ip.
  const rawTrustProxy = process.env.FOOD360_TRUST_PROXY?.trim();
  if (rawTrustProxy) {
    if (rawTrustProxy === "true") app.set("trust proxy", true);
    else if (rawTrustProxy === "false") app.set("trust proxy", false);
    else if (/^\d+$/.test(rawTrustProxy)) {
      app.set("trust proxy", Number.parseInt(rawTrustProxy, 10));
    } else {
      app.set("trust proxy", rawTrustProxy);
    }
  } else if (process.env.VERCEL === "1") {
    app.set("trust proxy", 1);
  } else {
    app.set("trust proxy", false);
  }

  app
    .disable("x-powered-by")
    .use(morgan("dev"))
    .use(urlencoded({ extended: true, limit: "256kb" }))
    .use(json({ limit: "256kb" }))
    .use(cors())
    .get("/status", (_, res) => res.json({ ok: true }))
    .use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec))
    .use("/api/v1/orders", verifyAuth, blockSuspendedMutations, ordersRouter)
    .use("/api/v1/sales", verifyAuth, salesRouter)
    .use("/api/v1/tables", verifyAuth, blockSuspendedMutations, tablesRouter)
    .use(
      "/api/v1/reservations",
      verifyAuth,
      blockSuspendedMutations,
      reservationsRouter,
    )
    .use(
      "/api/v1/configuration",
      verifyAuth,
      blockSuspendedMutations,
      configurationRouter,
    )
    .use("/api/v1/products", verifyAuth, blockSuspendedMutations, productsRouter)
    .use(
      "/api/v1/categories",
      verifyAuth,
      blockSuspendedMutations,
      categoriesRouter,
    )
    .use("/api/v1/dashboard", verifyAuth, dashboardRouter)
    .use("/api/v1/profile", profileRouter)
    .use("/api/v1/uploads", verifyAuth, blockSuspendedMutations, uploadsRouter)
    .use("/api/v1/onboarding", onboardingRouter)
    .use("/api/v1/public/restaurants", publicRestaurantsRouter)
    .use("/api/v1/public/tables", publicTablesRouter)
    .use("/api/v1/public/orders", publicOrdersRouter)
    .use(
      "/api/v1/notifications",
      verifyAuth,
      blockSuspendedMutations,
      notificationsRouter,
    )
    .use("/api/v1/internal/notifications", internalNotificationsRouter)
    .use("/api/v1/superadmin", superadminRouter)
    .use("/api/v1/team/invitations/accept", teamInvitationAcceptRouter)
    .use("/api/v1/team", verifyAuth, blockSuspendedMutations, teamRouter);

  return app;
};

// Instancia que Vercel utilizará como entrada de Express.
const app = createServer();

export default app;
