import { env } from "../env.js";
import {
  DailyStat,
  Monitor,
  type MonitorDoc
} from "../models/index.js";
import {
  applyFailure,
  applySuccess,
  persistChecks,
  updateLatency
} from "./incident.service.js";
import { probeUrl, type ProbeResult } from "./probe.service.js";

/**
 * Run one scheduling tick for a monitor:
 *  1. probe every region in parallel
 *  2. persist raw checks
 *  3. update latency and next-check time
 *  4. apply the down/recovery/degraded state machine
 *  5. upsert today's rollup
 */
export async function runProbe(monitorId: string) {
  const monitor = await Monitor.findById(monitorId);
  if (!monitor) return null;
  if (monitor.isPaused) return monitor;

  const regions =
    monitor.regions && monitor.regions.length > 0
      ? monitor.regions
      : [env.REGION_ID];

  const results: ProbeResult[] = await Promise.all(
    regions.map((region) => probeUrl(monitor, region))
  );

  await persistChecks(monitor, results);
  await updateLatency(monitor, results);

  const failures = results.filter((result) => !result.ok).length;
  // Two of three regions must agree. A single-region monitor needs one failure.
  const quorum = Math.floor(results.length / 2) + 1;

  if (failures >= quorum) {
    await applyFailure(monitor, results);
  } else {
    await applySuccess(monitor, results);
  }

  await monitor.save();
  await upsertDailyStat(monitor, results);

  return monitor;
}

async function upsertDailyStat(
  monitor: MonitorDoc,
  results: ProbeResult[]
) {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const failures = results.filter((result) => !result.ok).length;

  await DailyStat.updateOne(
    { monitorId: monitor._id, day },
    {
      $inc: { checks: results.length, failures },
      $set: {
        avgMs: monitor.avgMs ?? 0,
        p95Ms: monitor.p95Ms ?? 0,
        status: monitor.status
      },
      $setOnInsert: {
        workspaceId: monitor.workspaceId,
        monitorId: monitor._id,
        day
      }
    },
    { upsert: true }
  );
}
