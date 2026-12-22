// =============================================================================
// Taxonomy bounded context — relations
//
// Category relations include quizzes and category follows.
//
// Cross-domain relations are imported via live bindings from the barrel
// (`..`) so this file can reference tables that are still inline
// (e.g. `quizzes`) without taking a hard import dependency. The relation
// callbacks in `relations()` are stored as functions, so the live
// bindings resolve at FK/relation-build time.
// =============================================================================

import { relations } from 'drizzle-orm/relations';

import { categories, categoryFollows } from './schema';
import { users } from '../auth/schema';
import { quizzes } from '..';

export const categoriesRelations = relations(categories, ({ many }) => ({
  quizzes: many(quizzes),
  categoryFollows: many(categoryFollows),
}));

export const categoryFollowsRelations = relations(categoryFollows, ({ one }) => ({
  user: one(users, {
    fields: [categoryFollows.userId],
    references: [users.userId],
  }),
  category: one(categories, {
    fields: [categoryFollows.categoryId],
    references: [categories.categoryId],
  }),
}));
