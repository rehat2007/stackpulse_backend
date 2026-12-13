/**
 * Local development database without Docker/MongoDB installed.
 *
 * Starts an in-memory MongoDB on 127.0.0.1:27017 and keeps it alive until
 * Ctrl+C. Data is intentionally ephemeral — run `npm run seed` after start.
 */
import { MongoMemoryServer } from "mongodb-memory-server";

const mongod = await MongoMemoryServer.create({
  instance: {
    port: 27017,
    dbName: "stackpulse"
  }
});

console.log(`StackPulse dev MongoDB ready: ${mongod.getUri()}stackpulse`);
console.log("Press Ctrl+C to stop.");

const shutdown = async () => {
  console.log("\nStopping dev MongoDB…");
  await mongod.stop();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
setInterval(() => {}, 1 << 30);
