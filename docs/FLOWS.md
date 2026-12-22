# Core Runtime Flows

Step-by-step walkthroughs of the six main execution paths in Quiz Backend.

---

## 1. HTTP Request Lifecycle

```text
Client Request
  │
  ▼ Express Middleware (src/main.ts)
    1. CORS (server.corsOrigins, credentials: true)
    2. Helmet (CSP disabled only when Swagger UI is enabled)
    3. cookieParser()
    4. express.json({ limit: '1mb', verify })  ← preserves req.rawBody for webhook HMAC
    5. express.urlencoded({ extended: true, limit: '1mb' })
  │
  ▼ NestJS Global Guards (src/app.module.ts)
    1. ThrottlerGuard      ← Redis rate limit (skips /internal)
    2. JwtGuard            ← Bearer token verification + revocation check (skips @Public, ws)
    3. PermissionsGuard    ← Checks @Permissions(...) with OR semantics
  │
  ▼ Interceptors (before)
    TransactionalInterceptor → ResponseFormatInterceptor → CorrelationInterceptor → HttpTracingInterceptor
  │
  ▼ Global ValidationPipe
    whitelist: true, forbidNonWhitelisted: true, transform: true
  │
  ▼ Controller → Application Service → Domain Service → Repository (Drizzle / Postgres)
  │
  ▼ Interceptors (after)
    ResponseFormatInterceptor wraps return value in { data, meta: { timestamp } }
    (unless @SkipResponseEnvelope() is set)
  │
  ▼ On Exception: GlobalExceptionFilter
    Maps BaseDomainException.code via PROBLEM_CODE_MAP → RFC 7807 JSON response
```

---

## 2. Authentication & Session Rotation

Source: `src/modules/auth/`, `src/common/guards/jwt.guard.ts`, `src/modules/auth/transport/cookies/auth-cookie.service.ts`.

1. **Login / Signup / Google OAuth** (`POST /api/v1/auth/login`, `/register`, `/google`):
   - Validates credentials (bcrypt) or Google ID token (`google-auth-library`).
   - Checks auth rate-limit buckets via `SecurityService` (`login_user`/`refresh_user` fail-closed; `login_ip`/`refresh_ip` fail-open).
   - Creates a `user_sessions` row and issues:
     - **Access token (JWT):** Signed with symmetric HS256 secret (`JWT_ACCESS_TOKEN_SECRET`), short TTL (`ACCESS_TOKEN_EXPIRES_IN`, default `15m`), payload `{ sub, role, sessionId }`. Sent in response body and presented by clients via `Authorization: Bearer <token>`.
     - **Refresh token:** Stored hashed in DB with token-family tracking, delivered in an `HttpOnly` cookie named **`refreshToken`** (`sameSite: 'lax'`, `secure: isProduction`; session cookie by default or 30d when `rememberMe=true`).
2. **Access Token Verification (`JwtGuard`):**
   - Extracts `Authorization: Bearer <token>` (never reads cookies).
   - Verifies signature, `issuer` (`JWT_ACCESS_TOKEN_ISSUER`), and `audience` (`JWT_ACCESS_TOKEN_AUDIENCE`).
   - Checks `SessionRevocationRegistry.isSessionRevoked(sessionId, sub)` so logged-out or compromised sessions are rejected immediately without waiting for the 15-minute expiry.
   - On `@Public()` routes, still parses an optional Bearer token so endpoints can personalize responses when logged in.
3. **Refresh Rotation & Reuse Detection** (`POST /api/v1/auth/refresh`):
   - Rotates the refresh token inside a short grace window (`REFRESH_TOKEN_REUSE_GRACE_WINDOW_SECONDS`, default `10s`).
   - Replaying an already-rotated token outside the grace window triggers reuse detection and revokes the entire session family.
4. **Logout & Cross-Instance Revocation** (`POST /api/v1/auth/logout`, `POST /api/v1/auth/logout-all`):
   - Marks session(s) revoked in Postgres and publishes invalidation on Redis (`SessionInvalidationBus`, channel `AUTH_SESSION_INVALIDATION_CHANNEL`) so every replica updates its in-memory `SessionRevocationRegistry`.

---

## 3. Three-Layer Authorization

Source: `src/common/guards/jwt.guard.ts`, `src/common/authorization/guards/permissions.guard.ts`, `src/common/authorization/permissions.ts`.

1. **Layer 1 — Authentication (`JwtGuard`):** Populates `req.user = { sub, role, sessionId }` unless `@Public()`.
2. **Layer 2 — Coarse RBAC (`PermissionsGuard`):**
   - Roles are `'admin' | 'moderator' | 'user'` (`src/common/types/user-role.type.ts`).
   - Permissions are **not** embedded in the JWT; `PermissionsGuard` resolves `ROLE_PERMISSIONS[req.user.role]` at request time.
   - **Important:** `@Permissions(A, B)` uses **`some()` (OR semantics)** — the caller needs _at least one_ listed permission (e.g., `@Permissions(Permission.QUIZ_EDIT_OWN, Permission.QUIZ_EDIT_ANY)`).
3. **Layer 3 — Resource Ownership (Domain/Application Service):**
   - For `*_OWN` permissions, the service verifies `entity.ownerId === actor.sub` unless the actor also holds the corresponding `*_ANY` permission.
   - Authorization regressions are guarded by `test/authz.e2e-spec.ts` + `test/fixtures/authz-matrix.ts`.

