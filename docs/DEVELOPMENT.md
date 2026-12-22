# Development Guide

Everything needed to run, test, and extend `quiz_backend`.

## 1. Prerequisites & Local Bootstrap

- **Node.js** 22.x (20.x supported)
- **pnpm** 9.15.0 (`corepack enable`)
- **Docker** (for local Postgres 18 + Redis 8 containers)

```bash
pnpm install
cp .env.example .env

# Generate two distinct high-entropy JWT secrets (min 32 chars, 16 unique chars)
openssl rand -base64 32   # → JWT_ACCESS_TOKEN_SECRET
openssl rand -base64 32   # → JWT_REFRESH_TOKEN_SECRET

# Start Postgres 18 + Redis 8, migrate, and seed
pnpm db:start
pnpm redis:start
pnpm db:migrate
pnpm db:seed:all          # or db:seed:foundation / development / scenarios

# Start API in watch mode (default http://localhost:8080/api/v1)
pnpm start:dev
```

Key local URLs:
- Swagger UI: `http://localhost:8080/api/v1/docs` (`SWAGGER_ENABLED=true`)
- OpenAPI JSON: `http://localhost:8080/api/v1/docs/openapi.json`
- Health check: `http://localhost:8080/api/v1/health`
- Prometheus metrics: `http://localhost:8080/api/v1/metrics` (requires `PROMETHEUS_SCRAPE_TOKEN` when set)

For local development without external credentials, set `STORAGE_ADAPTER=fake` and `PAYMENT_GATEWAY_ADAPTER=fake`. Production refuses `PAYMENT_GATEWAY_ADAPTER=fake` at boot.

---

## 2. Common Scripts (`package.json`)

| Command | Purpose |
| --- | --- |
| `pnpm build` | Compile `src/` to `dist/` with SWC (`nest build -b swc`) |
| `pnpm exec tsc -p tsconfig.build.json --noEmit` | Strict TypeScript check for production source |
| `pnpm lint` | ESLint across `src/`, `test/`, `scripts/` |
| `pnpm test` | Run Jest unit & in-memory integration test suites |
| `pnpm test:e2e` | Run E2E suites (`test/jest-e2e.json`, requires Postgres + Redis) |
| `pnpm db:generate` / `pnpm db:migrate` | Generate / apply Drizzle SQL migrations |
| `pnpm db:seed:reset` | Truncate all tables and re-run all seeders |
| `pnpm generate:openapi` | Export running server's OpenAPI JSON to `docs/generated/openapi.json` |
| `pnpm smoke:openapi` / `pnpm smoke:payments` | Run OpenAPI / payment smoke scripts (`bash scripts/smoke.sh` for full 4-step smoke) |
| `pnpm outbox:inspect` / `retry` / `discard` | Operate on `outbox_events` rows |

---

## 3. Testing Pyramid

1. **Unit tests (`*.spec.ts` beside source):** Test domain/application services, mappers, guards, and utilities with fake ports. Require no Docker.
2. **Repository / integration tests (`*.spec.ts`):** Verify Drizzle query builders, transaction boundaries, and storage/adapter contracts.
3. **E2E tests (`test/*.e2e-spec.ts`):** Boot the Nest app against real Postgres + Redis (including `test/authz.e2e-spec.ts` driven by `test/fixtures/authz-matrix.ts`, outbox dispatch, race conditions, and metrics).

---

## 4. Conventions for Contributors & AI Agents

### Adding or Modifying a Module
Follow `src/modules/category/` as the reference structure:
```text
src/modules/<name>/
├── domain/         # ports (Symbol tokens), errors (BaseDomainException), events, pure domain services
├── application/    # *.application.service.ts (orchestration, caching, DTO mapping)
├── infrastructure/ # Drizzle repositories, external adapters, outbox processors
├── mappers/        # pure DB row → response DTO projections
├── dto/            # request/ (class-validator) & response/ (@ApiProperty)
├── transport/      # controller(s), gateway(s), presenter(s), swagger decorators/examples
└── <name>.module.ts
```

### Checklist Before Merging
- **No upward imports:** Domain never imports `@nestjs/common` HTTP decorators, Drizzle, `ioredis`, or AWS SDK.
- **Soft-delete hygiene:** Use `notDeleted(table.deletedAt)` from `src/common/database/soft-delete.helper.ts` on all queries against soft-deletable tables.
- **UUIDv7 only:** Use `generateUuidV7()` (`src/common/utils/id-generator.ts`), never `crypto.randomUUID()`.
- **RBAC:** Remember `@Permissions(A, B)` is **OR** semantics; enforce resource ownership inside the service for `*_OWN` permissions.
- **WebSockets:** Always attach `@WsThrottle(...)` to new gateway handlers (`WsThrottlerGuard` skips unannotated handlers).
- **Error codes:** Subclass `BaseDomainException` with `<MODULE>_<ENTITY>_<CONDITION>` and register its HTTP mapping in `src/common/errors/problem-code-mappings/`.
- **Swagger & OpenAPI:** Decorate controllers with `@ApiTags`, `@ApiOperation`, `ApiOkResource`/`ApiCreatedResource`, and canonical error decorators from `src/common/swagger/swagger-decorators.ts`. Regenerate `docs/generated/openapi.json` (`pnpm generate:openapi`) whenever routes or DTOs change.
- **Env vars:** Any new env var must be validated in `src/core/config/env.validation.ts`, exposed via a typed `registerAs()` module in `src/core/config/`, and documented in `.env.example`.
