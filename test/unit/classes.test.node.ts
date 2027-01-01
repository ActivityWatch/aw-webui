import * as classes from '~/util/classes';
import { IEvent } from '~/util/interfaces';
import { Category, Rule } from '~/util/classes';

describe('empty category parents', () => {
  test.each([
    [undefined, true],
    [{}, true],
    [{ color: undefined, score: undefined }, true],
    [{ color: null, score: null }, true],
    [{ score: 0 }, false],
    [{ color: '#123456' }, false],
    [{ custom: false }, false],
    [{ custom: '' }, false],
  ])('only considers unset metadata disposable: %j', (data, empty) => {
    expect(classes.isEmptyCategoryParent({ name: ['Parent'], rule: { type: null }, data })).toBe(
      empty
    );
  });

  test('an explicit category is never disposable, even without metadata', () => {
    expect(classes.isEmptyCategoryParent({ name: ['Parent'], rule: { type: 'none' } })).toBe(false);
  });
});

const testClasses: Category[] = [
  { name: ['Test', 'Subtest'], rule: { type: 'regex', regex: 'subtest' } },
  { name: ['Test', 'Subtest', 'Subsubtest'], rule: { type: 'regex', regex: 'subsubtest' } },
];

test('correctly builds hierarchy', () => {
  const result = classes.build_category_hierarchy(testClasses);
  expect(result).toHaveLength(1);
  const cat_root = result[0];
  expect(cat_root.subname).toEqual('Test');
  expect(cat_root.children).toHaveLength(1);
  expect(result[0].children[0].children).toHaveLength(1);
});

test('correctly flatten hierarchy', () => {
  const result = classes.flatten_category_hierarchy(classes.build_category_hierarchy(testClasses));
  expect(result).toHaveLength(3);
});

describe('structural category hierarchy', () => {
  const category = (name: string[]): Category => ({ name, rule: { type: 'none' } });

  test.each([
    [['Work>Code'], ['Work', 'Code', 'Review']],
    [
      ['Work', 'Code'],
      ['Work>Code', 'Review'],
    ],
    [
      ['A>B', 'C'],
      ['A', 'B>C', 'Child'],
    ],
    [
      ['A', 'B>C'],
      ['A>B', 'C', 'Child'],
    ],
  ])('creates missing parents despite colliding display names: %j / %j', (flat, nested) => {
    const input = [category(flat), category(nested)];
    const before = JSON.parse(JSON.stringify(input));
    const result = classes.createMissingParents(input);
    for (let depth = 1; depth < nested.length; depth++) {
      expect(
        result.filter(c => JSON.stringify(c.name) === JSON.stringify(nested.slice(0, depth)))
      ).toHaveLength(1);
    }
    const flattened = classes.flatten_category_hierarchy(classes.build_category_hierarchy(input));
    expect(flattened.map(c => c.name)).toEqual(expect.arrayContaining([flat, nested]));
    expect(input).toEqual(before);
  });

  test('keeps explicit parents and adds each shared implicit parent only once', () => {
    const parent: Category = {
      ...category(['Work', 'Code']),
      id: 10,
      data: { color: '#336699' },
    };
    const input = [
      category(['Work>Code']),
      parent,
      category(['Work', 'Code', 'Review']),
      category(['Work', 'Code', 'Test']),
    ];
    const before = JSON.parse(JSON.stringify(input));
    const result = classes.build_category_hierarchy(input);
    const work = result.find(c => c.subname === 'Work');
    expect(work.children).toHaveLength(1);
    expect(work.children[0]).toMatchObject(parent);
    expect(work.children[0].children.map(c => c.subname)).toEqual(['Review', 'Test']);
    expect(classes.flatten_category_hierarchy(result)).toHaveLength(5);
    expect(input).toEqual(before);
  });
});

test('matches string to category', () => {
  const cat = classes.matchString('subsubtest', testClasses);
  expect(cat).toEqual(testClasses[1]);
});

