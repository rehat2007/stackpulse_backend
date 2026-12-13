/**
 * Seeds the Atlas Labs demo workspace.
 * Requires a reachable MongoDB. Run: npm run seed
 */
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB } from "./db.js";
import { env } from "./env.js";
import { logger } from "./lib/logger.js";
import {
  Check,
  DailyStat,
  Incident,
  Membership,
  Monitor,
  Notification,
  Project,
  StatusPage,
  Subscriber,
  User,
  Workspace
} from "./models/index.js";

const MIN = 60_000;
const DAY = 86_400_000;
const now = Date.now();
const minutesAgo = (minutes: number) => new Date(now - minutes * MIN);
const daysAgo = (days: number) => new Date(now - days * DAY);

const PROJECTS = [
  { key: "atlas", name: "Atlas API", slug: "atlas-api", env: "production", color: "mint", desc: "Core platform API, auth and webhooks" },
  { key: "web", name: "Atlas Web", slug: "atlas-web", env: "production", color: "blue", desc: "Marketing site and customer dashboard" },
  { key: "pay", name: "Checkout", slug: "checkout", env: "production", color: "violet", desc: "Payments and subscription billing" },
  { key: "docs", name: "Docs", slug: "docs", env: "production", color: "amber", desc: "Public documentation and guides" },
  { key: "sandbox", name: "Sandbox", slug: "sandbox", env: "staging", color: "slate", desc: "Internal experiments and preview deploys" }
] as const;

const MONITORS = [
  { key: "health", project: "atlas", name: "API Health", url: "https://api.atlas.dev/health", method: "GET", interval: 60, status: "up", uptime: 99.99, avg: 138, p95: 221, ssl: 74 },
  { key: "auth", project: "atlas", name: "Auth Service", url: "https://auth.atlas.dev/health", method: "GET", interval: 60, status: "up", uptime: 99.97, avg: 172, p95: 260, ssl: 61 },
  { key: "graphql", project: "atlas", name: "GraphQL API", url: "https://api.atlas.dev/graphql", method: "POST", interval: 60, status: "degraded", uptime: 98.42, avg: 684, p95: 1240, ssl: 74 },
  { key: "hooks", project: "atlas", name: "Webhook Relay", url: "https://hooks.atlas.dev/ping", method: "GET", interval: 300, status: "up", uptime: 100, avg: 94, p95: 148, ssl: 120 },
  { key: "www", project: "web", name: "Marketing Site", url: "https://atlas.dev", method: "GET", interval: 300, status: "up", uptime: 100, avg: 118, p95: 190, ssl: 88 },
  { key: "app", project: "web", name: "App Dashboard", url: "https://app.atlas.dev", method: "GET", interval: 60, status: "up", uptime: 99.98, avg: 206, p95: 340, ssl: 88 },
  { key: "cdn", project: "web", name: "CDN Assets", url: "https://cdn.atlas.dev/ping", method: "GET", interval: 60, status: "down", uptime: 96.71, avg: 812, p95: 2400, ssl: 41 },
  { key: "checkout", project: "pay", name: "Checkout API", url: "https://pay.atlas.dev/health", method: "GET", interval: 60, status: "up", uptime: 99.99, avg: 184, p95: 290, ssl: 33 },
  { key: "billing", project: "pay", name: "Billing Webhooks", url: "https://pay.atlas.dev/hooks", method: "POST", interval: 300, status: "degraded", uptime: 99.24, avg: 438, p95: 890, ssl: 33 },
  { key: "docsmon", project: "docs", name: "Documentation", url: "https://docs.atlas.dev", method: "GET", interval: 300, status: "up", uptime: 100, avg: 86, p95: 140, ssl: 21 },
  { key: "sandboxmon", project: "sandbox", name: "Sandbox API", url: "https://sandbox.atlas.dev/health", method: "GET", interval: 300, status: "paused", uptime: 99.52, avg: 410, p95: 720, ssl: 55 },
  { key: "preview", project: "sandbox", name: "Preview Deploys", url: "https://preview.atlas.dev", method: "GET", interval: 300, status: "up", uptime: 99.81, avg: 326, p95: 610, ssl: 12 }
] as const;

