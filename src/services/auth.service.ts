import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { nanoid } from "nanoid";
import type { Response } from "express";
import { env, isProd } from "../env.js";
import type { AuthPayload, Role } from "../middleware/auth.js";

export const ACCESS_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

export function issueTokens(input: {
  userId: string;
  workspaceId: string;
  role: Role;
}) {
  const base = {
    sub: input.userId,
    wid: input.workspaceId,
    role: input.role
  };
  const access = jwt.sign(
    { ...base, typ: "access" satisfies AuthPayload["typ"] },
    env.JWT_ACCESS_SECRET,
    { expiresIn: "15m" }
  );
  const refresh = jwt.sign(
    { ...base, typ: "refresh" satisfies AuthPayload["typ"] },
    env.JWT_REFRESH_SECRET,
    { expiresIn: "30d" }
  );
  return { access, refresh };
}

export function verifyRefreshToken(token: string) {
  const payload = jwt.verify(
    token,
    env.JWT_REFRESH_SECRET
  ) as AuthPayload;
  if (payload.typ !== "refresh") throw new Error("Wrong token type");
  return payload;
}

export function setAuthCookies(
  res: Response,
  tokens: { access: string; refresh: string }
) {
  const base = {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {})
  };

  res.cookie("sp_at", tokens.access, {
    ...base,
    path: "/",
    maxAge: ACCESS_TTL_MS
  });
  res.cookie("sp_rt", tokens.refresh, {
    ...base,
    path: "/api/v1/auth",
    maxAge: REFRESH_TTL_MS
  });
}

export function clearAuthCookies(res: Response) {
  res.clearCookie("sp_at", { path: "/" });
  res.clearCookie("sp_rt", { path: "/api/v1/auth" });
}

export function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function uniqueSlug(value: string) {
  return `${slugify(value) || "workspace"}-${nanoid(5).toLowerCase()}`;
}
