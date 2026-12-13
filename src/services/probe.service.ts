import { request } from "undici";
import type { MonitorDoc } from "../models/index.js";

export interface ProbeResult {
  region: string;
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  sslDaysRemaining: number | null;
  error: { code: string; message: string } | null;
}

function classifyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/abort|timeout/i.test(message)) return "TIMEOUT";
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)) return "DNS";
  if (/ECONNREFUSED|ECONNRESET/i.test(message)) return "CONNECTION";
  if (/certificate|TLS|SSL/i.test(message)) return "TLS";
  return "NETWORK";
}

export async function probeUrl(
  monitor: Pick<
    MonitorDoc,
    "url" | "method" | "timeoutMs" | "expectedStatus" | "headers" | "body"
  >,
  region: string
): Promise<ProbeResult> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), monitor.timeoutMs);

  const headers: Record<string, string> = {
    "user-agent": "StackPulseBot/1.0 (+https://stackpulse.dev/bot)",
    "x-stackpulse-region": region
  };
  for (const header of monitor.headers ?? []) {
    if (header?.key) headers[header.key] = String(header.value ?? "");
  }

  try {
    const response = await request(monitor.url, {
      method: monitor.method,
      headers,
      body: monitor.method === "POST" ? (monitor.body ?? undefined) : undefined,
      signal: controller.signal,
      headersTimeout: monitor.timeoutMs,
      bodyTimeout: monitor.timeoutMs,
      maxRedirections: 5
    });

    // Drain the body so the connection can be reused.
    await response.body.text();

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    return {
      region,
      ok: (monitor.expectedStatus ?? [200]).includes(response.statusCode),
      statusCode: response.statusCode,
      latencyMs,
      sslDaysRemaining: null,
      error: null
    };
  } catch (error) {
    return {
      region,
      ok: false,
      statusCode: 0,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      sslDaysRemaining: null,
      error: {
        code: classifyError(error),
        message:
          error instanceof Error
            ? error.message.slice(0, 300)
            : "Probe failed"
      }
    };
  } finally {
    clearTimeout(timer);
  }
}
