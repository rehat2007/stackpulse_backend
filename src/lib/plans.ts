export const PLANS = {
  free: {
    name: "Free",
    price: 0,
    monitors: 10,
    minIntervalSec: 300,
    historyDays: 7,
    seats: 1,
    statusPages: 1
  },
  pro: {
    name: "Pro",
    price: 29,
    monitors: 25,
    minIntervalSec: 30,
    historyDays: 90,
    seats: 5,
    statusPages: 1
  },
  team: {
    name: "Team",
    price: 79,
    monitors: Number.POSITIVE_INFINITY,
    minIntervalSec: 15,
    historyDays: 365,
    seats: Number.POSITIVE_INFINITY,
    statusPages: 5
  }
} as const;

export type PlanKey = keyof typeof PLANS;

export function limitsFor(plan: PlanKey) {
  const config = PLANS[plan];
  return {
    monitors: config.monitors,
    minIntervalSec: config.minIntervalSec,
    historyDays: config.historyDays,
    seats: config.seats
  };
}

export function planForPrice(priceId: string | undefined) {
  if (!priceId) return null;
  if (priceId === process.env.STRIPE_PRICE_TEAM) return "team" as const;
  if (priceId === process.env.STRIPE_PRICE_PRO) return "pro" as const;
  return null;
}
