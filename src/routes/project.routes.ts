import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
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

export const projectRouter = Router();
projectRouter.use(requireDB, requireAuth);

const projectSchema = z.object({
  name: z.string().trim().min(1).max(40),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(40),
  description: z.string().trim().max(300).optional().default(""),
  environment: z.enum(["production", "staging"]).default("production"),
  color: z.enum(["mint", "blue", "violet", "amber", "slate"]).default("mint")
});

projectRouter.get("/", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;

  const [projects, monitors, openIncidents] = await Promise.all([
    Project.find({ workspaceId }).sort({ createdAt: 1 }).lean(),
    Monitor.find({ workspaceId })
      .select("projectId status uptime30d avgMs")
      .lean(),
    Incident.aggregate([
      { $match: { workspaceId: req.auth!.workspaceId, status: "ongoing" } },
      { $group: { _id: "$projectId", count: { $sum: 1 } } }
    ])
  ]);

  const incidentMap = new Map(
    openIncidents.map((row) => [String(row._id), row.count as number])
  );

  const data = projects.map((project) => {
    const scoped = monitors.filter(
      (monitor) => String(monitor.projectId) === String(project._id)
    );
    const active = scoped.filter((monitor) => monitor.status !== "paused");
    return {
      ...project,
      id: String(project._id),
      stats: {
        monitors: scoped.length,
        down: scoped.filter((monitor) => monitor.status === "down").length,
        degraded: scoped.filter((monitor) => monitor.status === "degraded").length,
        uptime:
          active.length > 0
            ? Math.round(
                (active.reduce(
                  (sum, monitor) => sum + (monitor.uptime30d ?? 100),
                  0
                ) /
                  active.length) *
                  100
              ) / 100
            : 100,
        avg:
          active.length > 0
            ? Math.round(
                active.reduce((sum, monitor) => sum + (monitor.avgMs ?? 0), 0) /
                  active.length
              )
            : 0,
        openIncidents: incidentMap.get(String(project._id)) ?? 0
      }
    };
  });

  res.json({ data });
});

projectRouter.post("/", requireRole("owner", "admin", "engineer"), async (req, res) => {
  const input = projectSchema.parse(req.body);
  const workspaceId = req.auth!.workspaceId;

  const workspace = await Workspace.findById(workspaceId);
  if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

  const exists = await Project.findOne({ workspaceId, slug: input.slug });
  if (exists) {
    throw new ApiError(409, "SLUG_TAKEN", "That slug is already used in this workspace");
  }

  const project = await Project.create({
    ...input,
    workspaceId,
    createdBy: req.auth!.userId
  });

  res.status(201).json({ data: project });
});

projectRouter.get("/:id", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const project = await Project.findOne({
    _id: req.params.id,
    workspaceId
  }).lean();
  if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "Project not found");

  const [monitors, incidents] = await Promise.all([
    Monitor.find({ workspaceId, projectId: project._id })
      .sort({ status: 1, name: 1 })
      .lean(),
    Incident.find({ workspaceId, projectId: project._id })
      .sort({ startedAt: -1 })
      .lean()
  ]);

  res.json({ data: { project, monitors, incidents } });
});

projectRouter.patch(
  "/:id",
  requireRole("owner", "admin", "engineer"),
  async (req, res) => {
    const input = projectSchema.partial().parse(req.body);
    const workspaceId = req.auth!.workspaceId;

    const project = await Project.findOneAndUpdate(
      { _id: req.params.id, workspaceId },
      { $set: input },
      { new: true, runValidators: true }
    );
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "Project not found");

    res.json({ data: project });
  }
);

projectRouter.delete("/:id", requireRole("owner", "admin"), async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const project = await Project.findOne({
    _id: req.params.id,
    workspaceId
  }).lean();
  if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "Project not found");

  const monitors = await Monitor.find({
    workspaceId,
    projectId: project._id
  })
    .select("_id")
    .lean();
  const monitorIds = monitors.map((monitor) => monitor._id);

  await Promise.all([
    Monitor.deleteMany({ workspaceId, projectId: project._id }),
    Check.deleteMany({ workspaceId, monitorId: { $in: monitorIds } }),
    DailyStat.deleteMany({ workspaceId, monitorId: { $in: monitorIds } }),
    Incident.deleteMany({ workspaceId, projectId: project._id }),
    Project.deleteOne({ _id: project._id, workspaceId })
  ]);

  res.json({ data: { deleted: true } });
});