---

## 4. Events, Transactional Outbox & Queues

Four async delivery mechanisms coexist, each for a distinct reliability tier:

| Mechanism                       | Scope                                          | Persistence                | Used By                                                                                                                                                                                 |
| ------------------------------- | ---------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **In-process domain event bus** | Single process, sync/async fire-and-forget     | None                       | Fast local side effects (cache invalidation, counter updates, WS fan-out)                                                                                                               |
| **Redis Pub/Sub + Replay**      | Multi-instance broadcast                       | Short Redis replay buffer  | `SessionInvalidationBus` (100-item / 900s buffer) and `CommonExternalEventBus` (`external.xp.earned`, 60s sliding-window buckets)                                                       |
| **Transactional Outbox**        | At-least-once cross-module / external dispatch | PostgreSQL `outbox_events` | 7 module processors extending `BaseOutboxProcessor` (`src/common/outbox/base-outbox-processor.ts`): `achievement`, `attempt`, `auth`, `daily-challenge`, `payment`, `ranking`, `review` |
| **BullMQ Workers**              | Durable background job queues                  | Redis                      | `email` (`EmailProcessor` → Resend)                                                                                                                                                     |

### Outbox & DLQ Lifecycle

1. A domain mutation writes business state **and** an `outbox_events` row in the same Postgres transaction.
2. Each module's outbox processor polls (and/or listens via `LISTEN/NOTIFY`), dispatches with deterministic idempotency keys, and retries with exponential backoff until `nextAttemptCount > maxRetries` (or a deterministic failure occurs).
3. Failed in-memory retry queues (`tier:attempt:dlq`, `tier:comment:dlq`) are copied into the Postgres `dead_letter_events` table by `RetryQueueDrainScheduler` (`src/common/events/retry-queue-drain.scheduler.ts`, 300s advisory lock). **Note:** Draining intentionally copies to `dead_letter_events` for inspection rather than auto-re-enqueueing.
4. Operators can inspect, retry, or discard outbox rows via `pnpm outbox:inspect`, `pnpm outbox:retry`, and `pnpm outbox:discard`.

---

## 5. Realtime WebSockets (Socket.IO)

Source: `src/core/redis/redis-io.adapter.ts`, `src/common/guards/ws-jwt.guard.ts`, `src/common/guards/ws-throttler.guard.ts`.

- **Horizontal Scaling:** `src/main.ts` attaches `RedisIoAdapter` (unless `DISABLE_REDIS_SOCKET_ADAPTER=true`) so room broadcasts propagate across replicas.
- **CORS:** Every gateway configures CORS via `resolveWsCorsOrigins()` (`src/common/utils/ws-cors.util.ts`).
- **Auth:** `WsJwtGuard` authenticates socket connections using JWTs and attaches `socket.user`.
- **Rate Limiting:** `WsThrottlerGuard` enforces per-event limits declared with `@WsThrottle(...)`. **Important:** It is **opt-in** — handlers without `@WsThrottle` are skipped (`if (!options) return true`).
- **Active Gateways (4):**
  - `/instances` (`InstanceGateway`) — live multiplayer quiz rooms (state machine: `open → countdown → running → closed → finished`, optimistic locking on `version`, presence tracked in `RedisSocketConnectionRegistry` with 5-minute TTL).
  - `/chat` (`ChatGateway`) — direct messaging, typing indicators, online presence.
  - `/notifications` (`NotificationGateway`) — real-time user notification push.
  - `/comments` (`CommentGateway`) — live quiz comment thread updates.

---

## 6. Payments

Source: `src/modules/payment/`, [runbooks/payment-operations-and-rollout.md](./runbooks/payment-operations-and-rollout.md).

1. **Checkout (`POST /api/v1/payments/orders`):**
   - Validates an active `payment_products` SKU, enforces `PAYMENT_MAX_PENDING_PER_USER`, and persists a `payment_orders` row with `(user_id, idempotency_key)` uniqueness plus a `payment_attempts` row with a monotonic `provider_order_code`.
   - Calls the configured `PaymentGatewayPort` (`PayosGatewayAdapter` in prod, `FakePaymentGatewayAdapter` in local dev) to obtain a VietQR checkout URL/QR code.
2. **Settlement Webhook (`POST /api/v1/payments/webhooks/payos`):**
   - Verifies the cryptographic signature against `req.rawBody` (captured by `express.json`'s `verify` hook in `src/main.ts`), deduplicates via `payment_webhook_events (provider, provider_event_id)`, transitions order/attempt state machines, runs the registered fulfillment handler inside a SAVEPOINT, and enqueues a `payment` outbox notification/email.
3. **Reconciliation & Expiry:**
   - `PaymentExpiryScheduler` expires abandoned pending orders (`PAYMENT_EXPIRY_CRON_OVERRIDE`).
   - `PaymentReconciliationScheduler` polls PayOS for stuck orders (`PAYMENT_RECONCILE_CRON_OVERRIDE`).
   - Admin refunds (`POST /api/v1/admin/payments/orders/:orderId/refunds`, gated by `PAYMENT_REFUND`) track manual bank transfer refunds; `PaymentAuditScheduler` audits refund totals daily at `02:30 UTC`.
