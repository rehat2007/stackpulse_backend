import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./lib/logger.js";

mongoose.set("bufferCommands", false);
mongoose.set("strictQuery", true);

export function dbReady() {
  return mongoose.connection.readyState === 1;
}

export async function connectDB() {
  mongoose.connection.on("disconnected", () => {
    logger.warn("MongoDB disconnected");
  });
  mongoose.connection.on("reconnected", () => {
    logger.info("MongoDB reconnected");
  });

  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 4000
    });
    logger.info("MongoDB connected");
  } catch (error) {
    logger.warn(
      {
        message: error instanceof Error ? error.message : String(error)
      },
      "MongoDB unavailable — API starting in degraded mode. Set MONGODB_URI to an Atlas connection string and restart."
    );
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
