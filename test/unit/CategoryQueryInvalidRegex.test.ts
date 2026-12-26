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
    // Read the getter first: it must send none without mutating the stored rule.
    expect(store.classes_for_query[0][1]).toEqual({ type: 'none' });
    expect(store.classes[0].rule).toMatchObject({ type: 'regex', regex: '(' });
  });

  it('still sends everything the servers accept that JS cannot compile as written', () => {
    // Server-valid patterns: JS would throw on each of these verbatim.
    const patterns = [
      '(?i)github',
      '(?i)(?m)github',
      'GitHub|(?i)gitlab',
      '(?-i)x',
      '(?i-s)x',
      '(?i:x)y',
      '(?P<name>x)',
      '(?P<name>x)(?P=name)',
      '(?#browser)Firefox',
      '(?x)github # (',
      '(?ix: a # [ \n )',
      '(a)?(?(1)b|c)',
      '(?P<q>x)?y(?(q)z)',
    ];
    const q = sent(patterns.map((regex, i) => ({ name: `r${i}`, regex })));
    patterns.forEach((regex, i) => expect(q[`r${i}`]).toEqual({ type: 'regex', regex }));
  });

  it('still sends a pattern with a broken group beside a valid flag group as none', () => {
    const q = sent([{ name: 'bad', regex: '(?i)[' }]);
    expect(q.bad).toEqual({ type: 'none' });
  });

  it('still sends atomic groups and possessive quantifiers', () => {
    const patterns = ['Notepad++', 'a*+b', 'colou?+r', 'x{2}+', '(?>Firefox|Chrome)'];
    const q = sent(patterns.map((regex, i) => ({ name: `r${i}`, regex })));
    patterns.forEach((regex, i) => expect(q[`r${i}`]).toEqual({ type: 'regex', regex }));
  });

  it('still sends server-valid inline-flag patterns', () => {
    const q = sent([{ name: 'ci', regex: '(?i)github' }]);
    expect(q.ci).toEqual({ type: 'regex', regex: '(?i)github' });
  });

  it('tracks backslash escaping when rewriting server-side regex constructs', () => {
    const q = sent([
      // Escaped literal `(` followed by `?#` is NOT a comment group.
      { name: 'escaped_comment', regex: '\\(?#([0-9]+)\\)?' },
      // Escaped backslash before real comment group IS a comment group.
      { name: 'double_backslash_comment', regex: '\\\\(?#comment)foo' },
      // Escaped literal `(` followed by `?i)` leaves an unmatched `)` — invalid on both servers.
      { name: 'escaped_flag_unmatched', regex: 'a\\(?i)b' },
    ]);
    expect(q.escaped_comment).toEqual({ type: 'regex', regex: '\\(?#([0-9]+)\\)?' });
    expect(q.double_backslash_comment).toEqual({ type: 'regex', regex: '\\\\(?#comment)foo' });
    expect(q.escaped_flag_unmatched).toEqual({ type: 'none' });
  });

  it('checks each pattern of a rule with one per field', () => {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    const rule = (fields: Record<string, string>) => ({ type: 'regex' as const, fields });
    store.load([
      { name: ['good'], rule: rule({ app: 'Notepad++', title: '(?i)todo' }) },
      { name: ['bad'], rule: rule({ app: 'Code', title: '[' }) },
    ]);
    const q = Object.fromEntries(store.classes_for_query.map(([name, r]) => [name[0], r]));
    expect(q.good).toEqual({
      type: 'regex',
      regex: '',
      fields: { app: 'Notepad++', title: '(?i)todo' },
    });
    expect(q.bad).toEqual({ type: 'none' });
  });
});