test('explicit priority can override category depth when matching strings', () => {
  const cats: Category[] = [
    { name: ['Shallow'], rule: { type: 'regex', regex: 'vim', priority: 25 } },
    { name: ['Group', 'Deep'], rule: { type: 'regex', regex: 'vim' } },
  ];

  expect(classes.matchString('vim', cats)?.name).toEqual(['Shallow']);
});

test('weight is accepted as a category priority alias', () => {
  const cats: Category[] = [
    { name: ['Shallow'], rule: { type: 'regex', regex: 'vim', weight: 25 } },
    { name: ['Group', 'Deep'], rule: { type: 'regex', regex: 'vim' } },
  ];

  expect(classes.matchString('vim', cats)?.name).toEqual(['Shallow']);
});

test('matches events to category', () => {
  let events: IEvent[] = [
    { timestamp: new Date().toISOString(), duration: 0, data: { title: 'subsubtest' } },
    { timestamp: new Date().toISOString(), duration: 0, data: { title: 'subtest' } },
    { timestamp: new Date().toISOString(), duration: 0, data: { title: 'no matching' } },
  ];
  events = classes.classifyEvents(events, testClasses);
  expect(events[0].data.$category).toEqual(testClasses[1].name);
  expect(events[1].data.$category).toEqual(testClasses[0].name);
  expect(events[2].data.$category).toEqual(['Uncategorized']);
});

test('explicit priority can override category depth when classifying events', () => {
  const cats: Category[] = [
    { name: ['Shallow'], rule: { type: 'regex', regex: 'vim', priority: 25 } },
    { name: ['Group', 'Deep'], rule: { type: 'regex', regex: 'vim' } },
  ];
  const events: IEvent[] = [
    { timestamp: new Date().toISOString(), duration: 0, data: { title: 'vim' } },
  ];

  expect(classes.classifyEvents(events, cats)[0].data.$category).toEqual(['Shallow']);
});

test('select_keys restricts regex matching to named fields', () => {
  const cats: Category[] = [
    { name: ['AppOnly'], rule: { type: 'regex', regex: 'Firefox', select_keys: ['app'] } },
  ];
  const titleEvent: IEvent = {
    timestamp: new Date().toISOString(),
    duration: 0,
    data: { app: 'Chrome', title: 'Firefox docs' },
  };
  const appEvent: IEvent = {
    timestamp: new Date().toISOString(),
    duration: 0,
    data: { app: 'Firefox', title: 'Chrome docs' },
  };
  const titleHit = classes.matchString('Chrome\nFirefox docs', cats, titleEvent);
  const appHit = classes.matchString('Firefox\nChrome docs', cats, appEvent);
  expect(titleHit).toBeNull();
  expect(appHit?.name).toEqual(['AppOnly']);
});

test('absent select_keys preserves legacy categorization-string matching', () => {
  const cats: Category[] = [{ name: ['Any'], rule: { type: 'regex', regex: 'Firefox' } }];
  const event: IEvent = {
    timestamp: new Date().toISOString(),
    duration: 0,
    data: { app: 'Chrome', title: 'Docs', url: 'https://Firefox.com' },
  };
  expect(classes.matchString('Chrome\nDocs', cats, event)).toBeNull();
  expect(classes.matchString('Chrome\nFirefox docs', cats, event)?.name).toEqual(['Any']);
});

test('absent select_keys preserves cross-field regex matching', () => {
  const cats: Category[] = [
    { name: ['CrossField'], rule: { type: 'regex', regex: 'Chrome\\nDocs' } },
  ];
  const event: IEvent = {
    timestamp: new Date().toISOString(),
    duration: 0,
    data: { app: 'Chrome', title: 'Docs' },
  };
  expect(classes.matchString('Chrome\nDocs', cats, event)?.name).toEqual(['CrossField']);
});

