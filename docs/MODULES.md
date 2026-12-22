# Modules Guide

Quiz Backend contains **26 bounded-context modules** under `src/modules/`. All HTTP prefixes below sit under `/api/v1`.

---

## 1. Identity, Users & Social

| Module   | HTTP Prefix(es) / WS | DB Schema | Purpose & Key Notes                                                                                                                                                                                                                            |
| -------- | -------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`   | `/auth`              | `auth/`   | Registration, login, Google OAuth, HS256 JWT + `refreshToken` cookie rotation, reuse detection, email verification, password reset, session revocation (`SessionInvalidationBus`), auth outbox (`OutboxProcessorService`), cleanup schedulers. |
| `user`   | `/users`             | `user/`   | User profiles, settings, `/users/me/profile-bundle` (cached), streaks, activity history, account stats, `UserActivityCleanupScheduler`.                                                                                                        |
| `social` | `/social`            | `social/` | Friendships (`friendships`), friend requests, mutual friends, user blocking (`blocked_users`), user search & friends leaderboard. _(Follow/feed tables & endpoints were removed.)_                                                             |
| `chat`   | `/chat` · WS `/chat` | `chat/`   | 1-on-1 direct conversations, message history, read receipts, real-time messaging & presence via `ChatGateway`.                                                                                                                                 |

---

## 2. Core Quiz & Taxonomy

| Module     | HTTP Prefix(es) / WS                                                       | DB Schema           | Purpose & Key Notes                                                                                                                                                                                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quiz`     | `/quizzes`, `/admin/quizzes`                                               | `quiz/`             | Quiz CRUD, versioning (`quiz_versions`), question management (`quiz_questions`), publish/verify lifecycle, aggregate detail payload (`/quizzes/:id/aggregate`), trending/popular analytics (`AnalyticsScheduler`), read-through caching. Exposes `QUIZ_LISTING_PORT`, `QUIZ_ANALYTICS_PORT`, `QUIZ_REPOSITORY_PORT`. |
| `category` | `/categories`, user category routes                                        | `taxonomy/`         | Hierarchical quiz categories, popular/related categories, user category subscriptions. Write routes require `Permission.CATEGORY_MANAGE`.                                                                                                                                                                            |
| `attempt`  | attempt routes, `/users/me/quiz-history`                                   | `quiz/` (attempts)  | Solo & multiplayer quiz attempt lifecycle (start, answer, submit, grading, scoring, history stats), `AttemptXpOutboxProcessorService`, event cleanup scheduler.                                                                                                                                                      |
| `bookmark` | `/bookmarks`                                                               | `user/` / bookmarks | Quiz bookmarks, collections, bookmark search & recent bookmarks; emits bookmark events for quiz metrics.                                                                                                                                                                                                             |
| `review`   | `/reviews`, `/quizzes/:id/reviews`, `/users/:id/reviews`, `/admin/*`       | `review/`           | Quiz ratings & written reviews, helpfulness votes, moderation, `ReviewOutboxProcessorService`, idempotency cleanup.                                                                                                                                                                                                  |
| `comment`  | `/comments`, `/quizzes/:id/comments`, `/comments/reports` · WS `/comments` | `comment/`          | Nested quiz comments, likes, abuse reporting (`POST /comments/reports/:reportId/review`), moderation, live thread updates (`CommentGateway`), `CommentCounterReconcilerService`.                                                                                                                                     |

---

## 3. Competition, Gamification & Economy

