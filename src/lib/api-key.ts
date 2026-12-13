import crypto from "node:crypto";

export function hashApiKey(raw: string) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function generateApiKey() {
  const raw = `sp_live_${crypto.randomBytes(24).toString("base64url")}`;
  return {
    raw,
    prefix: raw.slice(0, 14),
    hash: hashApiKey(raw)
  };
}
