import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { AuditLogService } from '@/common/audit/audit-log.service';
import { isUuid } from '@/common/pipes/parse-uuid-or-slug.pipe';
import { hasOwn } from '@/common/utils/object.util';
import { buildSlug } from '@/common/utils/slug.util';
import { normalizeNullableText } from '@/common/utils/text.util';

import { QuizNotFoundError } from '../errors';
import { QuizCreatedEvent, QuizDeletedEvent, QuizUpdatedEvent } from '../events/quiz-domain.events';
import { normalizeLinkIds } from '../links/quiz-link-ids';
import { QuizPolicy } from '../policies/quiz.policy';
import { QUIZ_DOMAIN_EVENT_BUS } from '../ports/quiz-domain-event-bus.port';
import { QUIZ_REPOSITORY_PORT } from '../ports/quiz-repository.port';
import { normalizeQuizSlug } from '../slug/quiz-slug';

import { QuizQueryService } from './quiz-query.service';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { QuizDomainEventBusPort } from '../ports/quiz-domain-event-bus.port';
import type {
  QuizRepositoryPort,
  QuizTagRow,
  QuizWithPublishedVersionRow,
} from '../ports/quiz-repository.port';
import type { CreateQuizCommand, UpdateQuizCommand } from '../types';

/**
 * QuizCommandService — Command orchestration for the Quiz aggregate.
 *
 * Responsibilities:
 *  - Create, update, and soft-delete quizzes
 *  - Enforce ownership and authorization rules for mutating operations
 *  - Normalize and validate input before persisting
 *  - Emit domain events for downstream consumers
 *
 * Never returns raw repository rows — always fetches fresh state via QuizQueryService.
 */
@Injectable()
export class QuizCommandService {
  constructor(
    @Inject(QUIZ_REPOSITORY_PORT) private readonly quizRepository: QuizRepositoryPort,
    private readonly quizQueryService: QuizQueryService,
    @Inject(QUIZ_DOMAIN_EVENT_BUS) private readonly eventBus: QuizDomainEventBusPort,
    private readonly auditLogService: AuditLogService,
    @InjectPinoLogger(QuizCommandService.name) private readonly logger: PinoLogger,
  ) {}

  private async refetchQuiz(quizId: string): Promise<{
    row: QuizWithPublishedVersionRow;
    tags: QuizTagRow[];
  }> {
    const row = await this.quizRepository.getQuizWithPublishedVersionById(quizId, {
      usePrimary: true,
      includeHidden: true,
    });
    if (!row) {
      throw new QuizNotFoundError();
    }
    const tags = await this.quizRepository.getTagsForQuiz(quizId, { usePrimary: true });
    return { row, tags };
  }

  async createQuiz(
    user: JwtPayload,
    command: CreateQuizCommand,
  ): Promise<{ row: QuizWithPublishedVersionRow; tags: QuizTagRow[] }> {
    QuizPolicy.assertCanCreate(user);

    const title = command.title.trim();
    const slug = command.slug ?? buildSlug(title);
    const normalizedSlug = normalizeQuizSlug(slug);
    const description = normalizeNullableText(command.description) ?? null;
    const requirements = normalizeNullableText(command.requirements) ?? null;
    const imageUrl = normalizeNullableText(command.imageUrl) ?? null;
    const imagePublicId = normalizeNullableText(command.imagePublicId) ?? null;
    const categoryId = command.categoryId ?? null;
    const tagIds = normalizeLinkIds(command.tagIds);
    const nowIso = new Date().toISOString();

    const { row, tags } = await this.quizRepository.createQuizWithInitialVersion({
      creatorId: command.creatorId,
      title,
      slug: normalizedSlug,
      description,
      requirements,
      imageUrl,
      imagePublicId,
      isFeatured: command.isFeatured,
      isHidden: command.isHidden,
      initialVersion: command.initialVersion,
      categoryId,
      tagIds,
      nowIso,
    });

    const quizId = row.quizId;

    this.logger.info({ event: 'quiz_created', quizId, userId: user.sub });

    this.eventBus.emitQuizCreated(new QuizCreatedEvent(quizId, user.sub, normalizedSlug, nowIso));

    return { row, tags };
  }

