import fs from 'fs';
import path from 'path';
import postcss, { AtRule, Rule } from 'postcss';
import { compile } from 'sass';

// ActivityWatch/activitywatch#1430: with Android's text size turned up, a control
// with a fixed height shows only the upper half of its text.
const root = path.join(__dirname, '../..');

/** Selectors of selects and inputs with a matching height, in `media` or outside any. */
function selectors(css: string, height: RegExp, media?: string): string[] {
  const found: string[] = [];
  postcss.parse(css).walkDecls('height', decl => {
    const rule = decl.parent as Rule;
    const around = rule.parent.type === 'atrule' ? (rule.parent as AtRule).params : undefined;
    if (height.test(decl.value) && around === media) found.push(...rule.selectors);
  });
  return found.filter(s => /\.(custom-select|form-control)(-sm|-lg)?(:not\(textarea\))?$/.test(s));
}

test('on touch screens, and only there, no select or input keeps the fixed height of Bootstrap', () => {
  const bootstrap = fs.readFileSync(
    path.join(root, 'node_modules/bootstrap/dist/css/bootstrap.css'),
    'utf8'
  );
  const own = compile(path.join(root, 'src/style/style.scss')).css;

  const fixed = selectors(bootstrap, /^calc\(1\.5em/);
  expect(fixed).toContain('.input-group-lg > .form-control:not(textarea)');
  // The same selector, not a similar one: a weaker one would lose to Bootstrap's.
  expect(selectors(own, /^auto$/, '(any-pointer: coarse)')).toEqual(expect.arrayContaining(fixed));
  expect(selectors(own, /^auto$/)).toEqual([]);
});
