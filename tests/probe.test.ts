import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { probeUrl } from "../src/services/probe.service";
import { limitsFor, PLANS } from "../src/lib/plans";

let server: http.Server;
let baseUrl = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/slow") {
      setTimeout(() => {
        res.writeHead(200);
        res.end("slow");
      }, 250);
      return;
    }
    if (req.url === "/500") {
      res.writeHead(500);
      res.end("boom");
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function monitor(url: string, timeoutMs = 1000) {
  return {
    url,
    method: "GET",
    timeoutMs,
    expectedStatus: [200],
    headers: [],
    body: null
  } as never;
}

describe("probeUrl", () => {
  it("records a successful status and latency", async () => {
    const result = await probeUrl(monitor(`${baseUrl}/`), "us-east-1");
    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(result.latencyMs).toBeGreaterThan(0);
    expect(result.region).toBe("us-east-1");
  });

  it("marks unexpected status codes as failed", async () => {
    const result = await probeUrl(monitor(`${baseUrl}/500`), "eu-west-1");
    expect(result.ok).toBe(false);
    expect(result.statusCode).toBe(500);
    expect(result.error).toBeNull();
  });

  it("classifies a timeout", async () => {
    const result = await probeUrl(monitor(`${baseUrl}/slow`, 50), "us-west-2");
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("TIMEOUT");
    expect(result.statusCode).toBe(0);
  });
});

describe("plan limits", () => {
  it("exposes the documented Free/Pro/Team limits", () => {
    expect(limitsFor("free").monitors).toBe(10);
    expect(limitsFor("pro").minIntervalSec).toBe(30);
    expect(limitsFor("team").historyDays).toBe(365);
    expect(PLANS.free.price).toBe(0);
  });
});
