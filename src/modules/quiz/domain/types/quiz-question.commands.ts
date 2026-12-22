export type AnswerOptionCommand = {
  position: number;
  value: string;
  isCorrect: boolean;
  explanation?: string | null;
};

export type CreateQuizQuestionCommand = {
  quizVersionId: string;
  position: number;
  questionText: string;
  explanation?: string | null;
  imageUrl: string | null;
  answerOptions: AnswerOptionCommand[];
};

export type CreateQuizQuestionsCommand = {
  quizVersionId: string;
  questions: {
    position: number;
    questionText: string;
    explanation?: string | null;
    imageUrl: string | null;
    answerOptions: AnswerOptionCommand[];
  }[];
};

export type UpdateQuizQuestionCommand = {
  questionText: string;
  explanation?: string | null;
  imageUrl: string | null;
  answerOptions: AnswerOptionCommand[];
};
