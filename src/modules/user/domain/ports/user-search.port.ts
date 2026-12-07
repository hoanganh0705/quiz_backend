import type { UserPublicRow } from './user-repository.port';

export type UserSearchResult = UserPublicRow;
export type UsernameSuggestion = UserPublicRow;

export interface UserSearchPort {
  searchUsers(query: string, limit: number, excludeUserId?: string): Promise<UserSearchResult[]>;
  searchUsernameSuggestions(query: string, limit: number): Promise<UsernameSuggestion[]>;
}

export const USER_SEARCH_PORT = Symbol('USER_SEARCH_PORT');
