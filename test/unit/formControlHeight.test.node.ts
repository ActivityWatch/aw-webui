import fs from 'fs';
import path from 'path';
import { compile } from 'sass';

// ActivityWatch/activitywatch#1430: with Android's text size turned up, a control
// with a fixed height shows only the upper half of its text.
const root = path.join(__dirname, '../..');

/** Selectors of selects and inputs whose rule has a declaration matching `declaration`. */
function selectors(css: string, declaration: RegExp): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => declaration.test(body))
    .flatMap(([, head]) => head.split(',').map(s => s.trim()))
    .filter(s => /\.(custom-select|form-control)(-sm|-lg)?(:not\(textarea\))?$/.test(s));
}

test('no select or input keeps the fixed height Bootstrap gives it', () => {
  const bootstrap = fs.readFileSync(
    path.join(root, 'node_modules/bootstrap/dist/css/bootstrap.css'),
    'utf8'
  );
  const own = compile(path.join(root, 'src/style/style.scss')).css;

  const fixed = selectors(bootstrap, /(^|[\s;])height: calc\(1\.5em/);
  expect(fixed).toContain('.input-group-lg > .form-control:not(textarea)');
  // The same selector, not a similar one: a weaker one would lose to Bootstrap's.
  expect(selectors(own, /(^|[\s;])height: auto/)).toEqual(expect.arrayContaining(fixed));
});
