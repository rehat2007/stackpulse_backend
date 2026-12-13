import "dotenv/config";
import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),

  MONGODB_URI: z
    .string()
    .default("mongodb://127.0.0.1:27017/stackpulse"),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),

  JWT_ACCESS_SECRET: z
    .string()
    .min(16)
    .default("dev-access-secret-change-me-please"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16)
    .default("dev-refresh-secret-change-me-please"),
  COOKIE_DOMAIN: z.string().optional(),

  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_PRO: z.string().optional(),
  STRIPE_PRICE_TEAM: z.string().optional(),

  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("StackPulse <alerts@stackpulse.dev>"),

  ENABLE_WORKER: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  PROBE_CONCURRENCY: z.coerce.number().default(10),
  REGION_ID: z.string().default("us-east-1"),
  LOG_LEVEL: z.string().default("info")
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  // Fail fast: a misconfigured API should never boot silently.
  console.error("Invalid environment:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
