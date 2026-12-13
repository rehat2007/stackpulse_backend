import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
import { PLANS, limitsFor } from "../lib/plans.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import {
  Check,
  DailyStat,
  Incident,
  Monitor,
  Project,
  Workspace
} from "../models/index.js";
import { runProbe } from "../services/monitor.service.js";

export const monitorRouter = Router();
monitorRouter.use(requireDB, requireAuth);

const intervalSchema = z.union([
  z.literal(15),
  z.literal(30),
  z.literal(60),
  z.literal(300),
  z.literal(600)
]);

const monitorSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  url: z
    .string()
    .url()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      "Only HTTP(S) URLs are supported"
    ),
  method: z.enum(["GET", "HEAD", "POST"]).default("GET"),
  intervalSec: intervalSchema.default(60),
  expectedStatus: z.array(z.number().int().min(100).max(599)).min(1).default([200]),
  timeoutMs: z.number().int().min(1000).max(30_000).default(10_000)
});

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function assertProject(workspaceId: string, projectId: string) {
  const project = await Project.findOne({ _id: projectId, workspaceId }).lean();
  if (!project) {
    throw new ApiError(404, "PROJECT_NOT_FOUND", "Project not found in this workspace");
  }
  return project;
}

monitorRouter.get("/", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const { projectId, status, q } = req.query as Record<string, string | undefined>;

  const filter: Record<string, unknown> = { workspaceId };
  if (projectId) filter.projectId = projectId;
  if (status) filter.status = status;
  if (q) {
    filter.$or = [
      { name: { $regex: escapeRegex(q), $options: "i" } },
      { url: { $regex: escapeRegex(q), $options: "i" } }
    ];
  }

  const monitors = await Monitor.find(filter)
    .sort({ status: 1, name: 1 })
    .lean();

  const monitorIds = monitors.map((monitor) => monitor._id);
  const since = new Date(Date.now() - 45 * 86_400_000);

  const [dailyStats, recentChecks] = await Promise.all([
    DailyStat.find({
      workspaceId,
      monitorId: { $in: monitorIds },
      day: { $gte: since }
    })
      .sort({ day: 1 })
      .lean(),
    Check.find({
      workspaceId,
      monitorId: { $in: monitorIds }
    })
      .sort({ checkedAt: -1 })
      .limit(Math.max(1, monitorIds.length) * 12)
      .lean()
  ]);

  const daysByMonitor = new Map<string, Array<{ at: string; uptime: number; status: string }>>();
  for (const row of dailyStats) {
    const key = String(row.monitorId);
    const list = daysByMonitor.get(key) ?? [];
    list.push({
      at: new Date(row.day).toISOString(),
      uptime: row.uptimePct ?? 100,
      status: row.status ?? "up"
    });
    daysByMonitor.set(key, list);
  }

  const sparkByMonitor = new Map<string, number[]>();
  for (const check of recentChecks) {
    const key = String(check.monitorId);
    const list = sparkByMonitor.get(key) ?? [];
    if (list.length < 12) list.push(check.latencyMs ?? 0);
    sparkByMonitor.set(key, list);
  }

  res.json({
    data: monitors.map((monitor) => ({
      ...monitor,
      id: String(monitor._id),
      days: (daysByMonitor.get(String(monitor._id)) ?? []).slice(-45),
      spark: (sparkByMonitor.get(String(monitor._id)) ?? []).reverse()
    }))
  });
});

monitorRouter.post(
  "/",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const input = monitorSchema.parse(req.body);
    const workspaceId = req.auth!.workspaceId;

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

    const limit = limitsFor(workspace.plan).monitors;
    const count = await Monitor.countDocuments({ workspaceId });
    if (count >= limit) {
      throw new ApiError(
        402,
        "PLAN_LIMIT",
        `Your ${workspace.plan} plan allows ${limit} monitors. Upgrade to add more.`
      );
    }

    if (input.intervalSec < PLANS[workspace.plan].minIntervalSec) {
      throw new ApiError(
        402,
        "PLAN_LIMIT",
        `${input.intervalSec}s checks are not available on the ${workspace.plan} plan.`
      );
    }

    await assertProject(workspaceId, input.projectId);

    const monitor = await Monitor.create({
      ...input,
      workspaceId,
      createdBy: req.auth!.userId,
      nextCheckAt: new Date()
    });

    res.status(201).json({ data: monitor });
  }
);

