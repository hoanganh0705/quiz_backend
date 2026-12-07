import { hasPermission, Permission } from '@/common/authorization/permissions';

import { canEditQuizVersion, canManageOwnOrAny } from '../../authz/quiz-authorization.helper';
import { QuizForbiddenError, QuizVersionImmutableError } from '../errors';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { QuizVersionStatus } from '../../types/quiz.types';

/**
 * Pure, stateless transition guards for the quiz version lifecycle.
 *
 * Lifecycle: draft → published → archived
 *
 * Publish authorization lives in `QuizVersionPolicy.assertCanPublish` (single
 * source of truth); this module only owns edit-transition resolution.
 *
 *  - Only `draft` versions can be edited in place.
 *  - `published` versions are immutable; editing forks a new draft.
 *  - `archived` versions are immutable.
 */

export type EditTransitionResult = 'edit' | 'draft-from-published';

/**
 * Returns 'edit' for draft edits, 'draft-from-published' for published rewrites.
 * Throws domain errors on all invalid transitions.
 */
export function assertCanEditOrDraftFrom(
  status: QuizVersionStatus,
  isOwner: boolean,
  user: JwtPayload,
): EditTransitionResult {
  const canEditOwn = hasPermission(user.role, Permission.QUIZ_VERSION_EDIT_OWN);
  const canEditAny = hasPermission(user.role, Permission.QUIZ_VERSION_EDIT_ANY);

  if (status === 'archived') {
    throw new QuizVersionImmutableError('Archived versions are immutable and cannot be edited');
  }

  if (status === 'published') {
    const canCreateDraft = canManageOwnOrAny({
      isOwner,
      canManageAny: canEditAny,
      canManageOwn: canEditOwn,
    });
    if (!canCreateDraft) {
      throw new QuizForbiddenError(
        'You do not have permission to create a draft from this version',
      );
    }
    return 'draft-from-published';
  }

  // status === 'draft'
  if (!canEditQuizVersion({ status, isOwner, canEditAny, canEditOwn })) {
    throw new QuizForbiddenError('Only draft versions can be edited');
  }

  return 'edit';
}

/**
 * Returns true when publishing is already a no-op (already published).
 */
export function isAlreadyPublished(status: QuizVersionStatus): boolean {
  return status === 'published';
}
