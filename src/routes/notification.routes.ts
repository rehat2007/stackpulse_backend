import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import { Notification } from "../models/index.js";

export const notificationRouter = Router();
notificationRouter.use(requireDB, requireAuth);

notificationRouter.get("/", async (req, res) => {
  const notifications = await Notification.find({
    workspaceId: req.auth!.workspaceId
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  res.json({
    data: notifications.map((notification) => ({
      ...notification,
      unread: !notification.readAt
    }))
  });
});

notificationRouter.post("/read-all", async (req, res) => {
  await Notification.updateMany(
    { workspaceId: req.auth!.workspaceId, readAt: null },
    { $set: { readAt: new Date() } }
  );
  res.json({ data: { ok: true } });
});