const INCIDENTS = [
  {
    key: "inc_cdn",
    monitor: "cdn",
    title: "CDN assets returning 522 errors",
    severity: "major",
    status: "ongoing",
    startedAt: minutesAgo(18),
    resolvedAt: null,
    durationMin: null,
    cause: "Origin DNS resolution failure at the edge provider. Static assets are failing in all regions.",
    updates: [
      { at: minutesAgo(18), text: "Automated checks failed in 3 regions — HTTP 522 returned by the edge.", author: "StackPulse" },
      { at: minutesAgo(14), text: "Escalated to on-call. Investigating origin DNS resolution and edge routing.", author: "Alex Rivera" },
      { at: minutesAgo(6), text: "Origin DNS record updated and propagating. Monitoring recovery across regions.", author: "Alex Rivera" }
    ]
  },
  {
    key: "inc_graphql",
    monitor: "graphql",
    title: "GraphQL response times above threshold",
    severity: "minor",
    status: "resolved",
    startedAt: minutesAgo(222),
    resolvedAt: minutesAgo(180),
    durationMin: 42,
    cause: "Connection pool exhaustion after a traffic surge from a retry storm.",
    updates: [
      { at: minutesAgo(222), text: "P95 latency crossed 1,200 ms for 5 consecutive checks.", author: "StackPulse" },
      { at: minutesAgo(205), text: "Raised connection pool limit and capped client retries.", author: "Alex Rivera" },
      { at: minutesAgo(180), text: "Response times back to baseline for 10 minutes. Incident resolved.", author: "Alex Rivera" }
    ]
  },
  {
    key: "inc_checkout",
    monitor: "checkout",
    title: "Checkout API returning 503s",
    severity: "critical",
    status: "resolved",
    startedAt: minutesAgo(2890),
    resolvedAt: minutesAgo(2881),
    durationMin: 9,
    cause: "Bad deploy removed a required environment variable. Rolled back to the previous release.",
    updates: [
      { at: minutesAgo(2890), text: "5xx rate above 20% on /health. Paged on-call.", author: "StackPulse" },
      { at: minutesAgo(2884), text: "Deploy #1842 suspected. Rollback started.", author: "Priya Shah" },
      { at: minutesAgo(2881), text: "Rollback complete. Error rate at 0%. Incident resolved.", author: "Priya Shah" }
    ]
  },
  {
    key: "inc_www",
    monitor: "www",
    title: "Marketing site slow from us-west-2",
    severity: "minor",
    status: "resolved",
    startedAt: minutesAgo(7200),
    resolvedAt: minutesAgo(7179),
    durationMin: 21,
    cause: "Edge cache purge caused a cold cache stampede on the origin.",
    updates: [
      { at: minutesAgo(7200), text: "TTFB above 2.5 s for checks from the US West region.", author: "StackPulse" },
      { at: minutesAgo(7179), text: "Cache warmed and latency normalized. Incident resolved.", author: "Alex Rivera" }
    ]
  },
  {
    key: "inc_auth",
    monitor: "auth",
    title: "Login failures for OAuth sessions",
    severity: "critical",
    status: "resolved",
    startedAt: daysAgo(9),
    resolvedAt: new Date(now - 9 * DAY + 34 * MIN),
    durationMin: 34,
    cause: "Expired signing key was not rotated after the scheduled maintenance window.",
    updates: [
      { at: daysAgo(9), text: "Auth health check failing with 500 responses in 2 regions.", author: "StackPulse" },
      { at: daysAgo(9), text: "Rotated signing keys and invalidated stale sessions.", author: "Sam Okafor" },
      { at: daysAgo(9), text: "All regions healthy. Incident resolved.", author: "Sam Okafor" }
    ]
  },
  {
    key: "inc_docs",
    monitor: "docsmon",
    title: "Documentation certificate renewal failed",
    severity: "minor",
    status: "resolved",
    startedAt: daysAgo(14),
    resolvedAt: new Date(now - 14 * DAY + 12 * MIN),
    durationMin: 12,
    cause: "ACME challenge blocked by a stale DNS TXT record. Certificate reissued manually.",
    updates: [
      { at: daysAgo(14), text: "SSL handshake failed on docs.atlas.dev. Certificate expired.", author: "StackPulse" },
      { at: daysAgo(14), text: "Cleared stale TXT record and reissued certificate via ACME.", author: "Priya Shah" },
      { at: daysAgo(14), text: "HTTPS restored in all regions. Incident resolved.", author: "Priya Shah" }
    ]
  }
] as const;

