import cors from "cors";
import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import pinoHttp from "pino-http";
import { env, isProd } from "./env.js";
import { dbReady } from "./db.js";
import { logger } from "./lib/logger.js";
import {
  errorHandler,
  notFoundHandler
} from "./middleware/error.js";
import { stripeWebhookHandler } from "./routes/billing.routes.js";
import { apiRouter } from "./routes/index.js";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(helmet());
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true
    })
  );
  app.use(
    pinoHttp({
      logger,
      autoLogging: {
        ignore: (req) => req.url === "/health"
      }
    })
  );

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: 300,
      standardHeaders: "draft-7",
      legacyHeaders: false
    })
  );

  // Stripe needs the raw body, so mount this before express.json().
  app.post(
    "/api/v1/billing/webhook",
    express.raw({ type: "application/json" }),
    stripeWebhookHandler
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/", (_req, res) => {
    res.json({
      name: "StackPulse API",
      version: "0.1.0",
      docs: "/api/v1/health"
    });
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: dbReady() ? "ok" : "degraded",
      db: dbReady() ? "connected" : "disconnected",
      uptime: Math.round(process.uptime()),
      env: env.NODE_ENV,
      timestamp: new Date().toISOString()
    });
  });

  app.get("/api/v1/health", (_req, res) => {
    res.json({
      data: {
        status: dbReady() ? "ok" : "degraded",
        db: dbReady() ? "connected" : "disconnected",
        stripe: Boolean(env.STRIPE_SECRET_KEY),
        email: Boolean(env.RESEND_API_KEY),
        worker: env.ENABLE_WORKER
      }
    });
  });

  app.use("/api/v1", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  if (isProd) {
    app.set("json spaces", 0);
  }

  return app;
}