  async updateQuiz(
    quizId: string,
    user: JwtPayload,
    command: UpdateQuizCommand,
  ): Promise<{ row: QuizWithPublishedVersionRow; tags: QuizTagRow[] }> {
    const quiz = await this.quizQueryService.getActiveQuizRecordById(quizId);
    QuizPolicy.assertCanEdit(quiz.creatorId, user);

    const patch: Partial<{
      title: string;
      description: string | null;
      slug: string;
      requirements: string | null;
      imageUrl: string | null;
      imagePublicId: string | null;
      isFeatured: boolean;
      isHidden: boolean;
    }> = {};

    if (hasOwn(command, 'title') && command.title !== undefined) {
      patch.title = command.title.trim();
    }

    if (hasOwn(command, 'description')) {
      patch.description = normalizeNullableText(command.description);
    }

    if (hasOwn(command, 'slug') && command.slug !== undefined) {
      patch.slug = normalizeQuizSlug(command.slug);
    }

    if (hasOwn(command, 'requirements')) {
      patch.requirements = normalizeNullableText(command.requirements);
    }

    if (hasOwn(command, 'imageUrl')) {
      patch.imageUrl = normalizeNullableText(command.imageUrl);
    }

    if (hasOwn(command, 'imagePublicId')) {
      patch.imagePublicId = normalizeNullableText(command.imagePublicId);
    }

    if (hasOwn(command, 'isFeatured') && command.isFeatured !== undefined) {
      patch.isFeatured = command.isFeatured;
    }

    if (hasOwn(command, 'isHidden') && command.isHidden !== undefined) {
      patch.isHidden = command.isHidden;
    }

    const hasCategoryId = hasOwn(command, 'categoryId');
    const hasTagIds = hasOwn(command, 'tagIds');

    const categoryId = hasCategoryId ? (command.categoryId ?? null) : undefined;
    const tagIds = hasTagIds ? normalizeLinkIds(command.tagIds ?? undefined) : null;

    if (Object.keys(patch).length === 0 && !hasCategoryId && !hasTagIds) {
      return this.refetchQuiz(quizId);
    }

    const nowIso = new Date().toISOString();

    const result = await this.quizRepository.updateQuizWithLinks({
      quizId,
      patch,
      categoryId,
      tagIds,
      nowIso,
    });

    if (!result) {
      return this.refetchQuiz(quizId);
    }

    this.logger.info({ event: 'quiz_updated', quizId, userId: user.sub });

    this.eventBus.emitQuizUpdated(new QuizUpdatedEvent(quizId, user.sub, nowIso));

    return result;
  }

  async adminUpdatePrivilegedFields(
    quizIdOrSlug: string,
    command: UpdateQuizCommand,
    actor?: JwtPayload,
  ): Promise<{ row: QuizWithPublishedVersionRow; tags: QuizTagRow[] }> {
    let quizId: string;
    if (isUuid(quizIdOrSlug)) {
      const quiz = await this.quizQueryService.getActiveQuizRecordById(quizIdOrSlug);
      quizId = quiz.quizId;
    } else {
      const normalizedSlug = normalizeQuizSlug(quizIdOrSlug);
      const row = await this.quizRepository.getQuizWithPublishedVersionBySlug(normalizedSlug, {
        includeHidden: true,
      });
      if (!row) {
        throw new QuizNotFoundError();
      }
      quizId = row.quizId;
    }

    const patch: Partial<{
      isFeatured: boolean;
      isHidden: boolean;
    }> = {};

    if (hasOwn(command, 'isFeatured') && command.isFeatured !== undefined) {
      patch.isFeatured = command.isFeatured;
    }
    if (hasOwn(command, 'isHidden') && command.isHidden !== undefined) {
      patch.isHidden = command.isHidden;
    }

    if (Object.keys(patch).length === 0) {
      return this.refetchQuiz(quizId);
    }

    const nowIso = new Date().toISOString();
    const actorId = actor?.sub ?? 'admin';

    const result = await this.quizRepository.updateQuizWithLinks({
      quizId,
      patch,
      tagIds: null,
      nowIso,
    });

    if (!result) {
      return this.refetchQuiz(quizId);
    }

    this.logger.info({ event: 'quiz_admin_privileged_fields_updated', quizId, actorId, patch });

    try {
      await this.auditLogService.record({
        eventType: 'quiz.admin_updated',
        domain: 'quiz',
        action: 'quiz.admin_updated',
        actorId,
        metadata: {
          quizId,
          ...patch,
        },
        createdAt: nowIso,
      });
    } catch (error) {
      this.logger.error({
        event: 'quiz_admin_update_audit_write_failed',
        quizId,
        actorId,
        message: error instanceof Error ? error.message : 'unknown',
      });
    }

    this.eventBus.emitQuizUpdated(new QuizUpdatedEvent(quizId, actorId, nowIso));

    return result;
  }

  async softDeleteQuizById(quizId: string, user: JwtPayload): Promise<{ message: string }> {
    const quiz = await this.quizQueryService.getActiveQuizRecordById(quizId);
    QuizPolicy.assertCanDelete(quiz.creatorId, user);

    const nowIso = new Date().toISOString();

    await this.quizRepository.softDeleteQuiz(quizId, nowIso);

    this.logger.info({ event: 'quiz_deleted', quizId, userId: user.sub });

    try {
      await this.auditLogService.record({
        eventType: 'quiz.deleted',
        domain: 'quiz',
        action: 'quiz.deleted',
        actorId: user.sub,
        metadata: {
          quizId,
          creatorId: quiz.creatorId,
          wasAdminOverride: quiz.creatorId !== user.sub,
        },
        createdAt: nowIso,
      });
    } catch (error) {
      this.logger.error({
        event: 'quiz_deletion_audit_write_failed',
        quizId,
        userId: user.sub,
        message: error instanceof Error ? error.message : 'unknown',
      });
    }

    this.eventBus.emitQuizDeleted(new QuizDeletedEvent(quizId, user.sub, nowIso));

    return { message: 'Quiz deleted successfully' };
  }
}
