import { readFileSync } from 'fs';
import { resolve } from 'path';
import { createPinia, setActivePinia } from 'pinia';
import CustomVisualization from '~/visualizations/CustomVisualization.vue';
import { useActivityStore } from '~/stores/activity';
import { getBasePath } from '~/util/basePath';

describe('the web UI under a path, behind a reverse proxy', () => {
  afterEach(() => window.history.replaceState({}, '', '/'));

  test.each([
    ['/', ''],
    ['/index.html', ''],
    ['/awdash/', '/awdash'],
    ['/awdash/index.html', '/awdash'],
    ['/tools/awdash/', '/tools/awdash'],
    // never `//name`, which would be another host
    ['//', ''],
    ['//example.com/', '/example.com'],
  ])('%s is served from "%s"', (pathname, base) => {
    expect(getBasePath({ pathname })).toBe(base);
  });

  test.each([
    ['/', '/pages/mine/?'],
    ['/awdash/', '/awdash/pages/mine/?'],
  ])('a custom visualization opened from %s loads %s', (pathname, expected) => {
    window.history.replaceState({}, '', pathname);
    setActivePinia(createPinia());
    useActivityStore().query_options = {
      host: 'pc',
      timeperiod: { start: '2026-12-31T00:00:00Z', length: [1, 'day'] },
    } as any;
    const src = (CustomVisualization as any).computed.src.call({ visname: 'mine', title: 'Mine' });
    expect(src.startsWith(window.location.origin + expected)).toBe(true);
  });

  test('the build asks for its files relative to the page', () => {
    const read = (file: string) => readFileSync(resolve(__dirname, '../..', file), 'utf8');
    expect(read('vue.config.js')).toMatch(/^ {2}publicPath: '\.\/',$/m);
    expect(read('index.html')).not.toMatch(/(src|href)="\//);
  });
});
