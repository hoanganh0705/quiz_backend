# Architecture

Quiz Backend is a modular NestJS 12 monolith running as a single Node.js process (Express 5 + Socket.IO). All HTTP routes are prefixed with `/api/v1` in `src/main.ts`.

## 1. Directory & Layering Model

```text
src/
├── app.module.ts     Root DI wiring, global Config/Throttler/Schedule, global guards/interceptors/filter
├── main.ts           Express middleware (helmet, CORS, cookies, rawBody JSON), Swagger, RedisIoAdapter
├── common/           Shared cross-cutting code (guards, interceptors, filters, responses, RBAC, outbox base, utils)
├── core/             Infrastructure singletons (config, database, logger, observability, queues, redis, storage, swagger, throttler)
├── modules/          26 bounded-context feature modules (see docs/MODULES.md)
└── commands/         CLI entrypoints (seeders, outbox inspection/retry/discard)
```

### Strict Dependency Direction

Imports flow downward only:

```text
transport (controllers, gateways, presenters, swagger)
   ↓
application (orchestration, DTO mapping, caching, cross-module ports)
   ↓
domain (entities, business rules, domain services, domain events, port interfaces, domain errors)
   ↓
infrastructure (Drizzle repositories, Redis/R2/BullMQ adapters, outbox processors)
   ↓
core (Drizzle client, ioredis, Pino, S3Client, env config)
```

- **Ports & Adapters:** Domain and application layers never depend directly on Drizzle, `ioredis`, or AWS SDK. Cross-layer and cross-module dependencies are declared as `Symbol(...)` DI tokens (e.g., `QUIZ_REPOSITORY_PORT`, `QUIZ_LISTING_PORT`, `CACHE_PROVIDER`, `STORAGE_PORT`) and bound in the module's `providers` array.
- **Reference module:** `src/modules/category/` follows the canonical internal folder layout (`domain/`, `application/`, `infrastructure/`, `mappers/`, `dto/`, `transport/`, `category.module.ts`).

---

## 2. Global Provider Stack

Registered in `src/app.module.ts` (plus `TransactionalInterceptor` in `src/common/common.module.ts`):

| Kind              | Provider                    | Responsibility                                                                                        |
| ----------------- | --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `APP_GUARD` #1    | `ThrottlerGuard`            | Redis-backed rate limiting (100 req/min default; skips `/internal`)                                   |
| `APP_GUARD` #2    | `JwtGuard`                  | Verifies `Authorization: Bearer` HS256 JWT + session revocation (skips `ws` and `@Public()`)          |
| `APP_GUARD` #3    | `PermissionsGuard`          | Checks `@Permissions(...)` against `ROLE_PERMISSIONS[user.role]` (**OR** semantics)                   |
| `APP_INTERCEPTOR` | `TransactionalInterceptor`  | Wraps requests in an `AsyncLocalStorage` `TransactionalContext` scope (`src/common/common.module.ts`) |
| `APP_INTERCEPTOR` | `ResponseFormatInterceptor` | Wraps responses in `{ data, meta }` (bypassed via `@SkipResponseEnvelope()`)                          |
| `APP_INTERCEPTOR` | `CorrelationInterceptor`    | Reads/generates `x-correlation-id` and binds it to Pino logs                                          |
| `APP_INTERCEPTOR` | `HttpTracingInterceptor`    | Propagates W3C `traceparent` and records HTTP spans/metrics                                           |
| `APP_FILTER`      | `GlobalExceptionFilter`     | Maps domain & HTTP exceptions to RFC 7807 problem-detail payloads                                     |
| Global Pipe       | `ValidationPipe`            | `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true` (`src/main.ts`)                    |

---

## 3. Wire Contracts

### Success Envelope

Every standard HTTP response is wrapped by `ResponseFormatInterceptor` (`src/common/interceptors/response-format.interceptor.ts`) using `ApiResponse` (`src/common/responses/api-response.ts`):

- Single resource: `{ "data": <T>, "meta": { "timestamp": "<ISO-8601>" } }`
- Paginated list: `{ "data": { "items": [...], "pagination": { ... } }, "meta": { "timestamp": "<ISO-8601>" } }`
- Raw endpoints (webhooks, Prometheus `/api/v1/metrics`, 204 No Content) opt out with `@SkipResponseEnvelope()`.

### Pagination

- **Cursor pagination** is the default for browsable/unbounded lists (`encodeBase64JsonCursor` / `decodeBase64JsonCursor` in `src/common/utils/cursor.util.ts`).
- **Offset pagination** (`OffsetPagination` in `src/common/responses/pagination.ts`) is reserved for ranked/tabular views without a stable cursor key (e.g., leaderboards, admin audit tables).
- Application services return transport-agnostic `PaginatedResult<T>` (`src/common/responses/paginated-result.ts`).

### Error Handling (RFC 7807)

