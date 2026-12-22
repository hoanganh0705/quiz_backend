import { hydrateQuestions } from '../infrastructure/repositories/hydrators/quiz-question.hydrator';

import { deriveQuizQuestionType } from './quiz-question-type.util';

import type { QuizQuestionJoinRow } from '../domain/ports/quiz-question-repository.port';
import type { QuizQuestionAuthorDto } from '../dto/response/quiz-question-author.dto';
import type { HydratedQuizQuestion } from '../infrastructure/repositories/hydrators/quiz-question.hydrator';

/**
 * Pure stateless mapper — no DI needed.
 * Translates flat QuizQuestionJoinRow join results into structured
 * QuizQuestionAuthorDto[] (author view — includes the `isCorrect` flag on
 * each option).
 */
export class QuizQuestionAuthorResponseMapper {
  static toAuthorQuestionResponses(rows: QuizQuestionJoinRow[]): QuizQuestionAuthorDto[] {
    if (rows.length === 0) {
      return [];
    }

    const questions = hydrateQuestions(rows);
    return questions.map((q) => QuizQuestionAuthorResponseMapper.toAuthorQuestionResponse(q));
  }

  private static toAuthorQuestionResponse(question: HydratedQuizQuestion): QuizQuestionAuthorDto {
    return {
      questionId: question.questionId,
      quizVersionId: question.quizVersionId,
      position: question.position,
      questionText: question.questionText,
      explanation: question.explanation,
      imageUrl: question.imageUrl,
      createdAt: question.createdAt,
      updatedAt: question.updatedAt,
      questionType: deriveQuizQuestionType(question.answerOptions),
      answerOptions: question.answerOptions.map((option) => ({
        optionId: option.optionId,
        position: option.position,
        value: option.value,
        isCorrect: option.isCorrect,
        explanation: option.explanation,
        createdAt: option.createdAt,
      })),
    };
  }
}