test('cleanCategory drops empty select_keys and keeps a real list', () => {
  const empty = classes.cleanCategory({
    name: ['X'],
    rule: { type: 'regex', regex: 'a', select_keys: [] },
  });
  expect(empty.rule.select_keys).toBeUndefined();

  const kept = classes.cleanCategory({
    name: ['Y'],
    rule: { type: 'regex', regex: 'a', select_keys: ['title', 'title', ''] },
  });
  expect(kept.rule.select_keys).toEqual(['title']);
});

test('normalizeSelectKeys rejects empty lists', () => {
  expect(classes.normalizeSelectKeys([])).toBeUndefined();
  expect(classes.normalizeSelectKeys(null)).toBeUndefined();
  expect(classes.normalizeSelectKeys(['app', 'title'])).toEqual(['app', 'title']);
});

// #382: a blank regex must not match everything client-side, matching how
// aw-core's server-side categorize() treats it.
test('blank regex category never matches, children still do', () => {
  const cats: Category[] = [
    { name: ['Work'], rule: { type: 'regex', regex: '' } },
    { name: ['Work', 'Programming'], rule: { type: 'regex', regex: 'vim' } },
  ];
  expect(classes.matchString('firefox', cats)).toBeNull();
  expect(classes.matchString('vim', cats)?.name).toEqual(['Work', 'Programming']);

  const events = classes.classifyEvents(
    [
      { timestamp: '', duration: 1, data: { app: 'firefox', title: 'x' } },
      { timestamp: '', duration: 1, data: { app: 'vim', title: 'x' } },
    ] as IEvent[],
    cats
  );
  expect(events.map(e => e.data.$category)).toEqual([['Uncategorized'], ['Work', 'Programming']]);
});

// The ambiguous 'kate' alternative must match a whole app/title field,
// not a substring of an unrelated title ('Skateboarding tips').
test.each<[string, string, string[] | null]>([
  ['Firefox', 'Skateboarding tips', null],
  ['Firefox', 'Dinner with kate', null],
  ['kate', 'notes.txt', ['Work', 'Programming']],
  ['vim', 'main.c', ['Work', 'Programming']],
  ['Firefox', 'GitHub - owner/repo', ['Work', 'Programming']],
])('default Programming rule for app=%s title=%s', (app, title, expected) => {
  const event: IEvent = { timestamp: '', duration: 1, data: { app, title } };
  const cat = classes.matchString(`${app}\n${title}`, classes.defaultCategories, event);
  expect(cat?.name ?? null).toEqual(expected);

  const [classified] = classes.classifyEvents([event], classes.defaultCategories);
  expect(classified.data.$category).toEqual(expected ?? ['Uncategorized']);
});

// `vim` and `aw-` must not match inside longer words. Titles contain such words
// ('law-abiding'), and web addresses do all the time.
test.each<[string, string, string[] | null]>([
  ['Firefox', 'A guide for law-abiding drone pilots', null],
  ['Firefox', 'https://www.joelonsoftware.com/2002/11/11/the-law-of-leaky-abstractions/', null],
  ['Firefox', 'https://vimeo.com/12345', null],
  ['Firefox', 'aw-server-rust/README.md', ['Work', 'Programming', 'ActivityWatch']],
  ['aw-qt', 'Settings', ['Work', 'Programming', 'ActivityWatch']],
  ['Firefox', 'https://github.com/x/aw-webui', ['Work', 'Programming', 'ActivityWatch']],
  ['nvim', 'main.c', ['Work', 'Programming']],
  ['Alacritty', '~/.vimrc', ['Work', 'Programming']],
  ['Alacritty', 'vimdiff a.c b.c', ['Work', 'Programming']],
  ['Gvimdiff', 'a.c', ['Work', 'Programming']],
  ['Alacritty', 'vimtutor', ['Work', 'Programming']],
])('default vim and aw- rules for app=%s title=%s', (app, title, expected) => {
  const event: IEvent = { timestamp: '', duration: 1, data: { app, title } };
  const [classified] = classes.classifyEvents([event], classes.defaultCategories);
  expect(classified.data.$category).toEqual(expected ?? ['Uncategorized']);
});

