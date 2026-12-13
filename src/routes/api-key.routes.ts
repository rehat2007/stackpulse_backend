import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../lib/api-error.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import { ApiKey } from "../models/index.js";

export const apiKeyRouter = Router();
apiKeyRouter.use(requireDB, requireAuth);

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scopes: z.array(z.enum(["read", "write"])).min(1).default(["read"])
});

export function hashApiKey(raw: string) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

apiKeyRouter.get("/", async (req, res) => {
  const keys = await ApiKey.find({
    workspaceId: req.auth!.workspaceId,
    revokedAt: null
  })
    .sort({ createdAt: -1 })
    .lean();

  res.json({
    data: keys.map((key) => ({
      id: String(key._id),
      name: key.name,
      prefix: key.prefix,
      scopes: key.scopes,
      lastUsedAt: key.lastUsedAt,
      createdAt: key.createdAt
    }))
  });
});

apiKeyRouter.post(
  "/",
  requireRole("owner", "admin"),
  async (req, res) => {
    const input = createSchema.parse(req.body);
    const raw = `sp_live_${crypto.randomBytes(24).toString("base64url")}`;

    const key = await ApiKey.create({
      workspaceId: req.auth!.workspaceId,
      name: input.name,
      prefix: raw.slice(0, 14),
      keyHash: hashApiKey(raw),
      scopes: input.scopes,
      createdBy: req.auth!.userId
    });

    res.status(201).json({
      data: {
        id: String(key._id),
        name: key.name,
        prefix: key.prefix,
        scopes: key.scopes,
        key: raw
      }
    });
  }
);

apiKeyRouter.delete(
  "/:id",
  requireRole("owner", "admin"),
  async (req, res) => {
    const key = await ApiKey.findOneAndUpdate(
      {
        _id: req.params.id,
        workspaceId: req.auth!.workspaceId,
        revokedAt: null
      },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );
    if (!key) throw new ApiError(404, "KEY_NOT_FOUND", "API key not found");
    res.json({ data: { revoked: true } });
  }
);
