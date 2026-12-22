export type QuizQuestionJoinRow = {
  questionId: string;
  quizVersionId: string;
  position: number;
  questionText: string;
  explanation?: string | null;
  imageUrl: string | null;
  createdAt: string;
  updatedAt: string;
  optionId: string | null;
  optionPosition: number | null;
  optionValue: string | null;
  optionIsCorrect: boolean | null;
  optionExplanation?: string | null;
  optionCreatedAt: string | null;
};

export interface QuizQuestionRepositoryPort {
  getQuestionsByVersionId(quizVersionId: string): Promise<QuizQuestionJoinRow[]>;
  getQuestionById(questionId: string): Promise<QuizQuestionJoinRow[]>;
  getQuestionByPosition(
    quizVersionId: string,
    position: number,
  ): Promise<QuizQuestionJoinRow | null>;
  getQuestionsByIds(questionIds: string[]): Promise<QuizQuestionJoinRow[]>;
  /**
   * @transactional
   * Creates a question with its answer options in a single atomic transaction.
   * If any step fails, the entire operation is rolled back.
   */
  createQuestionWithOptions(params: {
    quizVersionId: string;
    position: number;
    questionText: string;
    explanation?: string | null;
    imageUrl: string | null;
    createdAt: string;
    updatedAt: string;
    answerOptions: {
      position: number;
      value: string;
      isCorrect: boolean;
      explanation?: string | null;
      createdAt: string;
    }[];
  }): Promise<{ questionId: string }>;
  /**
   * @transactional
   * Creates multiple questions with their answer options in a single atomic transaction.
   * All questions and options are created together or not at all.
   */
  createQuestionsWithOptions(
    params: {
      quizVersionId: string;
      position: number;
      questionText: string;
      explanation?: string | null;
      imageUrl: string | null;
      createdAt: string;
      updatedAt: string;
      answerOptions: {
        position: number;
        value: string;
        isCorrect: boolean;
        explanation?: string | null;
        createdAt: string;
      }[];
    }[],
  ): Promise<{ questionIds: string[] }>;

  /**
   * Returns the total number of questions belonging to a quiz version.
   * Used to enforce publish-time business invariants and runtime safety guards.
   */
  countQuestionsByVersionId(quizVersionId: string): Promise<number>;

  /**
   * Updates an existing question's text/image and replaces its answer options atomically.
   */
  updateQuestionWithOptions(params: {
    questionId: string;
    questionText: string;
    explanation?: string | null;
    imageUrl: string | null;
    updatedAt: string;
    answerOptions: {
      position: number;
      value: string;
      isCorrect: boolean;
      explanation?: string | null;
      createdAt: string;
    }[];
  }): Promise<boolean>;

  /**
   * Deletes a question from a draft version and reindexes remaining positions sequentially (1..N).
   */
  deleteQuestionAndReindex(params: {
    quizVersionId: string;
    questionId: string;
    nowIso: string;
  }): Promise<boolean>;
}

export const QUIZ_QUESTION_REPOSITORY_PORT = Symbol('QUIZ_QUESTION_REPOSITORY_PORT');
