import type { Route } from 'vue-router';

// Repeated query values preserve category boundaries even when a name contains ">".
// Continue reading existing bookmarks that used a single delimiter-separated value.
export function readCategoryFilter(query: Route['query']): string[] | null {
  const path = query.categoryPath;
  if (typeof path === 'string') return [path];
  if (Array.isArray(path) && path.length && path.every(part => typeof part === 'string')) {
    return path;
  }
  return typeof query.category === 'string' && query.category ? query.category.split('>') : null;
}
