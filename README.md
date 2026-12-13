# StackPulse — Backend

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

API: <http://localhost:4000> · health: <http://localhost:4000/health>

The API boots even when MongoDB is unavailable and reports `"status": "degraded"`. That lets you start the frontend immediately; database-backed routes return `503 DB_UNAVAILABLE` until `MONGODB_URI` is reachable.

## Database

### Option A — no Docker, no MongoDB install

```powershell
npm run dev:db
```

This starts an in-memory MongoDB on `127.0.0.1:27017` using the Node-managed `mongodb-memory-server` binary. Keep the terminal open, then run:

```powershell
npm run seed
npm run dev
```

Data is ephemeral; re-run `npm run seed` after restarting `dev:db`.

### Option B — local MongoDB / Atlas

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
| `GET` | `/api/v1/team` | Members, pending invites, seat usage |
| `POST` | `/api/v1/team/invites` | Invite by email + role |
| `POST` | `/api/v1/team/invites/:id/resend` | Rotate and resend invite |
| `DELETE` | `/api/v1/team/invites/:id` | Revoke invite |
| `PATCH` | `/api/v1/team/members/:userId` | Change member role |
| `DELETE` | `/api/v1/team/members/:userId` | Remove member |
| `POST` | `/api/v1/team/accept` | Accept invite token, rotate session |
| `GET/POST` | `/api/v1/api-keys` | List/create scoped API keys |
| `DELETE` | `/api/v1/api-keys/:id` | Revoke API key |
| `GET` | `/api/v1/settings` | Workspace notification settings |
| `PATCH` | `/api/v1/settings/notifications` | Update alert preferences |
| `GET` | `/api/v1/stats/series?range=24h` | Workspace response-time buckets |

All protected routes read the workspace from the session — never from the request body.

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

Set `RESEND_API_KEY` and `EMAIL_FROM` to send down/recovery alerts and team invitations. Without it, alerts and invites are logged in the API and the invite accept URL is returned in development.

## Team and API keys

- Invites are hashed (SHA-256), expire after seven days and are single-use.
- Roles are `owner`, `admin`, `engineer` and `viewer`; the owner cannot be changed or removed.
- The invite link is `${WEB_ORIGIN}/join/:token`; the frontend handles login, acceptance and session rotation.
- API keys are generated once, stored hashed and scoped to `read` or `write`. They are intended for script/integration access; the management UI is in Settings → API keys.

## Tests

```powershell
npm test
```

- `tests/probe.test.ts` covers HTTP probing, status-code handling and timeout classification.
- `tests/api.test.ts` boots the real Express app against `mongodb-memory-server` and covers registration, cookies, projects, monitor plan limits, stats, serialized history and notifications.
- The integration suite is skipped on Windows when the MongoDB binary requires the VC++ runtime; it runs on Linux CI.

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
npm test           # unit + HTTP integration tests
npm run build      # tsup bundle
npm start          # run dist/index.js
npm run seed       # seed demo data (requires Mongo)
```

## Repository setup

This repository is intentionally separate from the web app so the API and worker can deploy and scale independently.

- Default branch: `main`
- Repository: `stackpulse_backend`
- Package name: `stackpulse-backend`
- Remote: `https://github.com/rehat2007/stackpulse_backend.git`
- CI: `.github/workflows/ci.yml`
- Shared build blueprint: `docs/PROJECT_BLUEPRINT.md`
- Keep the plan/entitlement config in sync with `stackpulse_frontend/src/lib/plans.ts`.
- Deployment: `docs/DEPLOYMENT.md` and `render.yaml` (API + worker).

### Push

The repository is committed and connected to `origin`.

```powershell
git push origin main
```
