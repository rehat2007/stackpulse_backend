import { Router, type Request, type Response } from "express";
import type Stripe from "stripe";
import { z } from "zod";
import { env } from "../env.js";
import { ApiError } from "../lib/api-error.js";
import { logger } from "../lib/logger.js";
import { planForPrice, limitsFor, type PlanKey } from "../lib/plans.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requireDB } from "../middleware/error.js";
import {
  Notification,
  StripeEvent,
  User,
  Workspace
} from "../models/index.js";
import {
  applyPlan,
  getStripe,
  priceIdFor
} from "../services/billing.service.js";

export const billingRouter = Router();
billingRouter.use(requireDB, requireAuth, requireRole("owner", "admin"));

const checkoutSchema = z.object({
  plan: z.enum(["pro", "team"])
});

billingRouter.get("/", async (req, res) => {
  const workspace = await Workspace.findById(req.auth!.workspaceId).lean();
  if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

  res.json({
    data: {
      plan: workspace.plan,
      status: workspace.subscriptionStatus,
      currentPeriodEnd: workspace.currentPeriodEnd,
      cancelAtPeriodEnd: workspace.cancelAtPeriodEnd,
      limits: workspace.limits,
      hasCustomer: Boolean(workspace.stripeCustomerId)
    }
  });
});

billingRouter.post("/checkout", async (req, res) => {
  const input = checkoutSchema.parse(req.body);
  const stripe = getStripe();

  const workspace = await Workspace.findById(req.auth!.workspaceId);
  if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");

  const owner = await User.findById(workspace.ownerId).lean();

  let customerId = workspace.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: owner?.email,
      name: workspace.name,
      metadata: { workspaceId: String(workspace._id) }
    });
    customerId = customer.id;
    workspace.stripeCustomerId = customerId;
    await workspace.save();
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    client_reference_id: String(workspace._id),
    line_items: [{ price: priceIdFor(input.plan), quantity: 1 }],
    subscription_data: {
      trial_period_days: 14,
      metadata: { workspaceId: String(workspace._id), plan: input.plan }
    },
    metadata: { workspaceId: String(workspace._id), plan: input.plan },
    allow_promotion_codes: true,
    success_url: `${env.WEB_ORIGIN}/app/settings?tab=billing&checkout=success`,
    cancel_url: `${env.WEB_ORIGIN}/app/settings?tab=billing&checkout=cancelled`
  });

  res.json({ data: { url: session.url } });
});

billingRouter.post("/portal", async (req, res) => {
  const stripe = getStripe();
  const workspace = await Workspace.findById(req.auth!.workspaceId).lean();
  if (!workspace) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");
  if (!workspace.stripeCustomerId) {
    throw new ApiError(400, "NO_CUSTOMER", "Start a subscription before opening the portal");
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: workspace.stripeCustomerId,
    return_url: `${env.WEB_ORIGIN}/app/settings?tab=billing`
  });

  res.json({ data: { url: session.url } });
});

/**
 * Mounted in app.ts with express.raw() BEFORE express.json().
 */
export async function stripeWebhookHandler(req: Request, res: Response) {
  const stripe = getStripe();
  if (!env.STRIPE_WEBHOOK_SECRET) {
    throw new ApiError(
      503,
      "WEBHOOK_NOT_CONFIGURED",
      "Set STRIPE_WEBHOOK_SECRET to accept webhooks"
    );
  }

  const signature = req.headers["stripe-signature"];
  if (!signature || typeof signature !== "string") {
    throw new ApiError(400, "NO_SIGNATURE", "Missing Stripe signature");
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body as Buffer,
      signature,
      env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    logger.warn({ error }, "Invalid Stripe signature");
    res.status(400).json({ error: { code: "INVALID_SIGNATURE", message: "Invalid signature" } });
    return;
  }

  const duplicate = await StripeEvent.findOne({ stripeEventId: event.id }).lean();
  if (duplicate) {
    res.json({ received: true, duplicate: true });
    return;
  }

  try {
    await StripeEvent.create({ stripeEventId: event.id, type: event.type });
    await handleStripeEvent(event);
    res.json({ received: true });
  } catch (error) {
    logger.error({ error, eventId: event.id }, "Stripe webhook failed");
    // Remove the marker so Stripe can retry the event.
    await StripeEvent.deleteOne({ stripeEventId: event.id });
    throw error;
  }
}

async function handleStripeEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const workspaceId =
        session.client_reference_id ?? session.metadata?.workspaceId;
      const plan = (session.metadata?.plan ?? "pro") as PlanKey;
      if (!workspaceId) return;

      await applyPlan(workspaceId, plan, {
        stripeCustomerId:
          typeof session.customer === "string"
            ? session.customer
            : session.customer?.id,
        stripeSubscriptionId:
          typeof session.subscription === "string"
            ? session.subscription
            : session.subscription?.id,
        subscriptionStatus: "active"
      });
      return;
    }

    case "customer.subscription.updated": {
      const subscription = event.data.object as Stripe.Subscription;
      const workspace = await Workspace.findOne({
        $or: [
          { stripeSubscriptionId: subscription.id },
          {
            stripeCustomerId:
              typeof subscription.customer === "string"
                ? subscription.customer
                : subscription.customer.id
          }
        ]
      });
      if (!workspace) return;

      const priceId = subscription.items.data[0]?.price.id;
      const plan = planForPrice(priceId);
      const periodEnd =
        (subscription as unknown as { current_period_end?: number })
          .current_period_end ??
        subscription.items.data[0]?.current_period_end;

      await Workspace.findByIdAndUpdate(workspace._id, {
        $set: {
          ...(plan ? { plan, limits: limitsFor(plan) } : {}),
          stripeSubscriptionId: subscription.id,
          subscriptionStatus: subscription.status,
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
          currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null
        }
      });
      return;
    }

    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      const workspaceId = subscription.metadata?.workspaceId;

      if (workspaceId) {
        await applyPlan(workspaceId, "free", {
          stripeSubscriptionId: null,
          subscriptionStatus: "canceled",
          cancelAtPeriodEnd: false
        });
      } else {
        await Workspace.updateOne(
          { stripeSubscriptionId: subscription.id },
          {
            $set: {
              plan: "free",
              stripeSubscriptionId: null,
              subscriptionStatus: "canceled",
              limits: limitsFor("free")
            }
          }
        );
      }
      return;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId =
        typeof invoice.customer === "string"
          ? invoice.customer
          : invoice.customer?.id;
      if (!customerId) return;
      const workspace = await Workspace.findOne({
        stripeCustomerId: customerId
      }).lean();
      if (!workspace) return;

      await Notification.create({
        workspaceId: workspace._id,
        type: "billing",
        title: "Payment failed",
        body: "Update your payment method to keep monitoring active.",
        href: "/app/settings?tab=billing"
      });
      return;
    }

    default:
      logger.info({ type: event.type }, "Unhandled Stripe event");
  }
}
