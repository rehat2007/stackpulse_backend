import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { ApiError } from "../lib/api-error.js";
import { logger } from "../lib/logger.js";
import { dbReady } from "../db.js";

export const requireDB: RequestHandler = (_req, _res, next) => {
  if (!dbReady()) {
    next(
      new ApiError(
        503,
        "DB_UNAVAILABLE",
        "Database is not connected. Set MONGODB_URI and restart the API."
      )
    );
    return;
  }
  next();
};

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: `Route ${req.method} ${req.path} not found`
    }
  });
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ApiError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details
      }
    });
    return;
  }

  if (error instanceof ZodError) {
    res.status(422).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request",
        details: error.issues
      }
    });
    return;
  }

  if (error?.name === "CastError") {
    res.status(400).json({
      error: { code: "INVALID_ID", message: "Invalid resource id" }
    });
    return;
  }

  if (error?.code === 11000) {
    res.status(409).json({
      error: {
        code: "DUPLICATE",
        message: "A record with that value already exists"
      }
    });
    return;
  }

  req.log?.error({ error }, "Unhandled error");
  logger.error({ error }, "Unhandled error");

  res.status(500).json({
    error: { code: "INTERNAL", message: "Something went wrong" }
  });
};
