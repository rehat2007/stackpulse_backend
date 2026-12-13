import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
import { requireAuth } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import { Workspace } from "../models/index.js";

export const settingsRouter = Router();
settingsRouter.use(requireDB, requireAuth);

const notificationSchema = z.object({
  down: z.boolean().optional(),
  recovery: z.boolean().optional(),
  ssl: z.boolean().optional(),
  degraded: z.boolean().optional(),
  weeklyDigest: z.boolean().optional(),
  billing: z.boolean().optional()
});

settingsRouter.get("/", async (req, res) => {
  const workspace = await Workspace.findById(req.auth!.workspaceId).lean();
  if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

  res.json({
    data: {
      notifications: workspace.notificationSettings,
      timezone: workspace.timezone
    }
  });
});

settingsRouter.patch(
  "/notifications",
  async (req, res) => {
    const input = notificationSchema.parse(req.body);
    const workspace = await Workspace.findById(req.auth!.workspaceId);
    if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

    const current = workspace.notificationSettings;
    workspace.notificationSettings = {
      down: input.down ?? current?.down ?? true,
      recovery: input.recovery ?? current?.recovery ?? true,
      ssl: input.ssl ?? current?.ssl ?? true,
      degraded: input.degraded ?? current?.degraded ?? true,
      weeklyDigest: input.weeklyDigest ?? current?.weeklyDigest ?? false,
      billing: input.billing ?? current?.billing ?? true
    };
    await workspace.save();

    res.json({ data: workspace.notificationSettings });
  }
);