function seededRandom(seed: string) {
  let value = 2_166_136_261;
  for (let index = 0; index < seed.length; index++) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 16_777_619);
  }
  return () => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
    return value / 4_294_967_296;
  };
}

async function seed() {
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to seed in production");
  }

  await connectDB();

  logger.info("Clearing demo collections");
  await Promise.all([
    User.deleteMany({}),
    Workspace.deleteMany({}),
    Membership.deleteMany({}),
    Project.deleteMany({}),
    Monitor.deleteMany({}),
    Check.deleteMany({}),
    DailyStat.deleteMany({}),
    Incident.deleteMany({}),
    Notification.deleteMany({}),
    StatusPage.deleteMany({}),
    Subscriber.deleteMany({})
  ]);

  const passwordHash = await bcrypt.hash("stackpulse-demo", 12);
  const user = await User.create({
    email: "alex@atlas.dev",
    name: "Alex Rivera",
    passwordHash,
    emailVerifiedAt: new Date()
  });

  const workspace = await Workspace.create({
    name: "Atlas Labs",
    slug: "atlas-labs",
    plan: "pro",
    ownerId: user._id,
    timezone: "America/Los_Angeles",
    limits: {
      monitors: 25,
      minIntervalSec: 30,
      historyDays: 90,
      seats: 5
    },
    subscriptionStatus: "active",
    currentPeriodEnd: daysAgo(-30),
    isDemo: true
  });

  await Membership.create({
    workspaceId: workspace._id,
    userId: user._id,
    role: "owner"
  });

  const projectMap = new Map<string, string>();
  for (const project of PROJECTS) {
    const created = await Project.create({
      workspaceId: workspace._id,
      name: project.name,
      slug: project.slug,
      environment: project.env,
      color: project.color,
      description: project.desc,
      createdBy: user._id
    });
    projectMap.set(project.key, String(created._id));
  }

  const monitorMap = new Map<string, { id: string; projectId: string }>();
  for (const monitor of MONITORS) {
    const projectId = projectMap.get(monitor.project);
    if (!projectId) continue;

    const created = await Monitor.create({
      workspaceId: workspace._id,
      projectId,
      name: monitor.name,
      url: monitor.url,
      method: monitor.method,
      intervalSec: monitor.interval,
      status: monitor.status,
      uptime30d: monitor.uptime,
      avgMs: monitor.avg,
      p95Ms: monitor.p95,
      sslDaysRemaining: monitor.ssl,
      regions: ["us-east-1", "us-west-2", "eu-west-1"],
      isPaused: monitor.status === "paused",
      lastCheckAt: minutesAgo(1),
      nextCheckAt: monitor.status === "paused" ? undefined : new Date(),
      createdAt: daysAgo(120),
      createdBy: user._id
    });
    monitorMap.set(monitor.key, { id: String(created._id), projectId });

    // 90 days of daily rollups for the uptime bars.
    const random = seededRandom(monitor.key);
    const days = [];
    for (let offset = 89; offset >= 0; offset--) {
      const day = new Date(now - offset * DAY);
      day.setUTCHours(0, 0, 0, 0);
      const roll = random();
      const status =
        offset === 0
          ? monitor.status
          : roll < 0.015
            ? "down"
            : roll < 0.05
              ? "degraded"
              : "up";
      const uptimePct =
        status === "down"
          ? Math.round(random() * 80)
          : status === "degraded"
            ? 95 + Math.round(random() * 4)
            : 99.8 + random() * 0.2;
      days.push({
        workspaceId: workspace._id,
        monitorId: created._id,
        day,
        checks: Math.round(86_400 / monitor.interval) || 1,
        failures: status === "down" ? 100 : status === "degraded" ? 8 : 0,
        uptimePct: Math.min(100, Math.round(uptimePct * 100) / 100),
        avgMs: monitor.avg,
        p50Ms: Math.round(monitor.avg * 0.86),
        p95Ms: monitor.p95,
        p99Ms: Math.round(monitor.p95 * 1.3),
        status
      });
    }
    await DailyStat.insertMany(days);
  }

  for (const incident of INCIDENTS) {
    const monitor = monitorMap.get(incident.monitor);
    if (!monitor) continue;
    await Incident.create({
      workspaceId: workspace._id,
      projectId: monitor.projectId,
      monitorId: monitor.id,
      title: incident.title,
      severity: incident.severity,
      status: incident.status,
      visibility: "public",
      startedAt: incident.startedAt,
      resolvedAt: incident.resolvedAt ?? undefined,
      durationMin: incident.durationMin,
      cause: incident.cause,
      affectedRegions:
        incident.key === "inc_cdn"
          ? ["us-east-1", "us-west-2", "eu-west-1"]
          : ["us-east-1"],
      updates: incident.updates.map((update) => ({
        at: update.at,
        text: update.text,
        authorName: update.author,
        type: update.author === "StackPulse" ? "auto" : "manual"
      })),
      createdBy: user._id
    });
  }

  await Notification.create([
    {
      workspaceId: workspace._id,
      type: "down",
      title: "CDN Assets is down",
      body: "HTTP 522 · us-east-1, eu-west-1, ap-south-1",
      href: "/app/incidents",
      createdAt: minutesAgo(18)
    },
    {
      workspaceId: workspace._id,
      type: "recovered",
      title: "GraphQL API recovered",
      body: "Response time back under 300 ms after 42 minutes",
      href: "/app/incidents",
      createdAt: minutesAgo(180)
    },
    {
      workspaceId: workspace._id,
      type: "ssl",
      title: "SSL expiring soon",
      body: "Preview Deploys certificate expires in 12 days",
      href: "/app/monitors",
      createdAt: minutesAgo(1440)
    },
    {
      workspaceId: workspace._id,
      type: "degraded",
      title: "Billing Webhooks degraded",
      body: "P95 latency above 800 ms for 3 checks",
      href: "/app/monitors",
      createdAt: minutesAgo(2600)
    }
  ]);

  const statusPage = await StatusPage.create({
    workspaceId: workspace._id,
    slug: "atlas-labs",
    name: "Atlas Labs Status",
    org: "Atlas Labs",
    isPublic: true,
    subscribersEnabled: true
  });

  await Subscriber.create([
    {
      statusPageId: statusPage._id,
      email: "maya@northwind.dev",
      token: "demo-subscriber-1",
      confirmedAt: daysAgo(20)
    },
    {
      statusPageId: statusPage._id,
      email: "ops@northwind.dev",
      token: "demo-subscriber-2",
      confirmedAt: daysAgo(12)
    }
  ]);

  logger.info("Seed complete");
  console.log(`
  StackPulse demo seeded
  ----------------------
  Login:      alex@atlas.dev
  Password:   stackpulse-demo
  Workspace:  Atlas Labs (Pro)
  Projects:   ${PROJECTS.length}
  Monitors:   ${MONITORS.length}
  Status:     /status/atlas-labs
  `);

  await disconnectDB();
}

seed().catch(async (error) => {
  logger.error({ error }, "Seed failed");
  await disconnectDB().catch(() => undefined);
  process.exit(1);
});
