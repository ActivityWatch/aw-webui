const color = require('~/util/color');

const testClasses = [
  {
    name: ['Test', 'Subtest'],
    rule: { type: 'regex', pattern: 'subtest' },
    data: { color: '#F00' },
  },
  {
    name: ['Test', 'Subtest', 'Subsubtest'],
    rule: { type: 'regex', pattern: 'subsubtest' },
  },
];

test('returns parent category color as fallback', () => {
  const _color = color.getColorFromCategory(testClasses[1], testClasses);
  expect(_color).toEqual('#F00');
});

// ActivityWatch/aw-webui#1328 item 4: Color() throws on these, which stopped the
// summary and Timeline mid-render.
test.each(['#ab', '#12345', 'bluee', 'red; position: fixed'])(
  'an invalid category color %p falls back to the parent color',
  invalid => {
    const classes = [
      { name: ['Work'], rule: { type: 'none' }, data: { color: '#F00' } },
      { name: ['Work', 'Bad'], rule: { type: 'none' }, data: { color: invalid } },
    ];
    expect(color.isValidColor(invalid)).toBe(false);
    expect(color.getColorFromCategory(classes[1], classes)).toEqual('#F00');
  }
);

// ActivityWatch/aw-webui#1464: inherited Object.prototype members are not
// custom colors and must fall through to the generated palette.
test.each(['constructor', 'Constructor', '__proto__'])(
  'getColorFromString ignores the inherited Object.prototype member %p',
  name => {
    const appcolor = color.getColorFromString(name);
    expect(typeof appcolor).toBe('string');
    expect(appcolor).toMatch(/^#[0-9a-f]{3,8}$/i);
  }
);

test('valid color formats are kept', () => {
  for (const valid of ['#abc', '#AABBCC', 'red', 'hsl(10, 50%, 50%)']) {
    expect(color.isValidColor(valid)).toBe(true);
  }
});

// ActivityWatch/aw-webui#1411: one event without url/file threw out of
// VisTimeline.update() and stopped the whole Timeline rendering.
describe('getTitleAttr with missing fields', () => {
  test.each([
    ['web.tab.current', {}],
    ['web.tab.current', { url: 5 }],
    ['app.editor.activity', {}],
    ['app.editor.activity', { file: null }],
  ])('%s with data %j returns an empty title', (type, data) => {
    expect(color.getTitleAttr({ type }, { data } as any)).toEqual('');
  });

  test('present fields still resolve', () => {
    expect(
      color.getTitleAttr({ type: 'web.tab.current' }, {
        data: { url: 'https://www.example.com/a' },
      } as any)
    ).toEqual('example.com');
    expect(
      color.getTitleAttr({ type: 'app.editor.activity' }, { data: { file: '/a/b/c.py' } } as any)
    ).toEqual('c.py');
  });
});

// ActivityWatch/activitywatch#1007, #827: text on a category color has to be
// readable on dark and on light colors.
test.each([
  ['#0B3D91', '#fff'],
  ['#8B0000', '#fff'],
  ['#7CFC00', '#333'],
  ['#ADD8E6', '#333'],
])('text on %s is %s', (background, expected) => {
  expect(color.getReadableTextColor(background)).toBe(expected);
});
