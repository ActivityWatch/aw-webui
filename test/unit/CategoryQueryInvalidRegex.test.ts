import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';

jest.mock('~/util/awclient', () => ({ getClient: jest.fn() }));

function sent(rules: { name: string; regex: string }[]) {
  setActivePinia(createPinia());
  const store = useCategoryStore();
  store.load(
    rules.map(r => ({ name: [r.name], rule: { type: 'regex' as const, regex: r.regex } }))
  );
  return Object.fromEntries(store.classes_for_query.map(([name, rule]) => [name[0], rule]));
}

describe('classes_for_query with uncompilable regexes (#1482)', () => {
  it('sends an unclosed class as none so the server does not reject the query', () => {
    const q = sent([
      { name: 'good', regex: 'code' },
      { name: 'bad', regex: '[' },
    ]);
    expect(q.good).toEqual({ type: 'regex', regex: 'code' });
    expect(q.bad).toEqual({ type: 'none' });
  });

  it('keeps the broken rule in the store so it stays editable', () => {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([{ name: ['bad'], rule: { type: 'regex', regex: '(' } }]);
    expect(store.classes[0].rule).toMatchObject({ type: 'regex', regex: '(' });
  });

  it('still sends server-valid inline-flag patterns', () => {
    const q = sent([{ name: 'ci', regex: '(?i)github' }]);
    expect(q.ci).toEqual({ type: 'regex', regex: '(?i)github' });
  });
});
