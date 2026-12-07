export type CategoryCursorPayload = {
  createdAt: string;
  name?: string;
  categoryId: string;
  sort?: 'name' | 'createdAt';
  direction?: 'asc' | 'desc';
};
