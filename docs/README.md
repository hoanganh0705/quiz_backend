# Quiz Backend Documentation

Concise, code-verified documentation for contributors and AI agents. Everything here reflects the current codebase; when in doubt, trust the linked source files.

## Reading Order

| Doc | What you get | When to read |
| --- | --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Layers, DI tokens, wire envelope, RFC 7807 errors, Drizzle/Postgres, Redis, Cloudflare R2, config validation | First — before touching any module |
| [FLOWS.md](./FLOWS.md) | End-to-end runtime flows: HTTP lifecycle, Auth/JWT, RBAC, Events/Outbox/BullMQ, WebSockets, Payments | When tracing requests, auth, async events, or realtime |
| [MODULES.md](./MODULES.md) | Map of all 26 bounded-context modules (routes, WS namespaces, schemas, schedulers, dependencies) | When locating where a feature lives or crosses module boundaries |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | Local setup, DB/Redis scripts, testing pyramid, OpenAPI export, and conventions for adding features | Before running locally or opening a PR |
| [runbooks/payment-operations-and-rollout.md](./runbooks/payment-operations-and-rollout.md) | PayOS rollout, webhook verification, reconciliation, and incident playbooks | When operating or deploying payments |

## Machine-Readable Artifacts

- [`generated/openapi.json`](./generated/openapi.json) — OpenAPI 3.0 spec exported from `GET /api/v1/docs/openapi.json` (consumed by `quiz_frontend` via Orval).
- [`observability/payment-alerts.prometheus.yml`](./observability/payment-alerts.prometheus.yml) — Prometheus alert rules for payment/outbox SLIs.
- [`observability/payment-dashboard.grafana.json`](./observability/payment-dashboard.grafana.json) — Grafana dashboard definition for payment metrics.

## Quick Stack Summary

- **Runtime:** NestJS 12 (`@nestjs/core ^12.1.1`) on Express 5, TypeScript, compiled with SWC (`pnpm build`).
- **Database:** PostgreSQL 18 + Drizzle ORM (`src/core/database/`), UUIDv7 primary keys.
- **Cache / Realtime / Queues:** Redis 8 (`ioredis`), Socket.IO with `@socket.io/redis-adapter`, BullMQ (`email` and `tournament` queues).
- **External Services:** Cloudflare R2 (`@aws-sdk/client-s3`) for image storage, Resend for email, PayOS for VietQR payments, Google OAuth.
- **API Prefix & Docs:** All HTTP endpoints are served under `/api/v1`; Swagger UI is at `/api/v1/docs` and OpenAPI JSON at `/api/v1/docs/openapi.json`.
