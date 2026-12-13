import Stripe from "stripe";
import { env } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { limitsFor, type PlanKey } from "../lib/plans.js";
import { Workspace } from "../models/index.js";

let stripe: Stripe | null = null;

export function getStripe() {
  if (!env.STRIPE_SECRET_KEY) {
    throw new ApiError(
      501,
      "STRIPE_NOT_CONFIGURED",
      "Set STRIPE_SECRET_KEY to enable billing."
    );
  }
  stripe ??= new Stripe(env.STRIPE_SECRET_KEY);
  return stripe;
}

export async function applyPlan(
  workspaceId: string,
  plan: PlanKey,
  extra: Record<string, unknown> = {}
) {
  return Workspace.findByIdAndUpdate(
    workspaceId,
    {
      $set: {
        plan,
        limits: limitsFor(plan),
        ...extra
      }
    },
    { new: true }
  );
}

export function priceIdFor(plan: "pro" | "team") {
  const price = plan === "pro" ? env.STRIPE_PRICE_PRO : env.STRIPE_PRICE_TEAM;
  if (!price) {
    throw new ApiError(
      501,
      "STRIPE_PRICE_MISSING",
      `Set STRIPE_PRICE_${plan.toUpperCase()} to enable ${plan} checkout.`
    );
  }
  return price;
}
