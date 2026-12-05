import type {
  badgeCategory,
  badgeRuleType,
  badgeType,
  paymentProductType,
  quizDifficulty,
  quizInstanceStatus,
  quizVersionStatus,
  tournamentStatus,
  userRole,
} from '@/core/database/schema';
import type { CliDb, CliTx } from '../../shared/cli-db';

export type SeedDb = CliDb;
export type SeedTx = CliTx;

export type UserRole = (typeof userRole.enumValues)[number];
export type BadgeType = (typeof badgeType.enumValues)[number];
export type BadgeCategory = (typeof badgeCategory.enumValues)[number];
export type BadgeRuleType = (typeof badgeRuleType.enumValues)[number];
export type QuizVersionStatus = (typeof quizVersionStatus.enumValues)[number];
export type QuizDifficulty = (typeof quizDifficulty.enumValues)[number];
export type TournamentStatus = (typeof tournamentStatus.enumValues)[number];
export type QuizInstanceStatus = (typeof quizInstanceStatus.enumValues)[number];
export type PaymentProductType = (typeof paymentProductType.enumValues)[number];

export type SeedSummary = {
  domain: string;
  inserted: number;
  updated: number;
  skipped: number;
};

export type SeedContext = {
  nowIso: string;
};

export type SeedDomain = {
  domain: string;
  run: (tx: SeedTx, ctx: SeedContext) => Promise<SeedSummary[]>;
};

export type UserSeedProfile = {
  email: string;
  username: string;
  passwordEnvVar: 'SEED_ADMIN_PASSWORD' | 'SEED_MODERATOR_PASSWORD' | 'SEED_USER_PASSWORD';
  role: UserRole;
  displayName: string;
  bio: string;
  avatarUrl: string;
  settings?: Record<string, unknown>;
};

export type RawUserSeed = Omit<UserSeedProfile, 'passwordEnvVar'> & {
  password: string;
};

export type NormalizedUserSeed = {
  email: string;
  username: string;
  password: string;
  role: UserRole;
  displayName: string;
  bio: string;
  avatarUrl: string;
  settings: Record<string, unknown>;
};

export type RawCategorySeed = {
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
};

export type NormalizedCategorySeed = {
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
};

export type RawTagSeed = {
  name: string;
  slug: string;
};

export type NormalizedTagSeed = {
  name: string;
  slug: string;
};

export type BadgeRuleSeed = {
  ruleId: string;
  ruleType: BadgeRuleType;
  priority?: number;
  config: Record<string, unknown>;
  isActive?: boolean;
};

export type RawBadgeSeed = {
  slug: string;
  category: BadgeCategory;
  type: BadgeType;
  name: string;
  description: string;
  iconUrl?: string;
  isActive: boolean;
  rules: BadgeRuleSeed[];
};

export type PaymentProductSeed = {
  sku: string;
  productType: PaymentProductType;
  name: string;
  description: string;
  currency: string;
  amountMinor: number;
  grantConfig: Record<string, unknown>;
  isActive: boolean;
  sortOrder: number;
};

export type QuizSeed = {
  slug: string;
  title: string;
  description: string | null;
  creatorUsername: string;
  isFeatured: boolean;
  isHidden: boolean;
  /** Optional: slug of the category to assign to this quiz. */
  categorySlug?: string;
  /** Optional: tag slugs to assign to this quiz via the join table. */
  tagSlugs?: string[];
  versions: QuizVersionSeed[];
};

export type QuizVersionSeed = {
  versionNumber: number;
  status: QuizVersionStatus;
  difficulty: QuizDifficulty;
  durationMs: number;
  passingScorePercent: number;
  rewardXp: number;
  questions: QuizQuestionSeed[];
};

export type QuizQuestionSeed = {
  position: number;
  questionText: string;
  imageUrl?: string | null;
  answerOptions: QuizAnswerOptionSeed[];
};

export type QuizAnswerOptionSeed = {
  position: number;
  value: string;
  isCorrect: boolean;
};

export type TournamentSeed = {
  title: string;
  description: string | null;
  difficulty: QuizDifficulty;
  status: TournamentStatus;
  prize: string | null;
  startAt: string;
  endAt: string;
  maxParticipants: number | null;
  categorySlug: string | null;
  quizSlugs: string[];
};

export type InstanceSeed = {
  quizSlug: string;
  versionNumber: number;
  hostUsername: string;
  status: QuizInstanceStatus;
  maxPlayers: number | null;
};
