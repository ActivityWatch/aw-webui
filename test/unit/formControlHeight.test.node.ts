import path from 'path';
import postcss, { Rule } from 'postcss';
import { compile } from 'sass';

// ActivityWatch/activitywatch#1430: with Android's text size turned up, a control
// with a fixed height shows only the upper half of its text.
const root = path.join(__dirname, '../..');

function css(file: string): string {
  return compile(path.join(root, 'src/style', file), {
    loadPaths: [path.join(root, 'node_modules')],
    quietDeps: true,
    logger: { warn: () => undefined },
  }).css;
}

test.each(['bootstrap.scss', 'style.scss'])('%s: no select or input has a fixed height', file => {
  const fixed: string[] = [];
  postcss.parse(css(file)).walkDecls('height', decl => {
    if (decl.value !== 'auto') fixed.push(...(decl.parent as Rule).selectors);
  });
  // Color fields hold no text, and floating labels are not used.
  const text = fixed.filter(s => !/form-control-color|form-floating/.test(s));
  expect(
    text.filter(s => /\.(form-select|form-control)(-sm|-lg)?(:not\([^)]*\))?$/.test(s))
  ).toEqual([]);
});

test('the controls are still there to be checked', () => {
  const styles = css('bootstrap.scss');
  for (const name of ['.form-select', '.form-control', '.input-group-lg > .form-control'])
    expect(styles).toContain(name);
});
