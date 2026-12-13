# StackPulse ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â Backend

Express 5 + TypeScript + MongoDB (Mongoose) + Stripe + BullMQ/Redis.

This is the **backend repository** of StackPulse, an uptime and response-time monitoring SaaS. The web app lives in the companion repository:

- **Frontend:** [`stackpulse_frontend`](https://github.com/rehat2007/stackpulse_frontend)
- **Full build blueprint:** [`docs/PROJECT_BLUEPRINT.md`](docs/PROJECT_BLUEPRINT.md)

## Run

```powershell
# from the repository root
npm install
copy .env.example .env
npm run dev
```

API: <http://localhost:4000> Ãƒâ€šÃ‚Â· health: <http://localhost:4000/health>

The API boots even when MongoDB is unavailable and reports `"status": "degraded"`. That lets you start the frontend immediately; database-backed routes return `503 DB_UNAVAILABLE` until `MONGODB_URI` is reachable.

## Database

Use a local MongoDB or a free MongoDB Atlas cluster:

```bash
# local
MONGODB_URI=mongodb://127.0.0.1:27017/stackpulse

# Atlas
MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/stackpulse
```

Start local MongoDB and Redis from this repository:

```powershell
docker compose -f infra/docker-compose.yml up -d
```

Then seed the Atlas Labs demo:

```powershell
npm run seed
```

Demo login: `alex@atlas.dev` / `stackpulse-demo`.

## Worker

The checker probes monitors whose `nextCheckAt` is due, writes checks and opens/resolves incidents.

```powershell
# requires Redis
npm run worker
```

Set `REDIS_URL=redis://127.0.0.1:6379`. The worker scans every 15 seconds and uses a quorum of regions to decide whether a monitor is down.

## API surface

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/health` | Liveness + Mongo state |
| `POST` | `/api/v1/auth/register` | Creates user + workspace + default project |
| `POST` | `/api/v1/auth/login` | Sets `sp_at` / `sp_rt` httpOnly cookies |
| `POST` | `/api/v1/auth/refresh` | Rotates the session |
| `POST` | `/api/v1/auth/logout` | Clears cookies |
| `GET` | `/api/v1/auth/me` | User, workspace, role, usage |
| `GET/POST` | `/api/v1/projects` | List / create |
| `GET/PATCH/DELETE` | `/api/v1/projects/:id` | Detail / update / cascade delete |
| `GET/POST` | `/api/v1/monitors` | List with filters / create (plan limits) |
| `GET/PATCH/DELETE` | `/api/v1/monitors/:id` | Detail / update / delete |
| `POST` | `/api/v1/monitors/:id/pause` | Pause checks |
| `POST` | `/api/v1/monitors/:id/resume` | Resume checks |
| `POST` | `/api/v1/monitors/:id/check` | Run a probe now |
| `GET` | `/api/v1/monitors/:id/checks` | Raw checks |
| `GET` | `/api/v1/monitors/:id/uptime?days=90` | Daily rollups |
| `GET` | `/api/v1/monitors/:id/series?range=24h` | Chart buckets |
| `GET/POST` | `/api/v1/incidents` | List / report |
| `POST` | `/api/v1/incidents/:id/updates` | Timeline update |
| `POST` | `/api/v1/incidents/:id/resolve` | Resolve + recover monitor |
| `GET` | `/api/v1/stats` | Workspace KPIs |
| `GET` | `/api/v1/notifications` | In-app notifications |
| `POST` | `/api/v1/notifications/read-all` | Mark all read |
| `GET` | `/api/v1/status-pages/:slug` | Public status payload |
| `POST` | `/api/v1/status-pages/:slug/subscribe` | Double opt-in subscriber |
| `GET` | `/api/v1/billing` | Plan + limits |
| `POST` | `/api/v1/billing/checkout` | Stripe Checkout URL |
| `POST` | `/api/v1/billing/portal` | Stripe Customer Portal URL |
| `POST` | `/api/v1/billing/webhook` | Stripe webhook (raw body) |

All protected routes read the workspace from the session ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â never from the request body.

## Stripe

1. Create Pro and Team monthly prices in Stripe.
2. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM`.
3. Forward webhooks locally:

```powershell
stripe listen --forward-to localhost:4000/api/v1/billing/webhook
stripe trigger checkout.session.completed
```

Checkout returns a URL for the frontend to redirect to. Webhooks update the workspace plan and limits idempotently.

## Email

Set `RESEND_API_KEY` and `EMAIL_FROM` to send down/recovery alerts to the workspace owner. Without it, alerts are logged and in-app notifications still work.

## Structure

```
src/
  index.ts        HTTP server + graceful shutdown
  app.ts          middleware, health, webhook, routes
  env.ts          zod-validated environment
  db.ts           Mongo connection (degraded-mode aware)
  models/         Mongoose schemas + indexes
  routes/         auth, projects, monitors, incidents, stats, notifications, status, billing
  services/       auth, probe, incident state machine, alerts, billing
  middleware/     auth, role guards, errors, DB guard
  workers/        BullMQ checker
  seed.ts         Atlas Labs demo data
infra/
  docker-compose.yml   MongoDB + Redis
Dockerfile
```

## Scripts

```powershell
npm run dev        # API with tsx watch
npm run worker     # BullMQ checker
npm run typecheck  # tsc --noEmit
npm run build      # tsup bundle
npm start          # run dist/index.js
npm run seed       # seed demo data (requires Mongo)
```

## Repository setup

This repository is intentionally separate from the web app so the API and worker can deploy and scale independently.

- Default branch: `main`
- Package name: `stackpulse-backend`
- Remote: `https://github.com/rehat2007/stackpulse_backend.git`
- CI: `.github/workflows/ci.yml`
- Shared build blueprint: `docs/PROJECT_BLUEPRINT.md`
- Keep the plan/entitlement config in sync with `stackpulse_frontend/src/lib/plans.ts`.

### Push

```powershell
git add .
git commit -m "docs: document standalone StackPulse backend repository"
git push origin main
```
