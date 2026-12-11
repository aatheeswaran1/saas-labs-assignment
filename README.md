# Live call center dashboard

Ingests signed telephony webhooks, derives call and agent state from the stored events, serves
`GET /api/stats`, and pushes a live dashboard to the browser over Server-Sent Events.

- **Live dashboard:** https://call-center-dashboard-3880.onrender.com/
- **Webhook:** `https://call-center-dashboard-3880.onrender.com/webhooks/calls` (the secret is in the submission email)
- Design: [`DESIGN.md`](DESIGN.md). [`transcripts/`](transcripts/).

## Prerequisites

- Git
- Docker with Compose v2 (`docker compose`), tested with Docker 29
- Node.js 18 or newer, only to run the simulator (Node 24 to run the tests or develop)

Ports `3000` (app) and `55432` (Postgres) must be free.

## Run it

```bash
git clone https://github.com/aatheeswaran1/saas-labs-assignment.git && cd saas-labs-assignment
cp .env.example .env
docker compose up --build
```

Wait for `Server listening` in the log (first build takes a minute or two). Then, in a second terminal in the same folder:

```bash
node simulator/sim.mjs --url http://localhost:3000/webhooks/calls --secret local-dev-secret --pack all
```

Add `--rate 3` to slow it down and watch the dashboard update.

## Local URLs

| What      | URL                                                        |
| --------- | ---------------------------------------------------------- |
| Dashboard | http://localhost:3000/                                     |
| Webhook   | `POST` http://localhost:3000/webhooks/calls                |
| Stats     | http://localhost:3000/api/stats?run_id=&lt;run_id&gt;      |
| Runs      | http://localhost:3000/api/runs                             |
| Health    | http://localhost:3000/health (does not touch the database) |

## Environment variables

Listed with safe sample values in [`.env.example`](.env.example). `docker compose` reads `.env`.

| Variable                | Purpose                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `WEBHOOK_SECRET`        | **The webhook secret.** HMAC key for `X-Signature`. Required: the app will not start without it. |
| `DATABASE_URL`          | Postgres connection string. Compose overrides it to point at its own `db` service.               |
| `PORT`                  | HTTP port, default `3000`.                                                                       |
| `SLA_THRESHOLD_PERCENT` | Red banner on the dashboard below this SLA, default `80`.                                        |
| `ANTHROPIC_API_KEY`     | Optional, unused unless the AI summary is built. Leave empty.                                    |

## Tests

Needs Node 24. The webhook and API tests run against the compose Postgres on port `55432`.

```bash
npm ci
docker compose up -d db
npm test
```

Other checks: `npm run typecheck`, `npm run lint`, `npm run format`. CI
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all of them, then repeats the steps
in "Run it" above and runs the simulator with `--pack all`.

## Development

```bash
npm run dev       # API on :3000, reloads on change (reads .env)
npm run dev:web   # dashboard on :5173 with hot reload, proxies the API to :3000
```

## Time spent

2 hrs and 30 minutes
