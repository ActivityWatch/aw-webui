import { createPinia, setActivePinia } from 'pinia';
import { useCategoryStore } from '~/stores/categories';
import { Category, Rule, classifyEvents, cleanCategory, matchString } from '~/util/classes';
import { parseCategoryImport } from '~/util/importFile';

// Rules with one pattern per field, all of which have to match (ActivityWatch/aw-webui 939).
// The cases are those of aw-core and aw-server-rust, so the page colours what the servers count.
describe('rules with a pattern per field', () => {
  const event = (data: Record<string, any>) => ({
    timestamp: '2026-12-24T12:00:00Z',
    duration: 1,
    data,
  });
  const category = (name: string, rule: any): Category => ({ name: [name], rule: rule as Rule });
  const rdp = { type: 'regex', fields: { app: 'mstsc\\.exe', title: 'office' } };
  const winbox = { type: 'regex', fields: { app: 'winbox', title: 'office' } };
  const matches = (rule: any, data: Record<string, any>) => {
    const inPage = matchString('mstsc.exe office', [category('Hit', rule)], event(data)) !== null;
    const [classified] = classifyEvents([event({ ...data })], [category('Hit', rule)]);
    expect(classified.data.$category[0] === 'Hit').toBe(inPage);
    return inPage;
  };

  test('tell two apps with the same title apart', () => {
    const cats = [category('RDP', rdp), category('Winbox', winbox)];
    const of = (app: string) =>
      matchString(`${app} office`, cats, event({ app, title: 'the office' }))?.name;
    expect(of('mstsc.exe')).toEqual(['RDP']);
    expect(of('winbox64.exe')).toEqual(['Winbox']);
    expect(of('firefox')).toBeUndefined();
  });

  test('need every field, as text', () => {
    expect(matches(rdp, { app: 'mstsc.exe', title: 'office' })).toBe(true);
    expect(matches(rdp, { app: 'mstsc.exe', title: 'home' })).toBe(false);
    expect(matches(rdp, { app: 'mstsc.exe' })).toBe(false);
    expect(matches({ type: 'regex', fields: { app: '5' } }, { app: 5 })).toBe(false);
  });

  test('ignore_case holds for every field', () => {
    const data = { app: 'MSTSC.EXE', title: 'Office' };
    expect(matches(rdp, data)).toBe(false);
    expect(matches({ ...rdp, ignore_case: true }, data)).toBe(true);
  });

  test.each([
    { type: 'regex', fields: {} },
    { type: 'regex', fields: { app: '' } },
    { type: 'regex', fields: { app: 'mstsc', title: '' } },
    { type: 'regex', fields: { app: 'mstsc' }, regex: 'office' },
    { type: 'regex', fields: { app: 'mstsc' }, select_keys: ['title'] },
  ])('match nothing where the servers match nothing: %j', rule => {
    expect(matches(rule, { app: 'mstsc.exe', title: 'office' })).toBe(false);
  });

  test('match no bare string, which names no field', () => {
    expect(matchString('mstsc.exe office', [category('RDP', rdp)])).toBeNull();
  });

  test('reach the servers and survive saving', () => {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([category('RDP', rdp)]);
    // With an empty `regex`: without one, an older aw-server-rust fails the whole query.
    expect(store.classes_for_query).toEqual([[['RDP'], { ...rdp, regex: '' }]]);
    expect(cleanCategory(store.classes[0]).rule).toEqual(rdp);
  });

  test('are left alone when a word is appended', () => {
    setActivePinia(createPinia());
    const store = useCategoryStore();
    store.load([category('RDP', rdp)]);
    store.appendClassRule(store.classes[0].id, 'word');
    expect(store.classes[0].rule).toEqual(rdp);
  });

  test('can be imported', () => {
    const file = (rule: unknown) => JSON.stringify({ categories: [{ name: ['RDP'], rule }] });
    // With an empty `regex`: without one, an older aw-server-rust fails the whole query.
    const rule = { ...rdp, regex: '' };
    expect(parseCategoryImport(file(rdp)).categories).toEqual([{ name: ['RDP'], rule }]);
    expect(parseCategoryImport(file(rule)).categories).toEqual([{ name: ['RDP'], rule }]);
    expect(() => parseCategoryImport(file({ type: 'regex', fields: { app: 5 } }))).toThrow();
    expect(() => parseCategoryImport(file({ type: 'regex', fields: 'app' }))).toThrow();
  });
});