// Common office, design, terminal, and meeting apps match, while anchored
// ordinary words (Terminal, kitty, Notion, Zoom) do not false-positive in prose.
test.each<[string, string, string[] | null]>([
  ['Microsoft Word', 'Report.docx', ['Work']],
  ['EXCEL.EXE', 'budget.xlsx', ['Work']],
  ['Notion', 'Q4 Notes', ['Work']],
  ['Firefox', 'A strange notion about calendars', null],
  ['Terminal', 'zsh', ['Work', 'Programming']],
  ['kitty', 'fish', ['Work', 'Programming']],
  ['Firefox', 'Airport terminal map', null],
  ['Firefox', 'Cute kitty photos', null],
  ['PyCharm', 'app.py', ['Work', 'Programming']],
  ['pycharm64.exe', 'myproj – app.py', ['Work', 'Programming']],
  ['idea64.exe', 'myproj – Main.java', ['Work', 'Programming']],
  ['jetbrains-idea', 'myproj – Main.java', ['Work', 'Programming']],
  ['org.wezfurlong.wezterm', 'fish', ['Work', 'Programming']],
  ['alacritty.exe', 'fish', ['Work', 'Programming']],
  ['WindowsTerminal.exe', 'PowerShell', ['Work', 'Programming']],
  ['dbeaver.exe', 'orders', ['Work', 'Programming']],
  ['Postman.exe', 'My Workspace', ['Work', 'Programming']],
  ['Firefox', 'Postman Pat - Wikipedia', null],
  ['Acrobat.exe', 'paper.pdf', ['Work']],
  ['Adobe Acrobat Reader', 'paper.pdf', ['Work']],
  ['Firefox', 'Acrobatics - Wikipedia', null],
  ['Illustrator.exe', 'logo.ai', ['Work', 'Image']],
  ['Adobe Illustrator', 'logo.ai', ['Work', 'Image']],
  ['Adobe Photoshop 2026', 'banner.psd', ['Work', 'Image']],
  ['Photoshop.exe', 'banner.psd', ['Work', 'Image']],
  ['Figma.exe', 'Landing Page', ['Work', 'Image']],
  ['Firefox', 'Landing Page – Figma', ['Work', 'Image']],
  // Windows and Linux browsers add their own name after the page title
  ['chrome.exe', 'Landing Page – Figma - Google Chrome', ['Work', 'Image']],
  ['firefox', 'Landing Page – Figma — Mozilla Firefox', ['Work', 'Image']],
  [
    'msedge.exe',
    'Landing Page – Figma and 3 more pages - Personal - Microsoft Edge',
    ['Work', 'Image'],
  ],
  ['Firefox', 'Photoshop tutorial for beginners - YouTube', ['Media', 'Video']],
  ['Firefox', 'Figma tips : r/design - reddit', ['Media', 'Social Media']],
  ['Firefox', 'Illustrator - Wikipedia', null],
  ['Figma', 'Landing Page', ['Work', 'Image']],
  ['Adobe Photoshop', 'banner.psd', ['Work', 'Image']],
  ['Firefox', 'Netflix - Watch TV Shows', ['Media', 'Video']],
  ['Zoom', 'Weekly Standup', ['Comms', 'IM']],
  ['zoom.us', 'Zoom Meeting', ['Comms', 'IM']],
  ['Zoom.exe', 'Zoom Meeting', ['Comms', 'IM']],
  ['zoom', 'Zoom Meeting', ['Comms', 'IM']],
  ['Notion.exe', 'Q4 Notes', ['Work']],
  ['Microsoft Teams', 'Design Sync', ['Comms', 'IM']],
  ['Firefox', 'How to zoom in on a photo', null],
])('default common-app rule for app=%s title=%s', (app, title, expected) => {
  const event: IEvent = { timestamp: '', duration: 1, data: { app, title } };
  const cat = classes.matchString(`${app}\n${title}`, classes.defaultCategories, event);
  expect(cat?.name ?? null).toEqual(expected);

  const [classified] = classes.classifyEvents([event], classes.defaultCategories);
  expect(classified.data.$category).toEqual(expected ?? ['Uncategorized']);
});

