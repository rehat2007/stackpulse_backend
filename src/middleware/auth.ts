import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { env } from "../env.js";
import { ApiError } from "../lib/api-error.js";

export type Role = "owner" | "admin" | "engineer" | "viewer";

export interface AuthPayload {
  sub: string;
  wid: string;
  role: Role;
  typ: "access" | "refresh";
}

declare global {
  namespace Express {
    interface Request {
      auth?: {
        userId: string;
        workspaceId: string;
        role: Role;
      };
    }
  }
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  const bearer = req.headers.authorization?.replace(/^Bearer /i, "");
  const token = req.cookies?.sp_at ?? bearer;

  if (!token) {
    next(new ApiError(401, "UNAUTHENTICATED", "Sign in required"));
    return;
  }

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthPayload;
    if (payload.typ !== "access") {
      throw new Error("Wrong token type");
    }
    req.auth = {
      userId: payload.sub,
      workspaceId: payload.wid,
      role: payload.role
    };
    next();
  } catch {
    next(
      new ApiError(401, "SESSION_EXPIRED", "Session expired. Sign in again.")
    );
  }
};

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new ApiError(401, "UNAUTHENTICATED", "Sign in required"));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(
        new ApiError(
          403,
          "FORBIDDEN",
          `Requires one of: ${roles.join(", ")}`
        )
      );
      return;
    }
    next();
  };
}
