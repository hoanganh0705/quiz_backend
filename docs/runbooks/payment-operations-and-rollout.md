# Payment Operations, Staging Smoke Suite & Canary Rollout Runbook

> **Audience:** Backend & SRE on-call engineers, release managers, and payment ops admins.  
> **Scope:** PayOS VietQR (`VND`) checkouts across `quiz_backend` and `quiz_frontend`.  
> **Related Artifacts:**
>
> - Prometheus alerts: `docs/observability/payment-alerts.prometheus.yml`
> - Grafana dashboard: `docs/observability/payment-dashboard.grafana.json`
> - Automated smoke gate: `scripts/smoke-payments.sh` (`pnpm smoke:payments`)
> - Outbox DLQ runbook: `docs/runbooks/retry-queue-dlq.md`

---

## 1. Environment & Reverse Proxy Pre-Flight

Before registering a webhook URL in the PayOS dashboard (staging or production):

1. **Backend environment variables (`quiz_backend`):**
   ```env
   PAYMENTS_ENABLED=true
   PAYMENT_GATEWAY_ADAPTER=payos        # Boot refuses "fake" when NODE_ENV=production
   PAYOS_CLIENT_ID=<payos-client-id>
   PAYOS_API_KEY=<payos-api-key>
   PAYOS_CHECKSUM_KEY=<payos-checksum-key>
   PAYOS_API_BASE_URL=https://api-merchant.payos.vn
   PAYMENT_RETURN_BASE_URL=https://app.quizhub.vn/payments
   PAYMENT_CHECKOUT_TTL_SECONDS=900
   PAYMENT_MAX_PENDING_PER_USER=3
   PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND=500000
   TRUST_PROXY=true
   ```
2. **WAF / Cloudflare / Reverse Proxy checklist:**
   - Whitelist `POST /api/v1/payments/webhooks/payos` from Cloudflare Bot Fight Mode / JS challenges.
   - Ensure the proxy forwards the request body unmodified (`rawBody` is preserved by `express.json({ limit: '1mb', verify })` in `src/main.ts`).
   - Do **not** wrap webhook responses in the standard `{ data, meta }` envelope — `PaymentWebhookController` uses `@SkipResponseEnvelope()` to return raw `200 OK {"success":true}`.
3. **Run the automated payment smoke gate:**
   ```bash
   SMOKE_BASE_URL=https://staging-api.quizhub.vn \
   PAYOS_CHECKSUM_KEY="<staging-checksum-key>" \
   CHECK_METRICS=1 \
   pnpm smoke:payments
   ```
4. **Register Webhook in PayOS Dashboard:**
   - Enter `https://staging-api.quizhub.vn/api/v1/payments/webhooks/payos`.
   - Confirm PayOS's `orderCode: 123` registration probe succeeds with `200 OK` and logs `payment_webhook_probe_accepted` with **zero** secret leakage (Pino redacts `x-api-key`, `x-client-id`, `apiKey`, `checksumKey`, `signature`).

---

## 2. Staging Live Smoke Test Suite (Real 2,000 VND Transfers)

Activate a canary product (`amount_minor = 2000`) in staging via `/admin/payments` → **Product Catalog** and execute all 6 scenarios with a Vietnamese banking app:

| #     | Scenario                       | Steps                                                                                                                                                                                                                | Expected Verification                                                                                                                             |
| ----- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | **Happy Path (Desktop QR)**    | Start a `2,000 VND` canary checkout → scan VietQR in banking app (light & dark themes).                                                                                                                              | `/payments/[orderId]` transitions to **Fulfilled** within seconds; fulfillment ref is recorded on `payment_orders`; Resend receipt email arrives. |
| **2** | **Mobile App-Switch Recovery** | Open `/payments/[orderId]` on mobile browser → switch to banking app → transfer `2,000 VND` → switch back to browser tab.                                                                                            | `document.visibilitychange` triggers instant refetch and renders **Fulfilled** without manual reload.                                             |
| **3** | **User Cancellation**          | Create a new order → click **Cancel order** → confirm dialog.                                                                                                                                                        | Order transitions to `cancelled`; link shows `CANCELLED` in PayOS dashboard.                                                                      |
| **4** | **Expiry Sweeper**             | Create an order with short staging `PAYMENT_CHECKOUT_TTL_SECONDS=90` → wait 2 min without paying.                                                                                                                    | `PaymentExpiryScheduler` transitions attempt & order to `expired`.                                                                                |
| **5** | **Missed Webhook Auto-Heal**   | Temporarily point staging webhook URL to an invalid path → pay `2,000 VND` → wait for `PaymentReconciliationScheduler` (or click **Sync with PayOS** in `/admin/payments`).                                          | Order heals to `fulfilled`, fulfillment runs once idempotently, and `quiz_payment_reconciliation_recovered_total` increments by 1.                |
| **6** | **Admin Refund**               | From a _different_ admin account (self-refund is blocked per ADR-0033), open `/admin/payments` → **Refund** the order (test partial & full) → enter manual bank payout reference → **Mark Bank Transfer Completed**. | Refund reaches `completed`; order updates to `partially_refunded` / `refunded`; refund receipt email sends.                                       |

---

## 3. Production Canary Rollout & Cutover Procedure

### Step A — Database & Dark Deploy