// As saved by v0.14.5 (vim and aw- unbounded), and as saved after the word
// boundaries but before the office and design apps.
test.each([
  [
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|^kate$|Ghidra|Scite|iTerm|Visual Studio Code',
    'ActivityWatch|aw-',
  ],
  [
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim(rc|diff|tutor)?\\b|Spyder|^kate$|Ghidra|Scite|iTerm|Visual Studio Code',
    'ActivityWatch|\\baw-',
  ],
])(
  'classesLookUnconfigured recognizes previous defaults before office/design apps (%s)',
  (programming, activitywatch) => {
    const prevDefaults = classes.defaultCategories.map(cat => {
      const key = cat.name.join('>');
      const prevRegex: Record<string, string> = {
        Work: 'Google Docs|Google Sheets|libreoffice|ReText|TextEdit|^Pages$|Obsidian',
        'Work>Programming': programming,
        'Work>Programming>ActivityWatch': activitywatch,
        'Work>Image': 'GIMP|Inkscape',
        'Media>Video': 'YouTube|Plex|VLC',
        'Comms>IM':
          'Messenger|Telegram|Signal|WhatsApp|Rambox|Slack|Riot|Element|Discord|Nheko|NeoChat|Mattermost|^Texts$',
      };
      return prevRegex[key] ? { ...cat, rule: { ...cat.rule, regex: prevRegex[key] } } : cat;
    });
    expect(classes.classesLookUnconfigured(prevDefaults)).toBe(true);
  }
);

test('reuses regex objects while respecting in-place rule edits', () => {
  const cats: Category[] = [{ name: ['Work'], rule: { type: 'regex', regex: '^vim$' } }];
  const construct = jest.spyOn(global, 'RegExp');
  try {
    expect(classes.matchString('vim', cats)).toBe(cats[0]);
    expect(classes.matchString('other', cats)).toBeNull();
    expect(construct).toHaveBeenCalledTimes(1);
    cats[0].rule.ignore_case = true;
    expect(classes.matchString('VIM', cats)).toBe(cats[0]);
    cats[0].rule.regex = '^code$';
    expect(classes.matchString('vim', cats)).toBeNull();
    expect(classes.matchString('CODE', cats)).toBe(cats[0]);
    expect(construct).toHaveBeenCalledTimes(3);
  } finally {
    construct.mockRestore();
  }
});

