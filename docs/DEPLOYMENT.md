# Deploying StackPulse Backend

The API and probe worker are the same image with different commands.

## Render blueprint

`render.yaml` defines:

- `stackpulse-api` — web service, health check `/health`
- `stackpulse-worker` — worker command `node dist/workers/checker.js`

Fill the `sync: false` variables in the Render dashboard. Generate JWT secrets in Render or with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## Required production env

```env
NODE_ENV=production
PORT=4000
WEB_ORIGIN=https://app.stackpulse.dev
APP_URL=https://app.stackpulse.dev
MONGODB_URI=mongodb+srv://...
REDIS_URL=rediss://...
JWT_ACCESS_SECRET=...
JWT_REFRESH_SECRET=...
COOKIE_DOMAIN=.stackpulse.dev
RESEND_API_KEY=...
EMAIL_FROM=StackPulse <alerts@stackpulse.dev>
STRIPE_SECRET_KEY=...
STRIPE_WEBHOOK_SECRET=...
STRIPE_PRICE_PRO=...
STRIPE_PRICE_TEAM=...
LOG_LEVEL=info
```

## Worker

Deploy at least one worker. It scans every 15 seconds and probes due monitors. Set `REGION_ID` per worker, e.g. `us-east-1`, `eu-west-1`. BullMQ/Redis coordinates jobs and retries.

## Mongo indexes

Run a controlled index sync on deploy:

```bash
node -e "import('./dist/index.js')" # use your migration runner in production
```

Until a migration runner exists, create indexes in Atlas or run `syncIndexes()` from a one-off job. Do not call it on every request.

## Stripe webhook

Point Stripe to:

```text
https://api.stackpulse.dev/api/v1/billing/webhook
```

Then subscribe to `checkout.session.completed`, `customer.subscription.*`, `invoice.paid`, and `invoice.payment_failed`.

## Health and operations

- `GET /health` returns API, DB and process state.
- Ship logs with `LOG_LEVEL=info` (pino JSON).
- Add Sentry and uptime monitoring before launch.
- Backups: enable Atlas continuous backups and test a restore.
- Scale the API horizontally only after moving SSE/BullMQ coordination to Redis (the worker already uses Redis).
