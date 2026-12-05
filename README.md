# Quiz Backend

NestJS 12 backend for QuizHub. Built with PostgreSQL 18 + Drizzle ORM, Redis 8 (`ioredis`), Socket.IO with Redis adapter, BullMQ, Cloudflare R2 storage, Resend email, PayOS VietQR payments, structured Pino logging, W3C tracing, and Prometheus metrics.

## Documentation

Start with [`docs/README.md`](docs/README.md) — five concise, code-verified files covering the entire backend for contributors and AI agents:

| Doc | Focus |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layering, DI tokens, wire envelope, RFC 7807 errors, Drizzle/Postgres, Redis resilience, Cloudflare R2, env validation |
| [`docs/FLOWS.md`](docs/FLOWS.md) | HTTP lifecycle, JWT + refresh-cookie rotation, RBAC (`OR` semantics), events/outbox/BullMQ, WebSockets, Payments |
| [`docs/MODULES.md`](docs/MODULES.md) | Complete catalog of all 26 bounded-context modules (routes, WS namespaces, schemas, schedulers, dependencies) |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | Local bootstrap, Docker DB/Redis, scripts, testing pyramid, and contributor conventions |
| [`docs/runbooks/payment-operations-and-rollout.md`](docs/runbooks/payment-operations-and-rollout.md) | PayOS production rollout, webhook checks, reconciliation, and incident playbooks |

## Requirements

- **Node.js** 22.x (20.x supported)
- **pnpm** 9.15.0 (`corepack enable`)
- **Docker** (for local Postgres 18 and Redis 8)

## Quick Start

```bash
pnpm install
cp .env.example .env

# Generate two distinct JWT secrets (min 32 chars, 16 unique chars)
openssl rand -base64 32   # → JWT_ACCESS_TOKEN_SECRET
openssl rand -base64 32   # → JWT_REFRESH_TOKEN_SECRET

pnpm db:start
pnpm redis:start
pnpm db:migrate
pnpm db:seed:all
pnpm start:dev
```

All HTTP routes are served under `/api/v1`:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/health` | Dependency health (Postgres, Redis, R2 storage, BullMQ, Redis circuit breaker) |
| `GET /api/v1/metrics` | Prometheus metrics (token-guarded when `PROMETHEUS_SCRAPE_TOKEN` is set) |
| `GET /api/v1/docs` | Swagger UI (disabled in production unless `SWAGGER_ENABLED=true`) |
| `GET /api/v1/docs/openapi.json` | OpenAPI 3.0 spec exported to `docs/generated/openapi.json` for `quiz_frontend` |

## Project Layout

```text
src/
  app.module.ts       Root DI wiring + global guards/interceptors/filter
  main.ts             Express middleware, Swagger, RedisIoAdapter
  common/             Cross-cutting guards, interceptors, filters, RBAC, outbox base, utils
  core/               Config validation, Drizzle, Redis, Pino, Observability, BullMQ, R2 Storage, Swagger
  modules/            26 bounded-context modules (see docs/MODULES.md)
  commands/           CLI seeders and outbox operators
docs/                 Concise docs, OpenAPI artifact, Prometheus/Grafana payment configs
test/                 E2E suites + authorization matrix (test/authz.e2e-spec.ts)
scripts/              Smoke scripts
```

## Common Commands

```bash
pnpm build                                       # SWC build → dist/
pnpm exec tsc -p tsconfig.build.json --noEmit    # Production TypeScript check
pnpm lint                                        # ESLint across src/, test/, scripts/
pnpm test                                        # Jest unit & integration suites
pnpm test:e2e                                    # E2E tests (Postgres + Redis required)
pnpm db:generate / pnpm db:migrate               # Drizzle migrations
pnpm db:seed:all / pnpm db:seed:reset            # Seed or reset local database
pnpm generate:openapi                            # Export OpenAPI JSON to docs/generated/openapi.json
pnpm smoke:openapi / pnpm smoke:payments         # Smoke checks (or bash scripts/smoke.sh)
```
