import {
  Schema,
  model,
  type InferSchemaType,
  type HydratedDocument,
  type Types
} from "mongoose";

const ROLES = ["owner", "admin", "engineer", "viewer"] as const;
const STATUSES = ["up", "degraded", "down", "paused"] as const;
const SEVERITIES = ["critical", "major", "minor"] as const;

/* ------------------------------- User ------------------------------- */

const userSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    avatarColor: { type: String, default: "blue" },
    emailVerifiedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    twoFactorEnabled: { type: Boolean, default: false }
  },
  { timestamps: true }
);

export type UserAttributes = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<UserAttributes>;
export const User = model("User", userSchema);

/* ----------------------------- Workspace ---------------------------- */

const workspaceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, index: true },
    plan: {
      type: String,
      enum: ["free", "pro", "team"],
      default: "free",
      index: true
    },
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    timezone: { type: String, default: "UTC" },
    limits: {
      monitors: { type: Number, default: 10 },
      minIntervalSec: { type: Number, default: 300 },
      historyDays: { type: Number, default: 7 },
      seats: { type: Number, default: 1 }
    },
    stripeCustomerId: { type: String, default: null },
    stripeSubscriptionId: { type: String, default: null },
    subscriptionStatus: { type: String, default: null },
    currentPeriodEnd: { type: Date, default: null },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    isDemo: { type: Boolean, default: false },
    notificationSettings: {
      down: { type: Boolean, default: true },
      recovery: { type: Boolean, default: true },
      ssl: { type: Boolean, default: true },
      degraded: { type: Boolean, default: true },
      weeklyDigest: { type: Boolean, default: false },
      billing: { type: Boolean, default: true }
    }
  },
  { timestamps: true }
);

export type WorkspaceAttributes = InferSchemaType<typeof workspaceSchema>;
export type WorkspaceDoc = HydratedDocument<WorkspaceAttributes>;
export const Workspace = model("Workspace", workspaceSchema);

/* ---------------------------- Membership ---------------------------- */

const membershipSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    role: { type: String, enum: ROLES, default: "owner" },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    joinedAt: { type: Date, default: Date.now },
    lastActiveAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

membershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export type MembershipAttributes = InferSchemaType<typeof membershipSchema>;
export const Membership = model("Membership", membershipSchema);

/* ------------------------------ Project ----------------------------- */

const projectSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, trim: true },
    description: { type: String, default: "", maxlength: 300 },
    environment: {
      type: String,
      enum: ["production", "staging"],
      default: "production",
      index: true
    },
    color: {
      type: String,
      enum: ["mint", "blue", "violet", "amber", "slate"],
      default: "mint"
    },
    retentionDays: { type: Number, default: 90 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true }
);

projectSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });

export type ProjectAttributes = InferSchemaType<typeof projectSchema>;
export type ProjectDoc = HydratedDocument<ProjectAttributes>;
export const Project = model("Project", projectSchema);

/* ------------------------------ Monitor ----------------------------- */

const alertPolicySchema = new Schema(
  {
    onDown: { type: Boolean, default: true },
    onRecovery: { type: Boolean, default: true },
    onSlow: { type: Boolean, default: true },
    slowThresholdMs: { type: Number, default: 1000 },
    slowChecks: { type: Number, default: 3 }
  },
  { _id: false }
);

const monitorSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true
    },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    url: { type: String, required: true, trim: true },
    method: {
      type: String,
      enum: ["GET", "HEAD", "POST"],
      default: "GET"
    },
    headers: [{ key: String, value: String }],
    body: { type: String, default: null },
    expectedStatus: { type: [Number], default: [200] },
    intervalSec: { type: Number, enum: [15, 30, 60, 300, 600], default: 60 },
    timeoutMs: { type: Number, default: 10_000 },
    regions: {
      type: [String],
      default: ["us-east-1", "us-west-2", "eu-west-1"]
    },
    status: { type: String, enum: STATUSES, default: "up", index: true },
    consecutiveFailures: { type: Number, default: 0 },
    consecutiveSuccesses: { type: Number, default: 0 },
    uptime30d: { type: Number, default: 100 },
    avgMs: { type: Number, default: 0 },
    p95Ms: { type: Number, default: 0 },
    lastCheckAt: { type: Date, default: null },
    nextCheckAt: { type: Date, default: Date.now, index: true },
    sslDaysRemaining: { type: Number, default: null },
    sslCheckedAt: { type: Date, default: null },
    isPaused: { type: Boolean, default: false },
    pausedAt: { type: Date, default: null },
    alertPolicy: { type: alertPolicySchema, default: () => ({}) },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true }
);

monitorSchema.index({ workspaceId: 1, projectId: 1, name: 1 });
monitorSchema.index({ isPaused: 1, nextCheckAt: 1 });

export type MonitorAttributes = InferSchemaType<typeof monitorSchema>;
export type MonitorDoc = HydratedDocument<MonitorAttributes>;
export const Monitor = model("Monitor", monitorSchema);

/* ------------------------------- Check ------------------------------ */

const checkSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    monitorId: {
      type: Schema.Types.ObjectId,
      ref: "Monitor",
      required: true,
      index: true
    },
    region: { type: String, required: true },
    checkedAt: { type: Date, default: Date.now, index: true },
    ok: { type: Boolean, required: true },
    statusCode: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    sslDaysRemaining: { type: Number, default: null },
    error: {
      code: { type: String, default: null },
      message: { type: String, default: null }
    }
  },
  { timestamps: false }
);

checkSchema.index({ monitorId: 1, checkedAt: -1 });
checkSchema.index(
  { checkedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 365 }
);

