# PayOps

PayOps is a payment orchestration demo/starter with a Node.js API, a React
control center, a background worker, and mock Stripe/Paymob-compatible PSP
services. It includes payment intents, routing and failover, hosted checkout,
vault tokenization, refunds, webhooks, invoices, billing, and merchant/API-key
administration.

> **Demo software, not a production payment platform.** The included PSP
> services simulate provider responses. Do not send real cardholder data or
> live credentials to this stack, and do not treat it as PCI-compliant.

## Repository layout

```text
backend/       Express API, payment/routing logic, migrations and seed scripts
frontend/      React 18 + Vite control center
worker/        Redis-backed webhook, invoice, billing and analytics jobs
mock-psp/      Mock Stripe (port 4001) and Paymob (port 4002) endpoints
migrations/    PostgreSQL schema migrations
docker-compose.yml
PAYOPS_ARCHITECTURE.md
payops-contract.md
```

The backend and worker share PostgreSQL and Redis. The worker uses Redis queues
and streams; it is not a BullMQ service.

## Run with Docker Compose

Requires Docker Engine and Docker Compose v2. The worker joins an external
network so it can communicate with the ecommerce stack. For standalone use,
create that network first:

```bash
docker network create payops-v2_backend
docker compose up --build -d
docker compose ps
docker compose logs -f
```

If the network already exists, skip the `docker network create` command.
Compose runs database migrations and seeding before starting the API.

| Service | Default host address | Purpose |
|---|---|---|
| PostgreSQL | `localhost:5432` | Application database |
| Redis | Not published | Queue and cache |
| Mock Stripe | `localhost:4001` | Mock PSP and webhook sink |
| Mock Paymob | `localhost:4002` | Mock PSP |
| Backend | `http://localhost:3000` | API |
| Worker | `localhost:3001` | Job processor health endpoint |
| Frontend | `http://localhost:8083/payops/` | Control center |

Change host ports with `POSTGRES_HOST_PORT`, `MOCK_PSP_HOST_PORT`,
`MOCK_PAYMO_HOST_PORT`, `BACKEND_HOST_PORT`, `WORKER_HOST_PORT`, and
`FRONTEND_HOST_PORT` in `.env`. For example, set `BACKEND_HOST_PORT=3002` when
port 3000 is already in use. The compose file reads `BACKEND_HOST_PORT` (not
`PAYOPS_BACKEND_HOST_PORT`).

Useful commands:

```bash
docker compose logs -f backend worker
docker compose exec postgres pg_isready -U payops_admin -d payops
docker compose exec redis redis-cli ping
docker compose down
```

`docker compose down -v` also removes the database and invoice-storage data.

## Local development

Requires Node.js 20+, Yarn, PostgreSQL, and Redis. Copy `.env.example` to
`.env`. For the Compose PostgreSQL service's default host mapping, set
`DB_PORT=5432`; set `PORT=3000` so the Vite proxy reaches the local API. The
checked-in example contains development defaults only; replace them for any
environment beyond local testing.

```bash
yarn install
docker network create payops-v2_backend
docker compose up -d postgres redis
yarn migrate
yarn seed
```

Skip the `docker network create` command if that external network already
exists.

Run each app in its own terminal:

```bash
yarn start:mock-psp
yarn dev:backend
yarn dev:worker
yarn start:frontend
```

The API uses port `3000`, worker health uses `3001`, the Vite development
server uses `8080`, and mock PSPs use `4001`/`4002`. The Vite proxy forwards API
requests to `http://localhost:3000`.

## API and payment flow

- API health: `GET http://localhost:3000/health`
- Dependency status: `GET http://localhost:3000/status`
- API documentation: `http://localhost:3000/api-docs`
- Metrics: `GET http://localhost:3000/metrics`
- Worker health: `GET http://localhost:3001/health`

Protected API routes use a seeded API key, sent as `Authorization: Bearer
<key>` or `x-api-key`. The seed keys and request/response contract are
documented in [payops-contract.md](./payops-contract.md). The API supports
payment intents and hosted checkout under `/api/payments`, routing under
`/api/routing`, webhooks under `/api/webhooks`, invoices under `/api/invoices`,
billing under `/api/billing`, and merchant administration under `/api/admin`.

For example, create an intent in test mode with the seeded key:

```bash
curl -X POST http://localhost:3000/api/payments \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer sk_test_demo_000000000000000000000000' \
  -H 'x-payops-mode: test' \
  -H 'Idempotency-Key: demo-payment-001' \
  -d '{
    "amount_cents": 1000,
    "currency": "USD",
    "confirm": false,
    "customer_email": "customer@example.com",
    "metadata": {"order_id": "demo-order-001"}
  }'
```

Use only the supplied simulated test-card scenarios when confirming a payment;
never use real card details. See the API contract for hosted checkout,
confirmation, capture, refund, and webhook examples.

## Tests

```bash
yarn test:unit
yarn test:integration
```

The integration suite requires the database, Redis, and mock PSP services to
be available. Run a focused backend test with Node's test runner, for example:

```bash
node --test backend/test/unit/routingEngine.test.js
```

## Configuration and safety

`.env.example` documents the local environment variables. Generate unique
secrets for any non-demo environment; do not commit `.env`. The Compose file
contains development database credentials and publishes service ports on the
host, so keep it on a trusted local machine. Before any real deployment, the
payment, security, secrets-management, networking, data-retention, and
operational controls require a separate implementation and review.

## More information

- [Architecture](./PAYOPS_ARCHITECTURE.md)
- [API contract](./payops-contract.md)
- [Docker Compose configuration](./docker-compose.yml)
- [CI pipeline](./Jenkinsfile)
