/**
 * Discriminated union for the polymorphic FK columns used across the
 * schema (`quiz_attempts.context_type` + `context_ref_id`).
 *
 * Each referent is a concrete aggregate that the application code
 * can validate via a repository before persisting a row that points
 * to it. This file is the single source of truth for the closed
 * set of entity kinds that may appear in a polymorphic column; new
 * referents MUST be added here (and to the matching repository +
 * ReferentialValidator) so that the union remains exhaustive.
 *
 * `null` referenceId values are intentionally NOT modeled: a row
 * with a missing referent must omit the entire reference, not
 * store `{ kind: 'attempt', id: null }`. Application code should
 * treat "no referent" as a structural absence, not as a typed
 * reference of `kind: null | id: null`.
 */
import { BaseDomainException } from '@/common/errors/base-domain.exception';

export type ReferencedEntity =
  | { kind: 'attempt'; id: string }
  | { kind: 'daily_challenge'; id: string }
  | { kind: 'streak'; id: string }
  | { kind: 'badge'; id: string }
  | { kind: 'admin'; id: string };

/**
 * The subset of `ReferencedEntity` that can serve as
 * `quiz_attempts.context_ref_id`. Currently only `solo` is supported,
 * which carries no referent.
 */
export type QuizAttemptContextReference = never;

/**
 * Application-level error thrown when a referent does not exist in
 * the database at validation time. Distinct from FK-violation
 * errors (which surface later as 23503) so the user sees a clean
 * domain error instead of a raw database constraint failure.
 */
export class ReferencedEntityNotFoundError extends BaseDomainException {
  readonly code = 'REFERENCED_ENTITY_NOT_FOUND';
  public readonly entity: ReferencedEntity;

  constructor(entity: ReferencedEntity) {
    super(`Referenced entity not found: kind=${entity.kind} id=${entity.id}`);
    this.entity = entity;
  }
}

/**
 * Application-level error thrown when the kind/id pair is
 * syntactically malformed (e.g. empty id). Validation runs before
 * the existence check so that "obviously bad" inputs fail fast
 * with a domain error rather than triggering a DB query.
 */
export class ReferencedEntityInvalidError extends BaseDomainException {
  readonly code = 'REFERENCED_ENTITY_INVALID';
  public readonly entity:
    ReferencedEntity | { kind: ReferencedEntity['kind']; id: '' | null | undefined };

  constructor(
    entity: ReferencedEntity | { kind: ReferencedEntity['kind']; id: '' | null | undefined },
    reason: string,
  ) {
    super(`Referenced entity invalid: ${reason} (kind=${entity.kind} id=${String(entity.id)})`);
    this.entity = entity;
  }
}

export function isReferencedEntity(value: unknown): value is ReferencedEntity {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj['id'] !== 'string' || obj['id'].length === 0) return false;
  switch (obj['kind']) {
    case 'attempt':
    case 'daily_challenge':
    case 'streak':
    case 'badge':
    case 'admin':
      return true;
    default:
      return false;
  }
}

export function asReferencedEntity(value: unknown): ReferencedEntity {
  if (typeof value !== 'object' || value === null) {
    throw new ReferencedEntityInvalidError({ kind: 'attempt', id: '' }, 'value is not an object');
  }
  const obj = value as Record<string, unknown>;
  const kind = obj['kind'];
  const id = obj['id'];
  if (typeof id !== 'string' || id.length === 0) {
    throw new ReferencedEntityInvalidError(
      { kind: 'attempt', id: '' },
      'id must be a non-empty string',
    );
  }
  switch (kind) {
    case 'attempt':
    case 'daily_challenge':
    case 'streak':
    case 'badge':
    case 'admin':
      return { kind, id };
    default:
      throw new ReferencedEntityInvalidError(
        { kind: 'attempt', id: '' },
        `unknown kind ${String(kind)}`,
      );
  }
}
