import type { QuizQuestionType } from '../dto/request/create-quiz-question.dto';

export function deriveQuizQuestionType(
  options: readonly { value: string; isCorrect: boolean }[],
): QuizQuestionType {
  if (options.length === 2) {
    const normalized = new Set(options.map((o) => o.value.trim().toLowerCase()));
    if (normalized.has('true') && normalized.has('false')) {
      return 'true_false';
    }
  }
  const correctCount = options.filter((o) => o.isCorrect).length;
  return correctCount > 1 ? 'multiple_choice' : 'single_choice';
}
