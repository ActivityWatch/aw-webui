import { mount } from '@vue/test-utils';
import fs from 'fs';
import path from 'path';
import Icon from '~/components/IconPlaceholder.vue';

// IconPlaceholder maps the names used in templates to Font Awesome icons and renders
// an empty placeholder for a name it doesn't know.
const isRegistered = (name: string) => mount(Icon, { props: { name } }).find('svg').exists();

test('Report registers every icon its template uses', () => {
  const template = fs.readFileSync(path.join(__dirname, '../../src/views/Report.vue'), 'utf8');
  // Matches `icon(name=…)`, Pug class forms like `icon.me-1(name=…)` and `name`
  // after other attributes; not `b-icon`.
  const used = [
    ...template.matchAll(/(?<![\w-])icon(?:\.[\w-]+)*\([^)]*?\bname="([a-z0-9-]+)"/g),
  ].map(m => m[1]);
  expect(used).toContain('save');
  expect(isRegistered('no-such-icon')).toBe(false);
  expect(used.filter(name => !isRegistered(name))).toEqual([]);
});
