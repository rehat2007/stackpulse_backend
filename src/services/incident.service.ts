import {
  Check,
  Incident,
  Monitor,
  Notification,
  type MonitorDoc
} from "../models/index.js";
import type { ProbeResult } from "./probe.service.js";
import { sendAlertEmail } from "./alert.service.js";
import { logger } from "../lib/logger.js";

/**
 * State machine
 *  - down:    quorum of regions failing
 *  - up:      three consecutive all-region passes
 *  - degraded: passing checks but latency above the configured threshold
 */
export async function applyFailure(
  monitor: MonitorDoc,
  results: ProbeResult[]
) {
  monitor.consecutiveFailures += 1;
  monitor.consecutiveSuccesses = 0;

  const ongoing = await Incident.findOne({
    monitorId: monitor._id,
    status: "ongoing"
  });

  if (ongoing) {
    monitor.status = "down";
    return;
  }

  const failed = results.filter((result) => !result.ok);
  const firstError = failed.find((result) => result.error)?.error;
  const critical =
    failed.some(
      (result) => result.statusCode === 0 || result.statusCode >= 500
    );

  monitor.status = "down";

  const incident = await Incident.create({
    workspaceId: monitor.workspaceId,
    projectId: monitor.projectId,
    monitorId: monitor._id,
    title: `${monitor.name} is returning failed checks`,
    severity: critical ? "critical" : "major",
    status: "ongoing",
    visibility: "public",
    startedAt: new Date(),
    cause: firstError
      ? `${firstError.code}: ${firstError.message}`
      : `Checks failed in ${failed.length} of ${results.length} regions.`,
    affectedRegions: failed.map((result) => result.region),
    updates: [
      {
        at: new Date(),
        text: `Automated checks failed in ${failed.length} region(s) — ${failed
          .map((result) => `HTTP ${result.statusCode || "timeout"}`)
          .join(", ")}.`,
        authorName: "StackPulse",
        type: "auto"
      }
    ]
  });

  await Notification.create({
    workspaceId: monitor.workspaceId,
    type: "down",
    title: `${monitor.name} is down`,
    body:
      firstError?.message ??
      `Failed in ${failed.length} of ${results.length} regions`,
    href: `/app/incidents`
  });

  logger.warn(
    { monitorId: monitor._id, incidentId: incident._id },
    "incident opened"
  );

  await sendAlertEmail({
    workspaceId: String(monitor.workspaceId),
    subject: `[StackPulse] ${monitor.name} is down`,
    text: `Monitor: ${monitor.name}\nURL: ${monitor.url}\nRegions failing: ${failed
      .map((result) => result.region)
      .join(", ")}\n\nOpen the incident: ${process.env.APP_URL ?? "http://localhost:3000"}/app/incidents`
  }).catch((error) => logger.error({ error }, "down alert failed"));
}

export async function applySuccess(
  monitor: MonitorDoc,
  results: ProbeResult[]
) {
  monitor.consecutiveSuccesses += 1;
  monitor.consecutiveFailures = 0;

  if (monitor.status === "down") {
    if (monitor.consecutiveSuccesses < 3) {
      return;
    }

    const resolvedAt = new Date();
    const incident = await Incident.findOneAndUpdate(
      { monitorId: monitor._id, status: "ongoing" },
      {
        $set: {
          status: "resolved",
          resolvedAt,
          durationMin: Math.max(
            1,
            Math.round(
              (resolvedAt.getTime() -
                new Date(
                  (
                    await Incident.findOne({
                      monitorId: monitor._id,
                      status: "ongoing"
                    }).lean()
                  )?.startedAt ?? resolvedAt
                ).getTime()) /
                60_000
            )
          )
        },
        $push: {
          updates: {
            at: resolvedAt,
            text: "Three consecutive checks passed in every region. Incident resolved.",
            authorName: "StackPulse",
            type: "auto"
          }
        }
      },
      { new: true }
    );

    monitor.status = "up";

    if (incident) {
      await Notification.create({
        workspaceId: monitor.workspaceId,
        type: "recovered",
        title: `${monitor.name} recovered`,
        body: `Incident resolved after ${incident.durationMin ?? 0} minutes`,
        href: "/app/incidents"
      });

      await sendAlertEmail({
        workspaceId: String(monitor.workspaceId),
        subject: `[StackPulse] ${monitor.name} recovered`,
        text: `${monitor.name} is passing checks again in every region.`
      }).catch((error) => logger.error({ error }, "recovery alert failed"));
    }
    return;
  }

  const slow = results.some(
    (result) =>
      result.latencyMs > (monitor.alertPolicy?.slowThresholdMs ?? 1000)
  );
  monitor.status =
    slow && (monitor.alertPolicy?.onSlow ?? true) ? "degraded" : "up";
}

export async function updateLatency(monitor: MonitorDoc, results: ProbeResult[]) {
  const latencies = results
    .map((result) => result.latencyMs)
    .sort((a, b) => a - b);
  const average = Math.round(
    latencies.reduce((sum, value) => sum + value, 0) / latencies.length
  );
  const p95 = latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)];

  monitor.avgMs = monitor.avgMs
    ? Math.round(monitor.avgMs * 0.8 + average * 0.2)
    : average;
  monitor.p95Ms = monitor.p95Ms
    ? Math.round(monitor.p95Ms * 0.8 + p95 * 0.2)
    : p95;
  monitor.lastCheckAt = new Date();
  monitor.nextCheckAt = new Date(Date.now() + monitor.intervalSec * 1000);
}

export async function persistChecks(
  monitor: MonitorDoc,
  results: ProbeResult[]
) {
  await Check.insertMany(
    results.map((result) => ({
      workspaceId: monitor.workspaceId,
      monitorId: monitor._id,
      region: result.region,
      checkedAt: new Date(),
      ok: result.ok,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      sslDaysRemaining: result.sslDaysRemaining,
      error: result.error
    }))
  );
}