| Module            | HTTP Prefix(es) / WS                                                  | DB Schema           | Purpose & Key Notes                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `instance`        | `/instances` · WS `/instances`                                        | `quiz/` / instances | Live multiplayer quiz rooms (`open → countdown → running → closed → finished`), optimistic locking (`version`), Redis socket presence, `InstanceCountdownScheduler` & `InstanceAbandonmentScheduler`.                                |
| `daily-challenge` | `/daily-challenge`                                                    | `daily-challenge/`  | Daily curated quiz challenge, daily streak tracking, completion leaderboard, `DailyChallengeSchedulerService`, `DailyChallengeXpOutboxProcessorService`.                                                                             |
| `ranking`         | `/leaderboard`, `/admin/ranking`                                      | `ranking/`          | Global, seasonal, category, and quiz leaderboards, XP aggregation, rank calculation (`RankingSchedulerService`), `RankingOutboxProcessorService`.                                                                                    |
| `achievement`     | `/achievements`, `/admin/achievements`                                | `achievement/`      | Badge definitions, progress tracking, unlock criteria, admin grant/revoke, `AchievementOutboxProcessorService`.                                                                                                                      |
| `payment`         | `/payments`, `/payments/webhooks`, `/admin/payments`, `/payments/dev` | `payment/`          | Product catalog (`subscription_pass`), PayOS VietQR checkout, raw-body HMAC webhooks, refunds (`PAYMENT_READ`, `PAYMENT_REFUND`, `PAYMENT_CATALOG_MANAGE`), `PaymentOutboxProcessorService`, expiry/reconciliation/audit schedulers. |

---

## 4. Discovery, Communication & Platform Ops

| Module         | HTTP Prefix(es) / WS                     | DB Schema                   | Purpose & Key Notes                                                                                                                                                                           |
| -------------- | ---------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `home`         | `/home`                                  | _(read aggregator)_         | Aggregated homepage payload (featured/trending quizzes, daily challenge, categories, user highlights).                                                                                        |
| `search`       | `/search`                                | _(cross-schema Drizzle)_    | Unified search across quizzes, categories, and users.                                                                                                                                         |
| `notification` | `/notifications` · WS `/notifications`   | `notification/`             | Multi-channel in-app notification fan-out (subscribes to comment, achievement, social, payment events), read/unread state, live push (`NotificationGateway`), `NotificationCleanupScheduler`. |
| `email`        | _(worker only)_                          | `auth/` (delivery tracking) | BullMQ `email` queue + `EmailProcessor` worker sending transactional templates (verification, password reset, payment receipts) via Resend with circuit breaker.                              |
| `upload`       | `/uploads`                               | `storage/`                  | Authenticated image upload & presigned PUT URL issuance for `avatar` and `quiz` purposes; delegates object ops to `StorageModule` (Cloudflare R2) and tracks ownership in `storage_assets`.   |
| `admin`        | `/admin`, `/admin/users`, `/admin/audit` | `auth/`, `user/`            | Admin dashboard stats (`ADMIN_DASHBOARD_READ`), user management & role grant/revoke (`USER_MANAGE`, `USER_GRANT_ROLE`, `USER_REVOKE_ROLE`), audit log search/export (`AUDIT_READ`).           |
| `support`      | `/support`                               | _(support/feedback)_        | User support tickets / contact submissions.                                                                                                                                                   |
| `health`       | `/health`, `/metrics`                    | _(probes)_                  | Dependency health check (`GET /api/v1/health`: Postgres, Redis, R2 storage, BullMQ, circuit breaker) and token-guarded Prometheus scrape endpoint (`GET /api/v1/metrics`).                    |

---

## 5. High-Level Dependency Graph

```text
core/ (Config, Database, Redis, Logger, Observability, Storage, Queues, Throttler)
  ▲
common/ (Guards, Interceptors, Filters, RBAC, Outbox base, ExternalEventBus, Audit)
  ▲
feature modules:
  auth ──► user, email
  quiz ──► user, attempt, review, bookmark, comment (via ports/event buses)
  category ──► quiz (via QUIZ_LISTING_PORT / QUIZ_ANALYTICS_PORT)
  attempt ──► quiz, instance, daily-challenge, ranking (via XP outbox / events)
  payment ──► notification, email (via outbox)
  notification ──► subscribes to achievement, comment, payment, social
  home, search, admin ──► read/orchestrate across domain modules
```
