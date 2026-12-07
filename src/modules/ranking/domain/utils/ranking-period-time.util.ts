/**
 * UTC Period Boundary Helpers (Single Source of Truth)
 *
 * All ranking period boundaries in PostgreSQL (`date_trunc(..., NOW() AT TIME ZONE 'UTC')`)
 * and schedulers operate in UTC. Centralising these helpers prevents local-timezone drift.
 */

export function getDayStartUtc(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function getWeekStartUtc(date: Date): Date {
  const d = getDayStartUtc(date);
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day; // Monday is start of ISO week
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

export function getMonthStartUtc(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}
