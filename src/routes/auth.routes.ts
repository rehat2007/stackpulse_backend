import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
import { limitsFor, type PlanKey } from "../lib/plans.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import {
  Incident,
  Membership,
  Monitor,
  Project,
  User,
  Workspace
} from "../models/index.js";
import {
  clearAuthCookies,
  hashPassword,
  issueTokens,
  setAuthCookies,
  uniqueSlug,
  verifyPassword,
  verifyRefreshToken
} from "../services/auth.service.js";

export const authRouter = Router();
authRouter.use(requireDB);

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
  workspaceName: z.string().trim().min(2).max(80).optional()
});

const loginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1)
});

authRouter.post("/register", async (req, res) => {
  const input = registerSchema.parse(req.body);

  const existing = await User.findOne({ email: input.email });
  if (existing) {
    throw new ApiError(409, "EMAIL_TAKEN", "An account with that email exists");
  }

  const passwordHash = await hashPassword(input.password);
  const user = await User.create({
    email: input.email,
    name: input.name,
    passwordHash
  });

  const workspaceName = input.workspaceName ?? `${input.name.split(" ")[0]}'s workspace`;
  const workspace = await Workspace.create({
    name: workspaceName,
    slug: uniqueSlug(workspaceName),
    plan: "free" satisfies PlanKey,
    ownerId: user._id,
    limits: limitsFor("free")
  });

  await Membership.create({
    workspaceId: workspace._id,
    userId: user._id,
    role: "owner"
  });

  await Project.create({
    workspaceId: workspace._id,
    name: "Default",
    slug: "default",
    environment: "production",
    color: "mint",
    createdBy: user._id
  });

  const tokens = issueTokens({
    userId: String(user._id),
    workspaceId: String(workspace._id),
    role: "owner"
  });
  setAuthCookies(res, tokens);

  logger.info({ userId: user._id, workspaceId: workspace._id }, "workspace created");

  res.status(201).json({
    data: {
      user: { id: user._id, name: user.name, email: user.email },
      workspace: { id: workspace._id, name: workspace.name, plan: workspace.plan }
    }
  });
});

authRouter.post("/login", async (req, res) => {
  const input = loginSchema.parse(req.body);

  const user = await User.findOne({ email: input.email });
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }

  const membership = await Membership.findOne({ userId: user._id });
  if (!membership) {
    throw new ApiError(403, "NO_WORKSPACE", "This account has no workspace");
  }

  user.lastLoginAt = new Date();
  await user.save();

  const tokens = issueTokens({
    userId: String(user._id),
    workspaceId: String(membership.workspaceId),
    role: membership.role
  });
  setAuthCookies(res, tokens);

  const workspace = await Workspace.findById(membership.workspaceId).lean();

  res.json({
    data: {
      user: { id: user._id, name: user.name, email: user.email },
      workspace: workspace
        ? { id: workspace._id, name: workspace.name, plan: workspace.plan }
        : null
    }
  });
});

authRouter.post("/refresh", async (req, res) => {
  const token = req.cookies?.sp_rt;
  if (!token) {
    throw new ApiError(401, "NO_REFRESH", "No refresh token");
  }

  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    throw new ApiError(401, "INVALID_REFRESH", "Refresh token is invalid or expired");
  }

  const membership = await Membership.findOne({
    userId: payload.sub,
    workspaceId: payload.wid
  });
  if (!membership) {
    throw new ApiError(401, "INVALID_REFRESH", "Membership no longer exists");
  }

  const tokens = issueTokens({
    userId: payload.sub,
    workspaceId: payload.wid,
    role: membership.role
  });
  setAuthCookies(res, tokens);

  res.json({ data: { refreshed: true } });
});

authRouter.post("/logout", (_req, res) => {
  clearAuthCookies(res);
  res.json({ data: { ok: true } });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const auth = req.auth!;
  const [user, workspace, membership, monitorCount, openIncidents] =
    await Promise.all([
      User.findById(auth.userId).select("-passwordHash").lean(),
      Workspace.findById(auth.workspaceId)
        .select("-stripeCustomerId -stripeSubscriptionId")
        .lean(),
      Membership.findOne({
        userId: auth.userId,
        workspaceId: auth.workspaceId
      }).lean(),
      Monitor.countDocuments({ workspaceId: auth.workspaceId }),
      Incident.countDocuments({
        workspaceId: auth.workspaceId,
        status: "ongoing"
      })
    ]);

  if (!user || !workspace) {
    throw new ApiError(401, "ACCOUNT_GONE", "Account or workspace not found");
  }

  res.json({
    data: {
      user,
      workspace,
      role: membership?.role ?? auth.role,
      usage: {
        monitors: monitorCount,
        openIncidents
      }
    }
  });
});
