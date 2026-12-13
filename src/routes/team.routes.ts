import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { env, isProd } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import {
  Invite,
  Membership,
  User,
  Workspace
} from "../models/index.js";
import {
  issueTokens,
  setAuthCookies
} from "../services/auth.service.js";
import { sendEmail } from "../services/alert.service.js";

export const teamRouter = Router();
teamRouter.use(requireDB, requireAuth);

const inviteSchema = z.object({
  email: z.email().trim().toLowerCase(),
  role: z.enum(["admin", "engineer", "viewer"]).default("engineer")
});

const roleSchema = z.object({
  role: z.enum(["admin", "engineer", "viewer"])
});

const acceptSchema = z.object({
  token: z.string().min(16)
});

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function acceptUrl(token: string) {
  return `${env.WEB_ORIGIN}/join/${token}`;
}

async function sendInvite(invite: {
  email: string;
  role: string;
  token: string;
  workspaceName: string;
}) {
  await sendEmail({
    to: invite.email,
    subject: `Join ${invite.workspaceName} on StackPulse`,
    text: `You were invited to ${invite.workspaceName} as ${invite.role}.\n\nAccept: ${acceptUrl(invite.token)}`
  });
}

teamRouter.get("/", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const [workspace, memberships, invites] = await Promise.all([
    Workspace.findById(workspaceId).lean(),
    Membership.find({ workspaceId })
      .populate("userId", "name email avatarColor lastLoginAt")
      .sort({ joinedAt: 1 })
      .lean(),
    Invite.find({ workspaceId, status: "pending" })
      .sort({ createdAt: -1 })
      .lean()
  ]);

  res.json({
    data: {
      members: memberships.map((membership) => {
        const user = membership.userId as unknown as {
          _id?: unknown;
          name?: string;
          email?: string;
          avatarColor?: string;
          lastLoginAt?: string | null;
        };
        return {
          id: String(user._id ?? membership.userId),
          name: user.name ?? "Unknown member",
          email: user.email ?? "",
          avatarColor: user.avatarColor ?? "blue",
          role: membership.role,
          joinedAt: membership.joinedAt,
          lastActiveAt: membership.lastActiveAt,
          lastLoginAt: user.lastLoginAt ?? null
        };
      }),
      invites: invites.map((invite) => ({
        id: String(invite._id),
        email: invite.email,
        role: invite.role,
        sentAt: invite.lastSentAt,
        expiresAt: invite.expiresAt
      })),
      seats: {
        used: memberships.length,
        limit: workspace?.limits?.seats ?? 1
      },
      plan: workspace?.plan ?? "free"
    }
  });
});

teamRouter.post(
  "/invites",
  requireRole("owner", "admin"),
  async (req, res) => {
    const input = inviteSchema.parse(req.body);
    const workspaceId = req.auth!.workspaceId;

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

    const member = await User.findOne({ email: input.email }).lean();
    if (member) {
      const exists = await Membership.exists({ workspaceId, userId: member._id });
      if (exists) {
        throw new ApiError(409, "ALREADY_MEMBER", "That person is already a member");
      }
    }

    const pending = await Invite.findOne({
      workspaceId,
      email: input.email,
      status: "pending"
    });
    if (pending) {
      throw new ApiError(409, "ALREADY_INVITED", "That email already has a pending invite");
    }

    const seats = workspace.limits?.seats ?? 1;
    if (seats !== Number.POSITIVE_INFINITY) {
      const count = await Membership.countDocuments({ workspaceId });
      if (count >= seats) {
        throw new ApiError(
          402,
          "PLAN_LIMIT",
          `Your ${workspace.plan} plan allows ${seats} seats.`
        );
      }
    }

    const token = crypto.randomBytes(32).toString("hex");
    const invite = await Invite.create({
      workspaceId,
      email: input.email,
      role: input.role,
      tokenHash: hashToken(token),
      invitedBy: req.auth!.userId,
      expiresAt: new Date(Date.now() + 7 * 86_400_000)
    });

    await sendInvite({
      email: input.email,
      role: input.role,
      token,
      workspaceName: workspace.name
    });

    res.status(201).json({
      data: {
        invite: {
          id: String(invite._id),
          email: invite.email,
          role: invite.role,
          sentAt: invite.lastSentAt,
          expiresAt: invite.expiresAt
        },
        acceptUrl: isProd ? undefined : acceptUrl(token)
      }
    });
  }
);

