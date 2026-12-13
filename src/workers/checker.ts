import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { connectDB, disconnectDB } from "../db.js";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";
import { Monitor } from "../models/index.js";
import { runProbe } from "../services/monitor.service.js";

const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null
});

connection.on("error", (error) => {
  logger.warn({ error }, "Redis connection error — is Redis running?");
});

const queue = new Queue("checks", { connection });

async function main() {
  await connectDB();

  // Scan every 15 seconds and probe monitors whose nextCheckAt is due.
  // For a large fleet, switch to one repeatable job per monitor (README §2.9).
  await queue.upsertJobScheduler(
    "scan-monitors",
    { every: 15_000 },
    { name: "scan", data: {} }
  );

  const worker = new Worker(
    "checks",
    async (job) => {
      if (job.name !== "scan") return;

      const due = await Monitor.find({
        isPaused: false,
        nextCheckAt: { $lte: new Date() }
      })
        .select("_id name url")
        .limit(50)
        .lean();

      if (due.length) {
        logger.info({ count: due.length }, "probing due monitors");
      }

      for (const monitor of due) {
        try {
          await runProbe(String(monitor._id));
        } catch (error) {
          logger.error(
            { error, monitorId: monitor._id, name: monitor.name },
            "probe failed"
          );
        }
      }
    },
    { connection, concurrency: 1 }
  );

  worker.on("failed", (job, error) => {
    logger.error({ jobId: job?.id, error }, "worker job failed");
  });

  logger.info("StackPulse worker started (scan every 15s)");

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Worker shutting down");
    await worker.close();
    await queue.close();
    connection.disconnect();
    await disconnectDB();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  logger.error({ error }, "Worker crashed");
  process.exit(1);
});
