/**
 * Full HTTP integration tests run on Linux CI with mongodb-memory-server.
 * Skipped on Windows where the MongoDB binary may require the VC++ runtime.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import type { Express } from "express";

const suite = process.platform === "win32" ? describe.skip : describe;

suite("StackPulse API", () => {
  let mongo: MongoMemoryServer;
  let app: Express;
  let disconnect: () => Promise<void>;
  let cookies = "";
  let workspaceId = "";
  let projectId = "";
  let monitorId = "";

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.NODE_ENV = "test";
    process.env.MONGODB_URI = mongo.getUri("stackpulse_test");
    process.env.JWT_ACCESS_SECRET = "integration-access-secret-123456789";
    process.env.JWT_REFRESH_SECRET = "integration-refresh-secret-123456789";
    process.env.WEB_ORIGIN = "http://localhost:3000";

    const db = await import("../src/db");
    disconnect = db.disconnectDB;
    await db.connectDB();
    const { createApp } = await import("../src/app");
    app = createApp();
  }, 60_000);

  afterAll(async () => {
    if (disconnect) await disconnect();
    if (mongo) await mongo.stop();
  });

  it("reports health", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty("status");
  });

  it("registers a user, workspace and default project", async () => {
    const response = await request(app).post("/api/v1/auth/register").send({
      name: "Integration Tester",
      email: "integration@stackpulse.test",
      password: "stackpulse-demo",
      workspaceName: "Integration Labs"
    });

    expect(response.status).toBe(201);
    const setCookies = (response.headers["set-cookie"] ?? []) as string[];
    cookies = setCookies.map((cookie) => cookie.split(";")[0]).join("; ");
    expect(cookies).toContain("sp_at=");
    expect(cookies).toContain("sp_rt=");

    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookies);
    expect(me.status).toBe(200);
    workspaceId = String(me.body.data.workspace._id ?? me.body.data.workspace.id);
    expect(workspaceId).toBeTruthy();
  });

  it("returns a default project", async () => {
    const response = await request(app)
      .get("/api/v1/projects")
      .set("Cookie", cookies);
    expect(response.status).toBe(200);
    expect(response.body.data.length).toBe(1);
    projectId = response.body.data[0].id;
    expect(projectId).toBeTruthy();
  });

  it("creates a monitor within Free plan limits", async () => {
    const response = await request(app)
      .post("/api/v1/monitors")
      .set("Cookie", cookies)
      .send({
        projectId,
        name: "Integration monitor",
        url: "https://example.com",
        intervalSec: 300
      });

    expect(response.status).toBe(201);
    monitorId = String(response.body.data.id ?? response.body.data._id);
    expect(response.body.data.workspaceId).toBeTruthy();
  });

  it("rejects a 60-second interval on Free", async () => {
    const response = await request(app)
      .post("/api/v1/monitors")
      .set("Cookie", cookies)
      .send({
        projectId,
        name: "Too fast",
        url: "https://example.com",
        intervalSec: 60
      });

    expect(response.status).toBe(402);
    expect(response.body.error.code).toBe("PLAN_LIMIT");
  });

  it("returns live stats and serialized monitor history", async () => {
    const [stats, monitors] = await Promise.all([
      request(app).get("/api/v1/stats").set("Cookie", cookies),
      request(app).get("/api/v1/monitors").set("Cookie", cookies)
    ]);

    expect(stats.status).toBe(200);
    expect(stats.body.data.total).toBe(1);
    expect(monitors.status).toBe(200);
    expect(monitors.body.data[0].id).toBe(monitorId);
    expect(Array.isArray(monitors.body.data[0].days)).toBe(true);
    expect(Array.isArray(monitors.body.data[0].spark)).toBe(true);
  });

  it("marks notifications read", async () => {
    const response = await request(app)
      .post("/api/v1/notifications/read-all")
      .set("Cookie", cookies);
    expect(response.status).toBe(200);
    expect(response.body.data.ok).toBe(true);
  });

  it("rejects unauthenticated access", async () => {
    const response = await request(app).get("/api/v1/projects");
    expect(response.status).toBe(401);
  });
});
