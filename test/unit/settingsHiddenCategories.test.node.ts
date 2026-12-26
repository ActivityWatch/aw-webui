import { cleanCategoryPaths } from '~/stores/settings';

describe('cleanCategoryPaths', () => {
  test('keeps well-formed category paths', () => {
    expect(cleanCategoryPaths([['Uncategorized'], ['Work', 'Code']])).toEqual([
      ['Uncategorized'],
      ['Work', 'Code'],
    ]);
  });

  test('drops malformed entries instead of sending them to the query', () => {
    expect(cleanCategoryPaths([[], ['ok'], 'Work', [1], null, ['a', 2]])).toEqual([['ok']]);
    expect(cleanCategoryPaths('Work')).toEqual([]);
    expect(cleanCategoryPaths(undefined)).toEqual([]);
  });
});
