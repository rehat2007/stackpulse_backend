import { Router } from "express";
import { Types } from "mongoose";
import { requireAuth } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import {
  Check,
  Incident,
  Monitor,
  Project,
  Workspace
} from "../models/index.js";

export const statsRouter = Router();
statsRouter.use(requireDB, requireAuth);

const RANGE_SPECS = {
  "24h": { hours: 24, unit: "minute" as const, binSize: 30 },
  "7d": { hours: 168, unit: "hour" as const, binSize: 3 },
  "30d": { hours: 720, unit: "hour" as const, binSize: 12 }
};

statsRouter.get("/series", async (req, res) => {
  const range = ["24h", "7d", "30d"].includes(String(req.query.range))
    ? (String(req.query.range) as keyof typeof RANGE_SPECS)
    : "24h";
  const spec = RANGE_SPECS[range];
  const since = new Date(Date.now() - spec.hours * 3_600_000);

  const points = await Check.aggregate([
    {
      $match: {
        workspaceId: new Types.ObjectId(req.auth!.workspaceId),
        checkedAt: { $gte: since }
      }
    },
    {
      $group: {
        _id: {
          $dateTrunc: {
            date: "$checkedAt",
            unit: spec.unit,
            binSize: spec.binSize
          }
        },
        v: { $avg: "$latencyMs" }
      }
    },
    { $sort: { _id: 1 } },
    { $project: { _id: 0, t: "$_id", v: { $round: ["$v", 0] } } }
  ]);

  res.json({ data: points });
});

statsRouter.get("/", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const [workspace, monitors, projects, openIncidents, checksToday] =
    await Promise.all([
      Workspace.findById(workspaceId).lean(),
      Monitor.find({ workspaceId })
        .select("status uptime30d avgMs p95Ms")
        .lean(),
      Project.countDocuments({ workspaceId }),
      Incident.countDocuments({ workspaceId, status: "ongoing" }),
      Check.countDocuments({ workspaceId, checkedAt: { $gte: today } })
    ]);

  const active = monitors.filter((monitor) => monitor.status !== "paused");
  const uptime =
    active.length > 0
      ? active.reduce((sum, monitor) => sum + (monitor.uptime30d ?? 100), 0) /
        active.length
      : 100;
  const avg =
    active.length > 0
      ? Math.round(
          active.reduce((sum, monitor) => sum + (monitor.avgMs ?? 0), 0) /
            active.length
        )
      : 0;

  res.json({
    data: {
      total: monitors.length,
      up: monitors.filter((monitor) => monitor.status === "up").length,
      degraded: monitors.filter((monitor) => monitor.status === "degraded").length,
      down: monitors.filter((monitor) => monitor.status === "down").length,
      paused: monitors.filter((monitor) => monitor.status === "paused").length,
      uptime: Math.round(uptime * 100) / 100,
      avgResponse: avg,
      p95: Math.max(0, ...monitors.map((monitor) => monitor.p95Ms ?? 0)),
      openIncidents,
      projects,
      checksToday,
      plan: workspace?.plan ?? "free",
      limits: workspace?.limits ?? null
    }
  });
});