// #495: common apps added to the built-in default categories.
describe('default category carry for common apps (#495)', () => {
  test.each([
    ['Google Sheets', ['Work']],
    ['TextEdit', ['Work']],
    ['Pages', ['Work']],
    ['Obsidian', ['Work']],
    ['iTerm', ['Work', 'Programming']],
    ['Visual Studio Code', ['Work', 'Programming']],
    ['LinkedIn', ['Media', 'Social Media']],
    ['Hacker News', ['Media', 'Social Media']],
    ['Amazon Music', ['Media', 'Music']],
    ['Texts', ['Comms', 'IM']],
    ['Superhuman', ['Comms', 'Email']],
  ])('%s is categorized by defaults', (str, expected) => {
    expect(classes.matchString(str, classes.defaultCategories)?.name).toEqual(expected);
  });

  test.each([
    ['Google Docs', ['Work']],
    ['GitHub', ['Work', 'Programming']],
    ['Slack', ['Comms', 'IM']],
    ['Gmail', ['Comms', 'Email']],
    ['Spotify', ['Media', 'Music']],
    ['reddit', ['Media', 'Social Media']],
    ['YouTube', ['Media', 'Video']],
    ['Minecraft', ['Media', 'Games']],
    ['unknown app', null],
  ])('existing control %s keeps its category', (str, expected) => {
    expect(classes.matchString(str, classes.defaultCategories)?.name ?? null).toEqual(expected);
  });

  test.each([
    ['Pages', ['Work']],
    ['Texts', ['Comms', 'IM']],
  ])('matches the complete %s app line beside a window title', (app, expected) => {
    expect(classes.matchString(`${app}\nUntitled`, classes.defaultCategories)?.name).toEqual(
      expected
    );
  });

  test.each(['Yellow Pages', 'Sacred Texts', 'Pages of history', 'Texts about history'])(
    'does not categorize the unrelated browser title %s as an app',
    title => {
      expect(classes.matchString(`Firefox\n${title}`, classes.defaultCategories)).toBeNull();
      const event: IEvent = {
        timestamp: new Date().toISOString(),
        duration: 1,
        data: { app: 'Firefox', title },
      };
      expect(classes.classifyEvents([event], classes.defaultCategories)[0].data.$category).toEqual([
        'Uncategorized',
      ]);
    }
  );

  test('saved custom rules still win and matching does not mutate them', () => {
    const custom: Category[] = [
      { name: ['Custom', 'Notes'], rule: { type: 'regex', regex: 'Obsidian', priority: 99 } },
    ];
    const customBefore = JSON.stringify(custom);
    const defaultsBefore = JSON.stringify(classes.defaultCategories);

    expect(
      classes.matchString('Obsidian', [...classes.defaultCategories, ...custom])?.name
    ).toEqual(['Custom', 'Notes']);
    expect(classes.matchString('Google Docs', classes.defaultCategories)?.name).toEqual(['Work']);

    expect(JSON.stringify(custom)).toBe(customBefore);
    expect(JSON.stringify(classes.defaultCategories)).toBe(defaultsBefore);
  });
});

describe('category rules whose regex JS cannot compile (#1405)', () => {
  const cat = (name: string, regex: string): Category => ({
    name: [name],
    rule: { type: 'regex', regex },
  });

  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  test.each(['(?i)youtube', '['])(
    'matchString skips the uncompilable rule %s and still matches other categories',
    bad => {
      const cats = [cat('Good', 'github'), cat('Bad', bad)];
      expect(() => classes.matchString('github.com', cats)).not.toThrow();
      expect(classes.matchString('github.com', cats)?.name).toEqual(['Good']);
      expect(classes.matchString('youtube', cats)).toBeNull();
      expect(console.warn).toHaveBeenCalledTimes(1);
    }
  );

  test('an edited rule is recompiled once its pattern becomes valid', () => {
    const rule = cat('Fixable', '[');
    expect(classes.matchString('abc', [rule])).toBeNull();
    rule.rule.regex = 'abc';
    expect(classes.matchString('abc', [rule])?.name).toEqual(['Fixable']);
  });
});

