import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { apiKeyRouter } from "./api-key.routes.js";
import { authRouter } from "./auth.routes.js";
import { billingRouter } from "./billing.routes.js";
import { teamRouter } from "./team.routes.js";
import { settingsRouter } from "./settings.routes.js";
import { incidentRouter } from "./incident.routes.js";
import { monitorRouter } from "./monitor.routes.js";
import { notificationRouter } from "./notification.routes.js";
import { projectRouter } from "./project.routes.js";
import { statsRouter } from "./stats.routes.js";
import { statusRouter } from "./status.routes.js";

export const apiRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: {
      code: "RATE_LIMITED",
      message: "Too many authentication attempts. Try again later."
    }
  }
});

apiRouter.use("/auth", authLimiter, authRouter);
apiRouter.use("/projects", projectRouter);
apiRouter.use("/monitors", monitorRouter);
apiRouter.use("/incidents", incidentRouter);
apiRouter.use("/stats", statsRouter);
apiRouter.use("/notifications", notificationRouter);
apiRouter.use("/status-pages", statusRouter);
apiRouter.use("/billing", billingRouter);
apiRouter.use("/team", teamRouter);
apiRouter.use("/api-keys", apiKeyRouter);
apiRouter.use("/settings", settingsRouter);