1. Apply Drizzle migration and foundation seed:
   ```bash
   pnpm db:migrate
   pnpm db:seed:foundation
   ```
2. Verify only the canary product is active for testing (toggle via `/admin/payments` → **Product Catalog**):
   ```sql
   SELECT sku, amount_minor, is_active FROM payment_products ORDER BY sort_order;
   ```
3. Deploy `quiz_backend` with `PAYMENTS_ENABLED=true`, `PAYMENT_GATEWAY_ADAPTER=payos`, and live PayOS credentials.
4. Register the production webhook URL in PayOS dashboard and run `pnpm smoke:payments`.
5. Keep `NEXT_PUBLIC_PAYMENTS_ENABLED=false` on `quiz_frontend` until Step B passes.

### Step B — Live 2,000 VND Production Canary

1. Using a non-admin QA account, execute 1 live `2,000 VND` purchase against the canary SKU.
2. Confirm 1:1 parity across PayOS dashboard, PostgreSQL, and email:
   ```sql
   SELECT o.order_id, o.status, o.amount_minor, o.fulfillment_ref, o.fulfilled_at
   FROM payment_orders o
   ORDER BY o.created_at DESC
   LIMIT 5;
   ```
3. Verify `PaymentAuditScheduler` reports zero drift (`quiz_payment_audit_drift_total == 0`).

### Step C — Public Launch

1. In `/admin/payments` → **Product Catalog**:
   - Disable the canary SKU (`is_active = false`).
   - Enable public VIP pass SKUs (`is_active = true`).
2. Set `NEXT_PUBLIC_PAYMENTS_ENABLED=true` on `quiz_frontend` and deploy.

### Emergency Kill-Switch Rollback

If an upstream outage or unexpected anomaly occurs:

1. Set `PAYMENTS_ENABLED=false` on `quiz_backend` and `NEXT_PUBLIC_PAYMENTS_ENABLED=false` on `quiz_frontend`.
2. Verify with:
   ```bash
   SMOKE_BASE_URL=https://api.quizhub.vn \
   PAYOS_CHECKSUM_KEY="<prod-checksum-key>" \
   SMOKE_USER_JWT="<qa-jwt>" \
   EXPECT_KILL_SWITCH=1 \
   pnpm smoke:payments
   ```
   **Invariant:** New `POST /api/v1/payments/orders` requests return `503 Service Unavailable`, while **in-flight PayOS webhooks and `PaymentReconciliationScheduler` continue settling already-paid orders** so no customer loses money.

---

## 4. Incident Playbooks (Alert Response)

### P1: `PaymentFulfillmentFailed`

- **Cause:** Money was captured, but the fulfillment handler threw inside the settlement `SAVEPOINT`.
- **Action:**
  1. Open `/admin/payments`, filter by `fulfillment_failed`, and inspect `failureReason`.
  2. If transient or once the underlying condition is resolved, click **Retry Fulfillment** (`POST /api/v1/admin/payments/orders/:orderId/retry-fulfillment`).
  3. Otherwise initiate a full manual bank refund via **Refund** in `/admin/payments`.

### P1: `PaymentRequiresReview`

- **Cause:** Late transfer arrived after `expired`/`cancelled`, or transferred amount differed from `payment_orders.amount_minor`.
- **Action:**
  1. Open `/admin/payments`, filter by `requires_review`, and click **Sync with PayOS** to confirm actual `amountPaidMinor`.
  2. Compare against PayOS dashboard transfer record; either refund via manual bank transfer (`POST /admin/payments/orders/:orderId/refunds`) or coordinate resolution with the user.

### P1: `PaymentOutboxDlqNonZero`

- **Cause:** In-app notification or Resend receipt email failed all outbox retries. Note: **database money settlement already committed safely**.
- **Action:**
  ```bash
  pnpm outbox:inspect
  pnpm outbox:retry --id <event-id>
  ```

### P1: `PaymentLedgerAuditDrift`

- **Cause:** Daily `PaymentAuditScheduler` (`02:30 UTC`) found `SUM(completed refunds) != refunded_amount_minor`.
- **Action:** Immediately pause new checkouts (`PAYMENTS_ENABLED=false`), inspect audit logs (`event = 'payment_daily_audit_drift_detected'`), and reconcile ledger before re-enabling.

### P2: `PaymentWebhookInvalidSignatureBurst`

- **Action:** Confirm `PAYOS_CHECKSUM_KEY` matches PayOS dashboard, verify reverse proxy is not rewriting JSON whitespace/encoding, and inspect source IPs in access logs for spoofing attempts.

### P2: `PaymentReconciliationRecoveredBurst`

- **Action:** Webhooks are failing to arrive; verify Cloudflare/WAF exceptions on `/api/v1/payments/webhooks/payos`, SSL certificate chain, and PayOS webhook delivery logs.

### P2: `PaymentGatewayHighLatencyP95`

- **Action:** Check PayOS API status (`api-merchant.payos.vn`). Checkout timeout is 5s; if errors spike, toggle `PAYMENTS_ENABLED=false` until PayOS recovers.

### P2: `PaymentSchedulerSkipped`

- **Action:** Check Redis health (`quiz_redis_circuit_state`). Once Redis recovers, advisory-locked crons automatically resume on the next interval.