monitorRouter.get("/:id", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const monitor = await Monitor.findOne({
    _id: req.params.id,
    workspaceId
  }).lean();
  if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");

  const [project, checks, dailyStats, incidents] = await Promise.all([
    Project.findById(monitor.projectId).lean(),
    Check.find({ monitorId: monitor._id })
      .sort({ checkedAt: -1 })
      .limit(30)
      .lean(),
    DailyStat.find({ monitorId: monitor._id })
      .sort({ day: -1 })
      .limit(90)
      .lean(),
    Incident.find({ monitorId: monitor._id })
      .sort({ startedAt: -1 })
      .limit(10)
      .lean()
  ]);

  res.json({ data: { monitor, project, checks, dailyStats, incidents } });
});

monitorRouter.patch(
  "/:id",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const input = monitorSchema.partial().parse(req.body);
    const workspaceId = req.auth!.workspaceId;

    const workspace = await Workspace.findById(workspaceId).lean();
    if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

    if (
      input.intervalSec &&
      input.intervalSec < PLANS[workspace.plan].minIntervalSec
    ) {
      throw new ApiError(
        402,
        "PLAN_LIMIT",
        `${input.intervalSec}s checks are not available on the ${workspace.plan} plan.`
      );
    }

    const monitor = await Monitor.findOneAndUpdate(
      { _id: req.params.id, workspaceId },
      { $set: input },
      { new: true, runValidators: true }
    );
    if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");

    res.json({ data: monitor });
  }
);

monitorRouter.post(
  "/:id/pause",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const monitor = await Monitor.findOneAndUpdate(
      { _id: req.params.id, workspaceId: req.auth!.workspaceId },
      { $set: { isPaused: true, pausedAt: new Date(), nextCheckAt: null } },
      { new: true }
    );
    if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");
    res.json({ data: monitor });
  }
);

monitorRouter.post(
  "/:id/resume",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const monitor = await Monitor.findOneAndUpdate(
      { _id: req.params.id, workspaceId: req.auth!.workspaceId },
      { $set: { isPaused: false, pausedAt: null, nextCheckAt: new Date() } },
      { new: true }
    );
    if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");
    res.json({ data: monitor });
  }
);

monitorRouter.post(
  "/:id/check",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const monitor = await Monitor.findOne({
      _id: req.params.id,
      workspaceId: req.auth!.workspaceId
    }).lean();
    if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");

    const updated = await runProbe(String(monitor._id));
    res.status(202).json({ data: updated });
  }
);

monitorRouter.get("/:id/checks", async (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  const checks = await Check.find({
    monitorId: req.params.id,
    workspaceId: req.auth!.workspaceId
  })
    .sort({ checkedAt: -1 })
    .limit(limit)
    .lean();
  res.json({ data: checks });
});

monitorRouter.get("/:id/uptime", async (req, res) => {
  const days = [30, 60, 90].includes(Number(req.query.days))
    ? Number(req.query.days)
    : 90;
  const since = new Date(Date.now() - days * 86_400_000);

  const stats = await DailyStat.find({
    monitorId: req.params.id,
    workspaceId: req.auth!.workspaceId,
    day: { $gte: since }
  })
    .sort({ day: 1 })
    .lean();

  res.json({ data: stats });
});

monitorRouter.get("/:id/series", async (req, res) => {
  const range = ["24h", "7d", "30d"].includes(String(req.query.range))
    ? String(req.query.range)
    : "24h";

  const specs = {
    "24h": { hours: 24, binSize: 30, unit: "minute" as const },
    "7d": { hours: 168, binSize: 3, unit: "hour" as const },
    "30d": { hours: 720, binSize: 12, unit: "hour" as const }
  };
  const spec = specs[range as keyof typeof specs];

  const since = new Date(Date.now() - spec.hours * 3_600_000);

  const points = await Check.aggregate([
    {
      $match: {
        monitorId: new Types.ObjectId(req.params.id),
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

monitorRouter.delete(
  "/:id",
  requireRole("owner", "admin"),
  async (req, res) => {
    const workspaceId = req.auth!.workspaceId;
    const monitor = await Monitor.findOne({
      _id: req.params.id,
      workspaceId
    }).lean();
    if (!monitor) throw new ApiError(404, "MONITOR_NOT_FOUND", "Monitor not found");

    await Promise.all([
      Monitor.deleteOne({ _id: monitor._id, workspaceId }),
      Check.deleteMany({ monitorId: monitor._id, workspaceId }),
      DailyStat.deleteMany({ monitorId: monitor._id, workspaceId }),
      Incident.deleteMany({ monitorId: monitor._id, workspaceId })
    ]);

    res.json({ data: { deleted: true } });
  }
);
