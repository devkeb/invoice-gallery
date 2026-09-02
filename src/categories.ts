import type { Category } from './types';

export const HOME_CATEGORY_ID = 'home';
export const BUSINESS_CATEGORY_ID = 'business';

const defaults: Category[] = [
  { id: HOME_CATEGORY_ID, name: 'Home', description: '', parentId: null, createdAt: '1970-01-01T00:00:00.000Z' },
  { id: BUSINESS_CATEGORY_ID, name: 'Business', description: '', parentId: null, createdAt: '1970-01-01T00:00:00.000Z' },
];

export function createDefaultCategories(): Category[] {
  return defaults.map(category => ({ ...category }));
}