- Domain errors extend `BaseDomainException` (`src/common/errors/base-domain.exception.ts`) and declare a stable `readonly code = '<MODULE>_<ENTITY>_<CONDITION>'` — no HTTP status codes in domain code.
- `GlobalExceptionFilter` resolves `code` through `PROBLEM_CODE_MAP` (`src/common/errors/problem-code-mapping.ts` + per-module files in `src/common/errors/problem-code-mappings/`) to `{ type, title, status, detail, code, instance, timestamp, correlationId }`.
- Unmapped domain codes log `unknown_error_code` and return HTTP `500` so missing mappings are caught immediately.

---

## 4. Persistence & Database (`src/core/database/`)

- **Engine:** PostgreSQL 18 via `pg` + Drizzle ORM. Schemas live under `src/core/database/schema/<domain>/` and migrations under `src/core/database/migrations/`.
- **Primary Keys:** UUIDv7 everywhere — `uuidv7()` default in Postgres and `generateUuidV7()` (`src/common/utils/id-generator.ts`) in application code. Do not use `crypto.randomUUID()` (UUIDv4).
- **Timestamps:** `timestamp(..., { withTimezone: true })` stored in UTC, serialized as ISO-8601 strings on the wire.
- **Soft Delete:** Entities with `deletedAt` filter active rows using the shared `notDeleted(table.deletedAt)` helper (`src/common/database/soft-delete.helper.ts`) and enforce uniqueness via partial unique indexes (`WHERE deleted_at IS NULL`). Note: ephemeral/join/child rows (e.g., bookmarks, notifications, draft answers) may still use physical `.delete()`.
- **Transactions:** `TransactionalInterceptor` establishes an `AsyncLocalStorage` scope (`TransactionalContext` in `src/common/interceptors/transactional-context.ts`). Services/repositories open `db.transaction(...)` and run within `TransactionalContext` so nested repository calls share the same transaction executor.
- **Optimistic Locking:** High-contention state machines (e.g., `quiz_instances`) use a `version` column (`WHERE id = $1 AND version = $2`), surfacing conflicts as `409 Conflict`.
- **Counter Reconciliation:** Denormalized counters (quiz/comment/ranking stats) are maintained incrementally and reconciled by scheduled jobs (`acquireAdvisoryLock` via `src/core/redis/scheduler-lock.helper.ts`).

---

## 5. Redis, Caching & Resilience (`src/core/redis/`)

- **Single `RedisService` (`CACHE_PROVIDER` / `PUBSUB_PROVIDER`):** Backed by `ioredis` with key-prefix isolation and Prometheus instrumentation.
- **Circuit Breaker:** `RedisCircuitBreaker` (`src/core/redis/redis-circuit-breaker.ts`) opens after consecutive failures and fails open for read caches (`get` → `null`, `incrementWindowCounter` → `0`) while exposing `quiz_redis_circuit_state`.
- **Fail-Closed Exceptions:** Operations where failing open is unsafe throw/reject when Redis is unavailable:
  - Distributed scheduler advisory locks (`acquireAdvisoryLock`).
  - Per-user auth brute-force buckets (`login_user`, `refresh_user` in `src/modules/auth/domain/security.service.ts`; IP buckets `login_ip`, `refresh_ip` fail open).
- **Stampede Protection:** Hot read-through caches (e.g., quiz lists, profile bundles, achievements) use Redis `SET NX PX` lock coordination (`getOrSetWithStampedeProtection`) so concurrent cache misses don't thundering-herd Postgres.

---

## 6. Storage, Configuration & Observability

- **Object Storage (`src/core/storage/`):** Domain services depend on `STORAGE_PORT` (`src/core/storage/storage.port.ts`). Production uses `R2StorageAdapter` (Cloudflare R2 via `@aws-sdk/client-s3` + presigned PUT URLs), with `FakeStorageAdapter` for local/test runs (`STORAGE_ADAPTER=fake`). Object keys follow `quiz-app/<avatars|quizzes>/<ownerId>/<uuidv7>` (`src/core/storage/domain/upload-policy.ts`).
- **Configuration (`src/core/config/`):** Typed `registerAs()` modules loaded in `AppModule`. Startup validation runs via hand-written fail-fast parsers in `src/core/config/env.validation.ts` (`ConfigModule.forRoot({ validate: validateEnv })`). Production refuses unsafe defaults (weak JWT secrets, empty `CORS_ORIGINS`, `PAYMENT_GATEWAY_ADAPTER=fake`, missing `R2_ACCOUNT_ID` when `STORAGE_ADAPTER=r2`, missing `PROMETHEUS_SCRAPE_TOKEN`).
- **Logging & Metrics (`src/core/logger/`, `src/core/observability/`):** Structured JSON logging via `nestjs-pino` with secret/header redaction (`src/core/logger/pino.config.ts`), W3C `traceparent` tracing across HTTP/Drizzle/Redis/BullMQ, and Prometheus metrics at `GET /api/v1/metrics`.
