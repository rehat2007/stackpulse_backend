import { createServer } from "node:http";
import { createApp } from "./app.js";
import { connectDB, disconnectDB } from "./db.js";
import { env } from "./env.js";
import { logger } from "./lib/logger.js";

const app = createApp();
const server = createServer(app);

await connectDB();

server.listen(env.PORT, () => {
  logger.info(
    `StackPulse API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`
  );
  if (!process.env.MONGODB_URI) {
    logger.info(
      "Using the default local MongoDB URI. Set MONGODB_URI to your Atlas connection string."
    );
  }
});

async function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down");
  server.close(async () => {
    await disconnectDB();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "Unhandled rejection");
});
