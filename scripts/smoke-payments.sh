#!/usr/bin/env bash
#
# smoke-payments.sh — Staging & Canary verification gate for QuizHub Payments.
#
# Checks:
#   1. Backend /api/v1/health reachable.
#   2. Signed PayOS registration probe (orderCode=123) returns HTTP 200 with
#      unwrapped JSON `{"success":true}` (proves rawBody + HMAC + @SkipResponseEnvelope
#      + WAF/reverse-proxy passthrough).
#   3. Tampered webhook signature returns HTTP 401 (never accepts forged webhooks).
#   4. Optional (when SMOKE_USER_JWT is set):
#      - GET /api/v1/payments/products returns HTTP 200.
#      - When EXPECT_KILL_SWITCH=1: POST /api/v1/payments/orders returns HTTP 503
#        while the webhook probe in step 2 still succeeded with HTTP 200.
#   5. Optional (when CHECK_METRICS=1): /metrics exposes `quiz_payment_*` series.
#
# Environment variables:
#   SMOKE_BASE_URL       Target API origin (default: http://localhost:8080)
#   SMOKE_API_PREFIX     API prefix (default: /api/v1)
#   PAYOS_CHECKSUM_KEY   Required for signed probe verification (read from env, never printed)
#   SMOKE_USER_JWT       Optional bearer token for authenticated catalog/kill-switch checks
#   EXPECT_KILL_SWITCH   Set to 1 to verify PAYMENTS_ENABLED=false rejects orders with 503
#   CHECK_METRICS        Set to 1 to verify /metrics exposes payment metrics
#   METRICS_BEARER_TOKEN Optional bearer token for /metrics scrape
set -euo pipefail

BASE_URL="${SMOKE_BASE_URL:-http://localhost:8080}"
API_PREFIX="${SMOKE_API_PREFIX:-/api/v1}"
WEBHOOK_URL="${BASE_URL}${API_PREFIX}/payments/webhooks/payos"
PRODUCTS_URL="${BASE_URL}${API_PREFIX}/payments/products"
ORDERS_URL="${BASE_URL}${API_PREFIX}/payments/orders"
HEALTH_URL="${BASE_URL}${API_PREFIX}/health"
METRICS_URL="${BASE_URL}/metrics"

step_count=0
fail_count=0

run_step() {
  local label="$1"
  shift
  step_count=$((step_count + 1))
  echo "[smoke-payments] step ${step_count}: ${label}"
  if "$@"; then
    echo "[smoke-payments] step ${step_count}: OK"
    return 0
  else
    local rc=$?
    echo "[smoke-payments] step ${step_count}: FAIL (exit ${rc})" >&2
    fail_count=$((fail_count + 1))
    return "${rc}"
  fi
}

check_health() {
  local code
  code="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "${HEALTH_URL}" 2>/dev/null || true)"
  if [[ "${code}" == "200" || "${code}" == "503" ]]; then
    return 0
  fi
  echo "[smoke-payments] unexpected health HTTP ${code:-000} from ${HEALTH_URL}" >&2
  return 1
}

build_signed_probe_payload() {
  node -e '
    const crypto = require("node:crypto");
    const key = process.env.PAYOS_CHECKSUM_KEY || "";
    if (!key) {
      console.error("PAYOS_CHECKSUM_KEY is required");
      process.exit(2);
    }
    const data = {
      orderCode: 123,
      amount: 3000,
      description: "VQRIO123",
      reference: "SMOKE_PROBE_" + Date.now(),
      currency: "VND",
    };
    const canonical = Object.keys(data)
      .sort()
      .map((k) => `${k}=${data[k] ?? ""}`)
      .join("&");
    const signature = crypto.createHmac("sha256", key).update(canonical).digest("hex");
    process.stdout.write(JSON.stringify({
      code: "00",
      desc: "success",
      success: true,
      data,
      signature,
    }));
  '
}

check_signed_webhook_probe() {
  if [[ -z "${PAYOS_CHECKSUM_KEY:-}" ]]; then
    echo "[smoke-payments] PAYOS_CHECKSUM_KEY not set — export it before running" >&2
    return 1
  fi

  local payload body_file code
  payload="$(build_signed_probe_payload)"
  body_file="$(mktemp)"

  code="$(curl -sS --max-time 5 -X POST "${WEBHOOK_URL}" \
    -H "Content-Type: application/json" \
    -d "${payload}" \
    -o "${body_file}" \
    -w '%{http_code}' 2>/dev/null || true)"

  if [[ "${code}" != "200" ]]; then
    echo "[smoke-payments] webhook probe returned HTTP ${code:-000}; body: $(cat "${body_file}")" >&2
    rm -f "${body_file}"
    return 1
  fi

  if ! node -e '
    const fs = require("node:fs");
    const parsed = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    if (parsed.success !== true || "data" in parsed) {
      console.error("Expected unwrapped {\"success\":true}, got:", JSON.stringify(parsed));
      process.exit(1);
    }
  ' "${body_file}"; then
    rm -f "${body_file}"
    return 1
  fi

  rm -f "${body_file}"
  return 0
}