teamRouter.post(
  "/invites/:id/resend",
  requireRole("owner", "admin"),
  async (req, res) => {
    const workspaceId = req.auth!.workspaceId;
    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

    const invite = await Invite.findOne({
      _id: req.params.id,
      workspaceId,
      status: "pending"
    });
    if (!invite) throw new ApiError(404, "INVITE_NOT_FOUND", "Invite not found");

    const token = crypto.randomBytes(32).toString("hex");
    invite.tokenHash = hashToken(token);
    invite.expiresAt = new Date(Date.now() + 7 * 86_400_000);
    invite.lastSentAt = new Date();
    await invite.save();

    await sendInvite({
      email: invite.email,
      role: invite.role,
      token,
      workspaceName: workspace.name
    });

    res.json({
      data: {
        invite: {
          id: String(invite._id),
          email: invite.email,
          role: invite.role,
          sentAt: invite.lastSentAt,
          expiresAt: invite.expiresAt
        },
        acceptUrl: isProd ? undefined : acceptUrl(token)
      }
    });
  }
);

teamRouter.delete(
  "/invites/:id",
  requireRole("owner", "admin"),
  async (req, res) => {
    const invite = await Invite.findOneAndUpdate(
      {
        _id: req.params.id,
        workspaceId: req.auth!.workspaceId,
        status: "pending"
      },
      { $set: { status: "revoked" } },
      { new: true }
    );
    if (!invite) throw new ApiError(404, "INVITE_NOT_FOUND", "Invite not found");
    res.json({ data: { revoked: true } });
  }
);

teamRouter.patch(
  "/members/:userId",
  requireRole("owner", "admin"),
  async (req, res) => {
    const input = roleSchema.parse(req.body);
    const workspaceId = req.auth!.workspaceId;

    const membership = await Membership.findOne({
      workspaceId,
      userId: req.params.userId
    });
    if (!membership) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
    if (membership.role === "owner") {
      throw new ApiError(403, "OWNER_LOCKED", "The owner's role cannot be changed");
    }

    membership.role = input.role;
    await membership.save();
    res.json({ data: { role: membership.role } });
  }
);

teamRouter.delete(
  "/members/:userId",
  requireRole("owner", "admin"),
  async (req, res) => {
    const workspaceId = req.auth!.workspaceId;
    if (req.params.userId === req.auth!.userId) {
      throw new ApiError(400, "SELF_REMOVE", "You cannot remove yourself");
    }

    const membership = await Membership.findOne({
      workspaceId,
      userId: req.params.userId
    });
    if (!membership) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found");
    if (membership.role === "owner") {
      throw new ApiError(403, "OWNER_LOCKED", "The owner cannot be removed");
    }

    await membership.deleteOne();
    res.json({ data: { removed: true } });
  }
);

teamRouter.post("/accept", async (req, res) => {
  const input = acceptSchema.parse(req.body);
  const tokenHash = hashToken(input.token);

  const invite = await Invite.findOne({
    tokenHash,
    status: "pending",
    expiresAt: { $gt: new Date() }
  });
  if (!invite) throw new ApiError(404, "INVITE_INVALID", "This invite is invalid or expired");

  const user = await User.findById(req.auth!.userId).lean();
  if (!user) throw new ApiError(401, "UNAUTHENTICATED", "Sign in required");
  if (String(user.email).toLowerCase() !== invite.email) {
    throw new ApiError(403, "EMAIL_MISMATCH", "This invite was sent to a different email");
  }

  let membership = await Membership.findOne({
    workspaceId: invite.workspaceId,
    userId: user._id
  });
  if (!membership) {
    membership = await Membership.create({
      workspaceId: invite.workspaceId,
      userId: user._id,
      role: invite.role,
      invitedBy: invite.invitedBy
    });
  }

  invite.status = "accepted";
  invite.acceptedBy = user._id;
  await invite.save();

  const tokens = issueTokens({
    userId: String(user._id),
    workspaceId: String(invite.workspaceId),
    role: membership.role as "owner" | "admin" | "engineer" | "viewer"
  });
  setAuthCookies(res, tokens);

  res.json({
    data: {
      workspaceId: String(invite.workspaceId),
      role: membership.role
    }
  });
});