// macOS stores file names decomposed ("ガ" as "カ" and a mark), a keyboard types "ガ".
describe('a rule matches a title that looks the same, however its accents are stored', () => {
  const words = ['データ', 'résumé', '보고서', 'báo cáo tiếng Việt'];
  const forms = [
    ['NFC', 'NFD'],
    ['NFD', 'NFC'],
    ['NFC', 'NFC'],
    ['NFD', 'NFD'],
  ];
  const cases = words.flatMap(word => forms.map(([rule, title]) => [word, rule, title]));

  test.each(cases)('%s, rule in %s, title in %s', (word, ruleForm, titleForm) => {
    const pattern = word.normalize(ruleForm);
    const title = `${word} 2026.xlsx`.normalize(titleForm);
    const event = { timestamp: '2026-01-01', duration: 1, data: { app: 'Excel', title } };
    const rules: Rule[] = [
      { type: 'regex', regex: pattern },
      { type: 'regex', regex: pattern, ignore_case: true },
      { type: 'regex', regex: pattern, select_keys: ['title'] },
      { type: 'regex', fields: { app: 'Excel', title: pattern } },
    ];
    for (const rule of rules) {
      const cats: Category[] = [{ name: ['Work'], rule }];
      expect(classes.matchString(title, cats, event)?.name).toEqual(['Work']);
      const [classified] = classes.classifyEvents([{ ...event, data: { ...event.data } }], cats);
      expect(classified.data.$category).toEqual(['Work']);
      expect(classified.data.title).toBe(title);
    }
  });

  // Without composing, `cafe` finds a decomposed "café"; with the marks dropped, `café` finds "cafe".
  const different = [
    ['テ', 'データ'],
    ['cafe', 'café'],
    ['データ', 'テータ'],
    ['café', 'cafe'],
  ];
  const differentCases = different.flatMap(([pattern, title]) =>
    forms.map(([rule, form]) => [pattern.normalize(rule), title.normalize(form)])
  );

  test.each(differentCases)('a letter with a mark is another letter: %s, %s', (regex, title) => {
    const cats: Category[] = [{ name: ['Work'], rule: { type: 'regex', regex } }];
    const event = { timestamp: '2026-01-01', duration: 1, data: { app: 'Excel', title } };
    expect(classes.matchString(title, cats)).toBeNull();
    expect(classes.classifyEvents([event], cats)[0].data.$category).toEqual(['Uncategorized']);
  });
});

// Often part of a rule for "any kanji"; composed, its second range is no valid range.
test('a rule that composing would break is used as written', () => {
  const regex = '^[\u4e00-\u9fa0\uf900-\ufa6d]+$';
  const cats: Category[] = [{ name: ['Work'], rule: { type: 'regex', regex } }];
  expect(() => new RegExp(regex.normalize('NFC'))).toThrow();
  const category = (title: string) =>
    classes.classifyEvents([{ timestamp: '2026-01-01', duration: 1, data: { title } }], cats)[0]
      .data.$category;
  expect(classes.matchString('報告書', cats)?.name).toEqual(['Work']);
  expect(category('報告書')).toEqual(['Work']);
  expect(classes.matchString('report', cats)).toBeNull();
  expect(category('report')).toEqual(['Uncategorized']);
});

describe('a rule matches a title with other spaces or invisible characters', () => {
  // What the title has, a rule that somebody types: the same on the screen
  const same = [
    ['Tarjeta (105\u00a0x\u00a0148\u00a0mm)', 'Tarjeta \\(105 x 148 mm\\)'],
    ['Prix : 1\u202f000 €', '1 000 €'],
    ['Docs - Work - Microsoft\u200b Edge', 'Microsoft Edge'],
    ['\u200eWhatsApp', '^WhatsApp$'],
    ['cafe\u200b\u0301', '^café$'],
    // Rules that name such a character keep matching
    ['105\u00a0x', '105\\xa0x'],
    ['Microsoft\u200b Edge', 'Microsoft. Edge'],
  ];
  const different = [
    ['Microsoft\u200bEdge', 'Microsoft Edge'],
    // Joiners change how the letters around them look
    ['می\u200cخواهم', 'میخواهم'],
  ];
  const cases = [
    ...same.map(([title, regex]) => [title, regex, true] as const),
    ...different.map(([title, regex]) => [title, regex, false] as const),
  ];

  test.each(cases)('%j, rule %j: %s', (title, regex, matches) => {
    const event = { timestamp: '2026-01-01', duration: 1, data: { app: 'x', title } };
    const rules: Rule[] = [
      { type: 'regex', regex },
      { type: 'regex', regex, select_keys: ['title'] },
      { type: 'regex', fields: { title: regex } },
    ];
    for (const rule of rules) {
      const cats: Category[] = [{ name: ['Work'], rule }];
      expect(!!classes.matchString(title, cats, event)).toBe(matches);
      const [classified] = classes.classifyEvents([{ ...event, data: { ...event.data } }], cats);
      expect(classified.data.$category).toEqual([matches ? 'Work' : 'Uncategorized']);
    }
  });
});