export type CheckAttributes = InferSchemaType<typeof checkSchema>;
export const Check = model("Check", checkSchema);

/* ----------------------------- DailyStat ---------------------------- */

const dailyStatSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    monitorId: {
      type: Schema.Types.ObjectId,
      ref: "Monitor",
      required: true,
      index: true
    },
    day: { type: Date, required: true, index: true },
    checks: { type: Number, default: 0 },
    failures: { type: Number, default: 0 },
    uptimePct: { type: Number, default: 100 },
    avgMs: { type: Number, default: 0 },
    p50Ms: { type: Number, default: 0 },
    p95Ms: { type: Number, default: 0 },
    p99Ms: { type: Number, default: 0 },
    status: {
      type: String,
      enum: STATUSES,
      default: "up"
    }
  },
  { timestamps: true }
);

dailyStatSchema.index({ monitorId: 1, day: 1 }, { unique: true });

export type DailyStatAttributes = InferSchemaType<typeof dailyStatSchema>;
export const DailyStat = model("DailyStat", dailyStatSchema);

/* ----------------------------- Incident ----------------------------- */

const incidentUpdateSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    text: { type: String, required: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    authorName: { type: String, default: "StackPulse" },
    type: { type: String, enum: ["auto", "manual"], default: "auto" }
  },
  { _id: true }
);

const incidentSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true
    },
    monitorId: {
      type: Schema.Types.ObjectId,
      ref: "Monitor",
      required: true,
      index: true
    },
    title: { type: String, required: true, trim: true },
    severity: { type: String, enum: SEVERITIES, default: "major" },
    status: {
      type: String,
      enum: ["ongoing", "resolved"],
      default: "ongoing",
      index: true
    },
    visibility: {
      type: String,
      enum: ["public", "internal"],
      default: "public"
    },
    startedAt: { type: Date, default: Date.now, index: true },
    resolvedAt: { type: Date, default: null },
    durationMin: { type: Number, default: null },
    cause: { type: String, default: "" },
    affectedRegions: { type: [String], default: [] },
    updates: { type: [incidentUpdateSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true }
);

incidentSchema.index({ workspaceId: 1, startedAt: -1 });
incidentSchema.index({ monitorId: 1, status: 1 });

export type IncidentAttributes = InferSchemaType<typeof incidentSchema>;
export type IncidentDoc = HydratedDocument<IncidentAttributes>;
export const Incident = model("Incident", incidentSchema);

/* --------------------------- Notification --------------------------- */

const notificationSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    type: {
      type: String,
      enum: ["down", "recovered", "ssl", "degraded", "billing"],
      required: true
    },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    href: { type: String, default: "/app" },
    readAt: { type: Date, default: null }
  },
  { timestamps: true }
);

notificationSchema.index({ workspaceId: 1, createdAt: -1 });

export type NotificationAttributes = InferSchemaType<
  typeof notificationSchema
>;
export const Notification = model("Notification", notificationSchema);

/* ---------------------------- StatusPage ---------------------------- */

const statusPageSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    slug: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    org: { type: String, required: true },
    customDomain: { type: String, default: null },
    isPublic: { type: Boolean, default: true },
    subscribersEnabled: { type: Boolean, default: true },
    theme: {
      accent: { type: String, default: "mint" },
      logoUrl: { type: String, default: null }
    }
  },
  { timestamps: true }
);

export type StatusPageAttributes = InferSchemaType<typeof statusPageSchema>;
export const StatusPage = model("StatusPage", statusPageSchema);

/* ----------------------------- Subscriber --------------------------- */

const subscriberSchema = new Schema(
  {
    statusPageId: {
      type: Schema.Types.ObjectId,
      ref: "StatusPage",
      required: true,
      index: true
    },
    email: { type: String, required: true, lowercase: true, trim: true },
    token: { type: String, required: true, index: true },
    confirmedAt: { type: Date, default: null },
    unsubscribedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

subscriberSchema.index({ statusPageId: 1, email: 1 }, { unique: true });

export type SubscriberAttributes = InferSchemaType<typeof subscriberSchema>;
export const Subscriber = model("Subscriber", subscriberSchema);

/* ------------------------------- Invite ----------------------------- */

const inviteSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: {
      type: String,
      enum: ["admin", "engineer", "viewer"],
      default: "engineer"
    },
    tokenHash: { type: String, required: true, unique: true, index: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["pending", "accepted", "revoked", "expired"],
      default: "pending",
      index: true
    },
    acceptedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    lastSentAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

inviteSchema.index({ workspaceId: 1, email: 1, status: 1 });

export type InviteAttributes = InferSchemaType<typeof inviteSchema>;
export const Invite = model("Invite", inviteSchema);

/* ------------------------------ API keys ---------------------------- */

const apiKeySchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true
    },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    prefix: { type: String, required: true },
    keyHash: { type: String, required: true, unique: true, index: true },
    scopes: {
      type: [String],
      enum: ["read", "write"],
      default: ["read"]
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

apiKeySchema.index({ workspaceId: 1, revokedAt: 1 });

export type ApiKeyAttributes = InferSchemaType<typeof apiKeySchema>;
export const ApiKey = model("ApiKey", apiKeySchema);

/* ------------------------------ Stripe ------------------------------ */

const stripeEventSchema = new Schema({
  stripeEventId: { type: String, required: true, unique: true, index: true },
  type: { type: String, required: true },
  processedAt: { type: Date, default: Date.now }
});

export const StripeEvent = model("StripeEvent", stripeEventSchema);

export type ObjectId = Types.ObjectId;
