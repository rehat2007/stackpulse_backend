import { Router } from "express";
import { nanoid } from "nanoid";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
import { requireDB } from "../middleware/error.js";
import {
  DailyStat,
  Incident,
  Monitor,
  Project,
  StatusPage,
  Subscriber,
  Workspace
} from "../models/index.js";

export const statusRouter = Router();
statusRouter.use(requireDB);

const subscribeSchema = z.object({
  email: z.email().trim().toLowerCase()
});

statusRouter.get("/:slug", async (req, res) => {
  const page = await StatusPage.findOne({
    slug: req.params.slug,
    isPublic: true
  }).lean();
  if (!page) throw new ApiError(404, "STATUS_PAGE_NOT_FOUND", "Status page not found");

  const [workspace, projects, monitors, incidents, dailyStats] =
    await Promise.all([
      Workspace.findById(page.workspaceId).lean(),
      Project.find({ workspaceId: page.workspaceId })
        .sort({ createdAt: 1 })
        .lean(),
      Monitor.find({ workspaceId: page.workspaceId })
        .select("name url projectId status uptime30d avgMs intervalSec")
        .lean(),
      Incident.find({
        workspaceId: page.workspaceId,
        visibility: "public"
      })
        .sort({ startedAt: -1 })
        .limit(20)
        .lean(),
      DailyStat.find({
        workspaceId: page.workspaceId,
        day: { $gte: new Date(Date.now() - 90 * 86_400_000) }
      })
        .sort({ day: 1 })
        .lean()
    ]);

  const daysByMonitor = new Map<
    string,
    Array<{ at: string; uptime: number; status: string }>
  >();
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

  const active = monitors.filter((monitor) => monitor.status !== "paused");
  const uptime =
    active.length > 0
      ? active.reduce((sum, monitor) => sum + (monitor.uptime30d ?? 100), 0) /
        active.length
      : 100;

  res.json({
    data: {
      page,
      workspace: workspace
        ? { name: workspace.name, plan: workspace.plan }
        : null,
      projects: projects.map((project) => ({
        ...project,
        monitors: monitors
          .filter(
            (monitor) => String(monitor.projectId) === String(project._id)
          )
          .map((monitor) => ({
            id: monitor._id,
            name: monitor.name,
            url: monitor.url,
            status: monitor.status,
            uptime: monitor.uptime30d,
            avgMs: monitor.avgMs,
            days: daysByMonitor.get(String(monitor._id)) ?? []
          }))
      })),
      incidents: {
        ongoing: incidents.filter((incident) => incident.status === "ongoing"),
        history: incidents
          .filter((incident) => incident.status === "resolved")
          .slice(0, 10)
      },
      metrics: {
        uptime: Math.round(uptime * 100) / 100,
        avgResponse: Math.round(
          active.reduce((sum, monitor) => sum + (monitor.avgMs ?? 0), 0) /
            (active.length || 1)
        ),
        monitors: monitors.length,
        openIncidents: incidents.filter(
          (incident) => incident.status === "ongoing"
        ).length
      }
    }
  });
});

statusRouter.post("/:slug/subscribe", async (req, res) => {
  const input = subscribeSchema.parse(req.body);
  const page = await StatusPage.findOne({
    slug: req.params.slug,
    isPublic: true,
    subscribersEnabled: true
  }).lean();
  if (!page) throw new ApiError(404, "STATUS_PAGE_NOT_FOUND", "Status page not found");

  // Double opt-in: the confirmation email is sent by the mailing job.
  await Subscriber.updateOne(
    { statusPageId: page._id, email: input.email },
    {
      $setOnInsert: {
        statusPageId: page._id,
        email: input.email,
        token: nanoid(32)
      }
    },
    { upsert: true }
  );

  res.status(202).json({
    data: {
      subscribed: true,
      message: "Check your inbox to confirm the subscription."
    }
  });
});
