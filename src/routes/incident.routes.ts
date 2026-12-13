import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import {
  Incident,
  Monitor,
  Notification,
  Project,
  Workspace
} from "../models/index.js";

export const incidentRouter = Router();
incidentRouter.use(requireDB, requireAuth);

const createSchema = z.object({
  monitorId: z.string().min(1),
  title: z.string().trim().min(3).max(120),
  severity: z.enum(["critical", "major", "minor"]).default("major"),
  visibility: z.enum(["public", "internal"]).default("public"),
  message: z.string().trim().min(3).max(2000)
});

const updateSchema = z.object({
  text: z.string().trim().min(1).max(2000)
});

incidentRouter.get("/", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const { status, window, q } = req.query as Record<string, string | undefined>;

  const filter: Record<string, unknown> = { workspaceId };
  if (status === "ongoing" || status === "resolved") filter.status = status;
  if (window && window !== "all") {
    filter.startedAt = {
      $gte: new Date(Date.now() - Number(window) * 86_400_000)
    };
  }
  if (q) {
    filter.$or = [
      { title: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
      { cause: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }
    ];
  }

  const incidents = await Incident.find(filter)
    .sort({ startedAt: -1 })
    .limit(100)
    .populate("projectId", "name color")
    .populate("monitorId", "name url")
    .lean();

  res.json({ data: incidents });
});

incidentRouter.post(
  "/",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const input = createSchema.parse(req.body);
    const workspaceId = req.auth!.workspaceId;

    const monitor = await Monitor.findOne({
      _id: input.monitorId,
      workspaceId
    }).lean();
    if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");

    const now = new Date();
    const incident = await Incident.create({
      workspaceId,
      projectId: monitor.projectId,
      monitorId: monitor._id,
      title: input.title,
      severity: input.severity,
      status: "ongoing",
      visibility: input.visibility,
      startedAt: now,
      cause: input.message,
      affectedRegions: monitor.regions,
      updates: [
        {
          at: now,
          text: input.message,
          authorName: "You",
          type: "manual"
        }
      ],
      createdBy: req.auth!.userId
    });

    await Monitor.updateOne(
      { _id: monitor._id, workspaceId },
      { $set: { status: "down" } }
    );

    await Notification.create({
      workspaceId,
      type: "down",
      title: input.title,
      body: input.message,
      href: "/app/incidents"
    });

    res.status(201).json({ data: incident });
  }
);

incidentRouter.get("/:id", async (req, res) => {
  const incident = await Incident.findOne({
    _id: req.params.id,
    workspaceId: req.auth!.workspaceId
  })
    .populate("projectId", "name color")
    .populate("monitorId", "name url")
    .lean();
  if (!incident) throw new ApiError(404, "INCIDENT_NOT_FOUND", "Incident not found");
  res.json({ data: incident });
});

incidentRouter.post(
  "/:id/updates",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const input = updateSchema.parse(req.body);
    const incident = await Incident.findOneAndUpdate(
      { _id: req.params.id, workspaceId: req.auth!.workspaceId },
      {
        $push: {
          updates: {
            at: new Date(),
            text: input.text,
            authorId: req.auth!.userId,
            authorName: "You",
            type: "manual"
          }
        }
      },
      { new: true }
    );
    if (!incident) throw new ApiError(404, "INCIDENT_NOT_FOUND", "Incident not found");
    res.json({ data: incident });
  }
);

incidentRouter.post(
  "/:id/resolve",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const workspaceId = req.auth!.workspaceId;
    const incident = await Incident.findOne({
      _id: req.params.id,
      workspaceId
    });
    if (!incident) throw new ApiError(404, "INCIDENT_NOT_FOUND", "Incident not found");
    if (incident.status === "resolved") {
      throw new ApiError(409, "ALREADY_RESOLVED", "Incident is already resolved");
    }

    const resolvedAt = new Date();
    incident.status = "resolved";
    incident.resolvedAt = resolvedAt;
    incident.durationMin = Math.max(
      1,
      Math.round(
        (resolvedAt.getTime() - new Date(incident.startedAt).getTime()) / 60_000
      )
    );
    incident.updates.push({
      at: resolvedAt,
      text: "Marked as resolved from the dashboard. All checks passing.",
      authorName: "You",
      type: "manual"
    });
    await incident.save();

    await Monitor.updateOne(
      { _id: incident.monitorId, workspaceId },
      { $set: { status: "up", nextCheckAt: new Date() } }
    );

    await Notification.create({
      workspaceId,
      type: "recovered",
      title: "Incident resolved",
      body: incident.title,
      href: "/app/incidents"
    });

    res.json({ data: incident });
  }
);

export async function incidentSummary(workspaceId: string) {
  const [open, projects] = await Promise.all([
    Incident.countDocuments({ workspaceId, status: "ongoing" }),
    Project.countDocuments({ workspaceId })
  ]);
  const workspace = await Workspace.findById(workspaceId).lean();
  return { open, projects, plan: workspace?.plan ?? "free" };
}