check_invalid_signature_rejected() {
  local code
  code="$(curl -sS --max-time 5 -X POST "${WEBHOOK_URL}" \
    -H "Content-Type: application/json" \
    -d '{"code":"00","desc":"success","success":true,"data":{"orderCode":123,"amount":3000,"description":"VQRIO123","reference":"BAD_SIG","currency":"VND"},"signature":"0000000000000000000000000000000000000000000000000000000000000000"}' \
    -o /dev/null \
    -w '%{http_code}' 2>/dev/null || true)"

  if [[ "${code}" == "401" ]]; then
    return 0
  fi
  echo "[smoke-payments] expected HTTP 401 for invalid signature, got ${code:-000}" >&2
  return 1
}

check_authenticated_endpoints() {
  if [[ -z "${SMOKE_USER_JWT:-}" ]]; then
    echo "[smoke-payments] SMOKE_USER_JWT not set — skipping authenticated catalog/kill-switch checks"
    return 0
  fi

  local code
  code="$(curl -sS --max-time 5 -H "Authorization: Bearer ${SMOKE_USER_JWT}" \
    -o /dev/null -w '%{http_code}' "${PRODUCTS_URL}" 2>/dev/null || true)"
  if [[ "${code}" != "200" ]]; then
    echo "[smoke-payments] GET ${PRODUCTS_URL} returned HTTP ${code:-000}" >&2
    return 1
  fi

  if [[ "${EXPECT_KILL_SWITCH:-0}" == "1" ]]; then
    local ks_code
    ks_code="$(curl -sS --max-time 5 -X POST "${ORDERS_URL}" \
      -H "Authorization: Bearer ${SMOKE_USER_JWT}" \
      -H "Idempotency-Key: smoke-killswitch-$(date +%s)" \
      -H "Content-Type: application/json" \
      -d '{"productSku":"coin_pack_canary_vnd"}' \
      -o /dev/null -w '%{http_code}' 2>/dev/null || true)"
    if [[ "${ks_code}" != "503" ]]; then
      echo "[smoke-payments] kill-switch expected HTTP 503, got ${ks_code:-000}" >&2
      return 1
    fi
    echo "[smoke-payments] kill-switch confirmed: POST /payments/orders -> 503 while webhook probe -> 200"
  fi
  return 0
}

check_metrics() {
  if [[ "${CHECK_METRICS:-0}" != "1" ]]; then
    return 0
  fi
  local body_file code
  body_file="$(mktemp)"
  if [[ -n "${METRICS_BEARER_TOKEN:-}" ]]; then
    code="$(curl -sS --max-time 5 -H "Authorization: Bearer ${METRICS_BEARER_TOKEN}" \
      -o "${body_file}" -w '%{http_code}' "${METRICS_URL}" 2>/dev/null || true)"
  else
    code="$(curl -sS --max-time 5 -o "${body_file}" -w '%{http_code}' "${METRICS_URL}" 2>/dev/null || true)"
  fi

  if [[ "${code}" != "200" ]]; then
    echo "[smoke-payments] /metrics returned HTTP ${code:-000}" >&2
    rm -f "${body_file}"
    return 1
  fi

  for metric in \
    "quiz_payment_orders_created_total" \
    "quiz_payment_fulfillment_failed_total" \
    "quiz_payment_requires_review_total" \
    "quiz_payment_webhook_invalid_sig_total" \
    "quiz_payment_reconciliation_recovered_total" \
    "quiz_payment_audit_drift_total" \
    "quiz_payment_gateway_latency_seconds"; do
    if ! grep -q "${metric}" "${body_file}"; then
      echo "[smoke-payments] missing metric ${metric} on ${METRICS_URL}" >&2
      rm -f "${body_file}"
      return 1
    fi
  done

  rm -f "${body_file}"
  return 0
}

main() {
  echo "[smoke-payments] targeting ${BASE_URL}"
  run_step "health check (${HEALTH_URL})" check_health || true
  run_step "signed PayOS probe orderCode=123 (${WEBHOOK_URL})" check_signed_webhook_probe || true
  run_step "invalid signature rejection (HTTP 401)" check_invalid_signature_rejected || true
  run_step "authenticated catalog / kill-switch check" check_authenticated_endpoints || true
  run_step "prometheus payment metrics check" check_metrics || true

  echo
  if [[ ${fail_count} -eq 0 ]]; then
    echo "[smoke-payments] PASS — ${step_count}/${step_count} steps succeeded"
    exit 0
  fi
  echo "[smoke-payments] FAIL — ${fail_count} of ${step_count} steps failed" >&2
  exit 1
}

main "$@"
