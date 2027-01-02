import _ from 'lodash';
import { IEvent } from './interfaces';
import { RenameStep, saveRenamedPaths } from '~/util/categoryRenames';
import { useSettingsStore } from '~/stores/settings';
import { getClient } from '~/util/awclient';
import { getPresetCategorySets } from '~/util/presetCategories';
import { matchesAllByBlankAlternative, matchesEverything } from '~/util/validate';

const level_sep = '>';
export const CLASSIFY_KEYS = ['app', 'title'] as const;
const UNCATEGORIZED = ['Uncategorized'];

/** Canonical event fields offered in the category-rule editor. */
export const CANONICAL_SELECT_KEYS = CLASSIFY_KEYS;

/** ID of the implicit set holding a user's own (non-preset) categories. */
export const DEFAULT_SET_ID = 'default';

export interface Rule {
  type: 'regex' | 'none';
  regex?: string;
  ignore_case?: boolean;
  priority?: number;
  weight?: number;
  /** When set, only these event.data keys are tested. Absent = all string fields. */
  select_keys?: string[];
  /**
   * One pattern per event.data key, all of which have to match. `regex` is then empty and
   * `select_keys` absent; the servers reject the combination.
   */
  fields?: Record<string, string>;
}

/** The usable part of a rule's `fields`: named, non-empty text patterns. Undefined if none. */
export function normalizeRuleFields(fields: unknown): Record<string, string> | undefined {
  if (!_.isPlainObject(fields)) return undefined;
  const entries = Object.entries(fields as Record<string, unknown>).filter(
    ([key, pattern]) => key && typeof pattern === 'string' && pattern
  );
  return entries.length > 0 ? (Object.fromEntries(entries) as Record<string, string>) : undefined;
}

/**
 * The patterns of a rule that make it match everything because of a stray `|`, such as
 * "VLC|mpv|". Empty for every other rule. One narrow field is enough to make a rule with
 * `fields` narrow, because all of them have to match.
 */
export function blankAlternatives(rule?: Rule): string[] {
  if (rule?.type !== 'regex') return [];
  const fields = Object.values(normalizeRuleFields(rule.fields) ?? {});
  if (!fields.every(matchesEverything)) return [];
  return (fields.length > 0 ? fields : [rule.regex]).filter(matchesAllByBlankAlternative);
}

/** Drop empty/invalid select_keys so the rust parser never sees `[]`. */
export function normalizeSelectKeys(keys?: string[] | null): string[] | undefined {
  if (!keys || keys.length === 0) {
    return undefined;
  }
  const unique: string[] = [];
  for (const key of keys) {
    if (typeof key === 'string' && key && !unique.includes(key)) {
      unique.push(key);
    }
  }
  return unique.length > 0 ? unique : undefined;
}

export interface Category {
  id?: number;
  name: string[];
  name_pretty?: string;
  subname?: string;
  rule: Rule;
  data?: Record<string, any>;
  depth?: number;
  parent?: string[];
  children?: Category[];
}

export interface CategorySet {
  id: string;
  categories: Category[];
  /** JSON-encoded category paths hidden from secondary sets when this set is primary. */
  tombstones?: string[];
}

/**
 * Merge multiple category sets in priority order (first set = highest priority).
 * When the same category name appears in multiple sets, the first occurrence wins.
 * Within each set, the standard specificity rule applies (deeper category wins).
 */
export function mergeCategorySets(sets: CategorySet[]): Category[] {
  const seen = new Set<string>();
  const hidden = new Set(sets[0]?.tombstones ?? []);
  const merged: Category[] = [];
  for (const [index, set] of sets.entries()) {
    for (const cat of set.categories) {
      const key = JSON.stringify(cat.name);
      if (!seen.has(key) && (index === 0 || !hidden.has(key))) {
        seen.add(key);
        merged.push(cat);
      }
    }
  }
  return merged;
}

const COLOR_UNCAT = '#CCC';

// Colors the default categories had before the palette was softened (#1058).
// First-run `settings.save()` persists the install defaults, so everyone who
// never changed a color has these stored. They still count as install defaults
// (see matchesInstallDefault) and are shown in the current default color (see
// migrateLegacyDefaultColors). A color the user picked themselves is kept.
// A Map, not an object literal: user category names like `constructor` must
// not resolve to inherited properties.
const LEGACY_DEFAULT_COLORS = new Map<string, string>([
  ['Work', '#0F0'],
  ['Media', '#F33'],
  ['Media>Games', '#F80'],
  ['Media>Video', '#F33'],
  ['Media>Social Media', '#FCC400'],
  ['Media>Music', '#A8FC00'],
  ['Comms', '#9FF'],
]);

// The default categories
// Should be run through createMissingParents before being used in most cases.
export const defaultCategories: Category[] = [
  {
    name: ['Work'],
    rule: {
      type: 'regex',
      regex:
        'Google Docs|Google Sheets|libreoffice|ReText|TextEdit|^Pages$|Obsidian|Microsoft Word|WINWORD|Microsoft Excel|EXCEL\\.EXE|PowerPoint|POWERPNT|Adobe Acrobat|^Acrobat( Reader|\\.exe)?$|AcroRd|Zotero|^Notion(\\.exe)?$',
    },
    data: { color: '#4ADE80', score: 10 },
  },
  {
    name: ['Work', 'Programming'],
    rule: {
      type: 'regex',
      // Word boundaries, so that vimeo.com is not Vim (and, below, "law-abiding" not ActivityWatch).
      regex:
        'GitHub|Stack Overflow|BitBucket|Gitlab|vim(rc|diff|tutor)?\\b|Spyder|^kate$|Ghidra|Scite|iTerm|Visual Studio Code|^(Windows)?Terminal(\\.exe)?$|^kitty$|Alacritty|alacritty|WezTerm|wezterm|JetBrains|jetbrains|PyCharm|pycharm|IntelliJ|^idea(64)?\\.exe$|WebStorm|webstorm|DBeaver|dbeaver|^[Pp]ostman(\\.exe)?$',
    },
  },
  {
    name: ['Work', 'Programming', 'ActivityWatch'],
    rule: { type: 'regex', regex: 'ActivityWatch|\\baw-', ignore_case: true },
  },
  {
    name: ['Work', 'Image'],
    rule: {
      type: 'regex',
      regex:
        'GIMP|Inkscape|^Figma(\\.exe)?$|– Figma|^(Adobe )?(Photoshop|Illustrator)( \\d+|\\.exe)?$',
    },
  },
  { name: ['Work', 'Video'], rule: { type: 'regex', regex: 'Kdenlive' } },
  { name: ['Work', 'Audio'], rule: { type: 'regex', regex: 'Audacity' } },
  { name: ['Work', '3D'], rule: { type: 'regex', regex: 'Blender' } },
  {
    name: ['Media'],
    rule: { type: 'none' },
    data: { color: '#F87171' },
  },
  {
    name: ['Media', 'Games'],
    rule: { type: 'regex', regex: 'Minecraft|RimWorld' },
    data: { color: '#FB923C' },
  },
  {
    name: ['Media', 'Video'],
    rule: { type: 'regex', regex: 'YouTube|Plex|VLC|Netflix' },
    data: { color: '#F87171' },
  },
  {
    name: ['Media', 'Social Media'],
    rule: {
      type: 'regex',
      regex: 'reddit|Facebook|Twitter|Instagram|devRant|LinkedIn|Hacker News',
      ignore_case: true,
    },
    data: { color: '#FACC15' },
  },
  {
    name: ['Media', 'Music'],
    rule: {
      type: 'regex',
      regex: 'Spotify|Deezer|Amazon Music',
      ignore_case: true,
    },
    data: { color: '#A3E635' },
  },
  {
    name: ['Comms'],
    rule: { type: 'none' },
    data: { color: '#67E8F9' },
  },
  {
    name: ['Comms', 'IM'],
    rule: {
      type: 'regex',
      regex:
        'Messenger|Telegram|Signal|WhatsApp|Rambox|Slack|Riot|Element|Discord|Nheko|NeoChat|Mattermost|^Texts$|^(Zoom|zoom\\.us|Zoom\\.exe|zoom)$|Zoom Workplace|Microsoft Teams',
    },
  },
  {
    name: ['Comms', 'Email'],
    rule: { type: 'regex', regex: 'Gmail|Thunderbird|mutt|alpine|Superhuman' },
  },
  { name: ['Uncategorized'], rule: { type: null }, data: { color: COLOR_UNCAT } },
];

// The defaults as shipped before adding common office, design, terminal, and
// meeting apps. Only used to recognize untouched saved defaults.
const PRE_OFFICE_DESIGN_RULES = new Map<string, string>([
  ['Work', 'Google Docs|Google Sheets|libreoffice|ReText|TextEdit|^Pages$|Obsidian'],
  [
    'Work>Programming',
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim(rc|diff|tutor)?\\b|Spyder|^kate$|Ghidra|Scite|iTerm|Visual Studio Code',
  ],
  ['Work>Image', 'GIMP|Inkscape'],
  ['Media>Video', 'YouTube|Plex|VLC'],
  [
    'Comms>IM',
    'Messenger|Telegram|Signal|WhatsApp|Rambox|Slack|Riot|Element|Discord|Nheko|NeoChat|Mattermost|^Texts$',
  ],
]);
const preOfficeDesignDefaults = defaultCategories.map(cat => {
  const regex = PRE_OFFICE_DESIGN_RULES.get(cat.name.join('>'));
  return regex === undefined ? cat : { ...cat, rule: { ...cat.rule, regex } };
});

// The defaults as shipped before `vim` and `aw-` got word boundaries. Used to
// recognize untouched saved defaults, and to repair saved copies of these two
// rules (see migrateLegacyDefaults).
const PRE_WORD_BOUNDARY_RULES = new Map<string, string>([
  [
    'Work>Programming',
    'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|^kate$|Ghidra|Scite|iTerm|Visual Studio Code',
  ],
  ['Work>Programming>ActivityWatch', 'ActivityWatch|aw-'],
]);
const preWordBoundaryDefaults = preOfficeDesignDefaults.map(cat => {
  const regex = PRE_WORD_BOUNDARY_RULES.get(cat.name.join('>'));
  return regex === undefined ? cat : { ...cat, rule: { ...cat.rule, regex } };
});

// First-run settings saves persisted these exact rules before #495. Recognize
// the complete old taxonomy for preset activation, without rewriting user data
// or accepting arbitrary edits as defaults.
const PRE_COMMON_APP_RULES = new Map<string, string>([
  ['Work', 'Google Docs|libreoffice|ReText'],
  ['Work>Programming', 'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite'],
  ['Media>Social Media', 'reddit|Facebook|Twitter|Instagram|devRant'],
  ['Media>Music', 'Spotify|Deezer'],
  [
    'Comms>IM',
    'Messenger|Telegram|Signal|WhatsApp|Rambox|Slack|Riot|Element|Discord|Nheko|NeoChat|Mattermost',
  ],
  ['Comms>Email', 'Gmail|Thunderbird|mutt|alpine'],
]);
const preCommonAppCategories = preWordBoundaryDefaults.map(cat => {
  const regex = PRE_COMMON_APP_RULES.get(cat.name.join('>'));
  return regex === undefined ? cat : { ...cat, rule: { ...cat.rule, regex } };
});

/**
 * The categories a set starts out with — what "restore defaults" restores.
 *
 * Normally the built-in `defaultCategories`, but builds/deployments that ship
 * preset category sets (see `~/util/presetCategories`) start from those instead.
 *
 * `setId` is the set the categories are destined for, so that restoring never
 * writes one set's categories into another:
 *  - a preset set restores its own categories,
 *  - a user-owned set restores the built-in defaults,
 *  - omitting it (install default) uses the first preset, which is the one
 *    `loadCategories()` activates on a fresh install.
 */
export function getDefaultClasses(setId?: string): Category[] {
  const presets = getPresetCategorySets();
  if (presets.length === 0) {
    return _.cloneDeep(defaultCategories);
  }
  if (setId === undefined) {
    return presets[0].categories;
  }
  const preset = presets.find(p => p.id === setId);
  return preset ? preset.categories : _.cloneDeep(defaultCategories);
}

export function annotate(c: Category) {
  const ch = c.name;
  c.name_pretty = ch.join(level_sep);
  c.subname = ch.slice(-1)[0];
  c.parent = ch.length > 1 ? ch.slice(0, -1) : null;
  c.depth = ch.length - 1;
  return c;
}

/** Only rule-less parents without stored metadata may be replaced by a move. */
export function isEmptyCategoryParent(c: Category): boolean {
  return c.rule.type === null && Object.values(c.data || {}).every(v => v == null);
}

export function createMissingParents(classes: Category[]): Category[] {
  // Creates parents for categories that are missing theirs (implicit parents)
  classes = _.cloneDeep(classes);
  classes = classes.slice().map(c => annotate(c));
  const all_full_names = new Set(classes.map(c => JSON.stringify(c.name)));

  function _createMissing(children: Category[]) {
    children
      .map(c => c.parent)
      .filter(p => !!p)
      .map(p => {
        const name = JSON.stringify(p);
        if (p && !all_full_names.has(name)) {
          const new_parent = annotate({ name: p, rule: { type: null } });
          //console.log('Creating missing parent:', new_parent);
          classes.push(new_parent);
          all_full_names.add(name);
          // New parent might not be top-level, so we need to recurse
          _createMissing([new_parent]);
        }
      });
  }

  _createMissing(classes);
  return classes;
}

export function build_category_hierarchy(classes: Category[]): Category[] {
  classes = createMissingParents(classes);

  function assignChildren(classes_at_level: Category[]) {
    return classes_at_level.map(cls => {
      cls.children = classes.filter(child => {
        return child.parent && cls.name
          ? JSON.stringify(child.parent) == JSON.stringify(cls.name)
          : false;
      });
      assignChildren(cls.children);
      return cls;
    });
  }

  return assignChildren(classes.filter(c => !c.parent));
}

export function flatten_category_hierarchy(hier: Category[]): Category[] {
  return _.flattenDeep(
    hier.map(h => {
      const level = [h, flatten_category_hierarchy(h.children)];
      h.children = [];
      return level;
    })
  );
}

function areWeTesting() {
  return process.env.NODE_ENV === 'test';
}

export function saveClasses(classes: Category[]) {
  if (areWeTesting()) {
    // TODO: move this into settings store?
    console.log('Not saving classes in test mode');
    return;
  }
  const settingsStore = useSettingsStore();
  settingsStore.update({ classes: classes.map(cleanCategory) });
  console.log('Saved classes', settingsStore.classes);
}

export function cleanCategory(cat: Category): Category {
  cat = _.cloneDeep(cat);
  delete cat.children;
  delete cat.parent;
  delete cat.subname;
  delete cat.name_pretty;
  delete cat.depth;
  // in an older version, type could be null (which is not allowed)
  // we also want to strip any excess properties that may have belonged to another rule type
  if (cat.rule && (cat.rule.type === null || cat.rule.type === 'none')) {
    cat.rule = { type: 'none' };
  } else if (cat.rule && cat.rule.type === 'regex') {
    const keys = normalizeSelectKeys(cat.rule.select_keys);
    if (keys) {
      cat.rule.select_keys = keys;
    } else {
      delete cat.rule.select_keys;
    }
    if (!cat.rule.fields) delete cat.rule.fields;
  }
  return cat;
}

const isDamaged = (c: Category) => Array.isArray(c?.name) && c.name.some(s => s == null);
const named = (path: string[]) => path.filter(s => s != null);
// Neither a name of its own nor a pattern: nothing to keep
const isEmpty = (c: Category) => c.name[c.name.length - 1] == null && !c.rule?.regex;

// The new name for each damaged one, keyed by the old one
function repairedNames(categories: Category[], hidden: string[]): Map<string, string[]> {
  const taken = new Set([
    ...categories.filter(c => !isDamaged(c)).map(c => JSON.stringify(c?.name)),
    ...hidden,
  ]);
  const renames = new Map<string, string[]>();
  // Parents first, so that their subcategories can follow them
  const damaged = categories
    .filter(c => isDamaged(c) && !isEmpty(c))
    .sort((a, b) => a.name.length - b.name.length);

  for (const { name } of damaged) {
    const key = JSON.stringify(name);
    if (renames.has(key)) continue;
    let path = named(name);
    for (let n = name.length - 1; n > 0; n--) {
      const renamed = renames.get(JSON.stringify(name.slice(0, n)));
      // A parent without a name of its own was not really a parent
      if (renamed && name[n - 1] != null) {
        path = [...renamed, ...named(name.slice(n))];
        break;
      }
    }
    if (name[name.length - 1] == null) path.push('Unnamed');
    // Sets are merged by name and the first one wins, so a repaired name must
    // not hide a category that the user has created again in the meantime.
    const leaf = path[path.length - 1];
    let unique = path;
    for (let i = 2; taken.has(JSON.stringify(unique)); i++) {
      unique = [...path.slice(0, -1), `${leaf} (${i})`];
    }
    taken.add(JSON.stringify(unique));
    renames.set(key, unique);
  }
  return renames;
}

/**
 * Repair what an earlier category editor saved (activitywatch#1355): names with
 * `null` in them, such as `[null, "Programming"]`, and rules without a type.
 * The servers read that `null` as an unknown variable, aw-server-rust also
 * refuses the untyped rule, and either one fails the whole query, so a single
 * such category empties Activity, Timeline and Trends.
 *
 * A category without a name of its own is dropped, unless it has a pattern to
 * keep; then it is called "Unnamed".
 * All sets are repaired together, so that they agree on the new names, and a
 * category that was deleted from the merged view stays deleted. `classes` is a
 * copy of that view, saved separately: it gets the names that the sets got, but
 * its own names are not taken for the sets.
 * Settings that are not there stay absent.
 */
export function repairCategorySettings<T extends Record<string, any>>(settings: T): T {
  const classes: Category[] | undefined = Array.isArray(settings.classes)
    ? settings.classes
    : undefined;
  const sets: CategorySet[] | undefined = Array.isArray(settings.category_sets)
    ? settings.category_sets
    : undefined;
  const presets = getPresetCategorySets().flatMap(set => set.categories);

  const repair = (categories: Category[], renames: Map<string, string[]>) =>
    categories.flatMap(c => {
      if (c?.rule && c.rule.type === undefined) {
        c = { ...c, rule: { ...c.rule, type: c.rule.regex ? 'regex' : 'none' } };
      }
      if (!isDamaged(c)) return [c];
      return isEmpty(c) ? [] : [{ ...c, name: renames.get(JSON.stringify(c.name)) }];
    });

  const repaired: Record<string, any> = { ...settings };
  const setRenames = repairedNames(
    [
      ...(sets || []).flatMap(set => (Array.isArray(set.categories) ? set.categories : [])),
      ...presets,
    ],
    (sets || []).flatMap(set => set.tombstones || [])
  );
  if (classes) {
    const renames = new Map([...repairedNames([...classes, ...presets], []), ...setRenames]);
    repaired.classes = repair(classes, renames);
  }
  if (sets) {
    repaired.category_sets = sets.map(set => {
      if (!Array.isArray(set.categories)) return set;
      const fixed = { ...set, categories: repair(set.categories, setRenames) };
      if (set.tombstones) {
        fixed.tombstones = set.tombstones.map(key =>
          setRenames.has(key) ? JSON.stringify(setRenames.get(key)) : key
        );
      }
      return fixed;
    });
  }
  return repaired as T;
}

export function loadClasses(): Category[] {
  const settingsStore = useSettingsStore();
  const classes = settingsStore.classes;
  return classes ? migrateLegacyDefaults(classes) : classes;
}

/**
 * Persist category sets and active set IDs to the settings store.
 * Also updates the legacy `classes` field for backwards compatibility with external readers,
 * and then the settings that refer to a category in `renames` by its old path.
 */
export async function saveCategories(
  sets: CategorySet[],
  activeIds: string[],
  renames: RenameStep[] = []
) {
  if (areWeTesting()) {
    console.log('Not saving categories in test mode');
    return;
  }
  const settingsStore = useSettingsStore();
  const cleanSets = sets.map(s => ({ ...s, categories: s.categories.map(cleanCategory) }));
  // Merge in active_set_ids priority order (first = highest), matching the store.
  const orderedSets = activeIds
    .map(id => sets.find(s => s.id === id))
    .filter((s): s is CategorySet => !!s);
  const effectiveClasses = mergeCategorySets(orderedSets).map(cleanCategory);
  // settingsStore.update patches its state before persisting. On rejection the
  // settings store must not keep the draft, or the category store's Reset would
  // reload it as if it had been saved.
  const confirmed = JSON.parse(
    JSON.stringify({
      category_sets: settingsStore.category_sets,
      active_set_ids: settingsStore.active_set_ids,
      classes: settingsStore.classes,
    })
  );
  try {
    await settingsStore.update({
      category_sets: cleanSets,
      active_set_ids: activeIds,
      classes: effectiveClasses,
    });
  } catch (error) {
    // Put the confirmed copy back at once, so nothing reads the draft while the
    // server is asked. save() writes each key separately, so the rejection may
    // come after some of them were written: then show what the server holds for
    // these three fields (also keeping a concurrent write that succeeded). Other
    // settings are left alone, e.g. a rejected preference kept for a retry.
    const keys = ['category_sets', 'active_set_ids', 'classes'] as const;
    for (const key of keys) settingsStore[key] = confirmed[key];
    try {
      const server = repairCategorySettings(await getClient().get_settings());
      for (const key of keys) {
        if (server[key] === undefined) continue;
        settingsStore[key] = server[key];
        // As load() would: a stored value is not the shipped preset any more.
        if (!settingsStore._storedKeys.includes(key)) settingsStore._storedKeys.push(key);
      }
    } catch (reloadError) {
      console.warn('Could not reload settings after a rejected category save', reloadError);
    }
    throw error;
  }
  if (renames.length > 0) await saveRenamedPaths(renames);
}

/**
 * True when `classes` is still an install default, not a user taxonomy.
 *
 * Used to tell "the user never configured categories" apart from a real edit.
 * Names and rules must match an install default. A missing `data.color` is
 * still unconfigured (so a later palette on the shipped preset does not look
 * like user data); a *different* color is a customization and is kept.
 */
function categoryNameKey(c: Category): string {
  return c.name.join('>');
}

function ruleSignature(c: Category): string {
  return JSON.stringify([
    // `null` and `'none'` are the same rule type after cleanCategory
    c.rule?.type === 'regex' ? 'regex' : 'none',
    c.rule?.type === 'regex' ? c.rule?.regex ?? null : null,
    Boolean(c.rule?.ignore_case),
    c.rule?.select_keys ?? null,
    c.rule?.fields ?? null,
    c.rule?.priority ?? c.rule?.weight ?? null,
  ]);
}

function categoryColor(c: Category): string | null {
  const color = c.data && c.data.color;
  return typeof color === 'string' && color.length > 0 ? color : null;
}

function isLegacyDefaultColor(c: Category): boolean {
  const legacy = LEGACY_DEFAULT_COLORS.get(categoryNameKey(c));
  const color = categoryColor(c);
  return legacy !== undefined && color !== null && color.toUpperCase() === legacy.toUpperCase();
}

/** Show stored legacy default colors in the current default color; keep all other colors. */
export function migrateLegacyDefaultColors(classes: Category[]): Category[] {
  return classes.map(c => {
    if (!isLegacyDefaultColor(c)) return c;
    const ref = defaultCategories.find(d => categoryNameKey(d) === categoryNameKey(c));
    const color = ref && categoryColor(ref);
    return color ? { ...c, data: { ...c.data, color } } : c;
  });
}

// The programming rule as shipped before Kate became a whole-field match, and
// before iTerm and Visual Studio Code were added.
const OLDER_PROGRAMMING_RULES = [
  'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite|iTerm|Visual Studio Code',
  'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite',
];
// Stored regex -> the same regex with whole-word `vim` and `aw-`.
const WORD_BOUNDARY_REPAIRS = new Map<string, string>(
  [...PRE_WORD_BOUNDARY_RULES.values(), ...OLDER_PROGRAMMING_RULES].map(regex => [
    regex,
    regex.replace('|vim|', '|vim(rc|diff|tutor)?\\b|').replace('|aw-', '|\\baw-'),
  ])
);

/**
 * Bring stored copies of old install defaults up to date when they are loaded:
 * the colors (see migrateLegacyDefaultColors), and the `vim` and `aw-` rules,
 * which also matched inside other words (vimeo.com, "law-abiding").
 *
 * Saving any category stores all of them, so most people with categories of
 * their own have these two rules stored without ever having touched them. Only
 * an exact copy is replaced; a rule the user edited is kept as it is.
 */
export function migrateLegacyDefaults(classes: Category[]): Category[] {
  return migrateLegacyDefaultColors(classes).map(c => {
    const regex = c.rule?.type === 'regex' && WORD_BOUNDARY_REPAIRS.get(c.rule.regex);
    return regex ? { ...c, rule: { ...c.rule, regex } } : c;
  });
}

/**
 * True when `stored` is the same taxonomy as `reference`, allowing a missing
 * color (install default, or a later palette on the preset) but not a color
 * the user actually changed.
 *
 * Score: only an explicitly set stored score that differs from the reference
 * is treated as a user customization.  A missing/undefined stored score is
 * indistinguishable from legacy data (categories persisted before scores were
 * introduced) and is therefore treated as an install default, not a user edit.
 * This means "Inherit parent score" (stores undefined) does not prevent preset
 * activation — an acceptable trade-off given the ambiguity.
 *
 * Duplicate stored names are treated as user edits (one-to-one name matching
 * is required, mirroring the uniqueness check on the reference side).
 */
function matchesInstallDefault(
  stored: Category[],
  reference: Category[],
  allowLegacyColors = false
): boolean {
  if (stored.length !== reference.length) return false;
  const refByName = new Map(reference.map(c => [categoryNameKey(c), c]));
  if (refByName.size !== reference.length) return false;
  // Require one-to-one name matching: duplicates in stored would let a renamed/
  // deleted category slip through as "matching" by piggy-backing on a sibling.
  const storedNames = stored.map(c => categoryNameKey(c));
  if (new Set(storedNames).size !== stored.length) return false;
  for (const cat of stored) {
    const ref = refByName.get(categoryNameKey(cat));
    if (!ref) return false;
    if (ruleSignature(cat) !== ruleSignature(ref)) return false;
    const storedColor = categoryColor(cat);
    if (
      storedColor !== null &&
      storedColor !== categoryColor(ref) &&
      !(allowLegacyColors && isLegacyDefaultColor(cat))
    )
      return false;
    // Only treat score as a user edit if it is explicitly set to a different
    // value.  A missing/undefined stored score is indistinguishable from legacy
    // data (persisted before scores existed), so we do not block on it.
    const storedScore = cat.data?.score;
    if (storedScore !== undefined && storedScore !== ref.data?.score) return false;
  }
  return true;
}

// Retain the install-default signature from before the Kate whole-field fix.
// This is only a detection reference; persisted rules are never rewritten.
const preKateFixDefaults: Category[] = preWordBoundaryDefaults.map(c =>
  categoryNameKey(c) === 'Work>Programming'
    ? {
        ...c,
        rule: {
          ...c.rule,
          regex:
            'GitHub|Stack Overflow|BitBucket|Gitlab|vim|Spyder|kate|Ghidra|Scite|iTerm|Visual Studio Code',
        },
      }
    : c
);

export function classesLookUnconfigured(classes: Category[] | undefined | null): boolean {
  // Empty array is a deliberate "no categories" save, not an install default.
  if (classes == null) return true;
  if (classes.length === 0) return false;
  if (matchesInstallDefault(classes, defaultCategories, true)) return true;
  if (matchesInstallDefault(classes, preOfficeDesignDefaults, true)) return true;
  if (matchesInstallDefault(classes, preWordBoundaryDefaults, true)) return true;
  if (matchesInstallDefault(classes, preCommonAppCategories, true)) return true;
  if (matchesInstallDefault(classes, preKateFixDefaults, true)) return true;
  return getPresetCategorySets().some(p => matchesInstallDefault(classes, p.categories));
}

/**
 * Load category sets and active set IDs from the settings store.
 * Falls back to the legacy flat `classes` setting if no sets are defined yet.
 *
 * Preset sets shipped by the build/deployment (see `~/util/presetCategories`)
 * are always appended as *available* sets, but are only active by default when
 * the user has no stored categorization of their own. Persisted *install
 * defaults* (the stock `classes` list, or a copy of a shipped preset) do not
 * count — `settings.save()` writes every key, so a theme/view save on first
 * run used to look like a user taxonomy and let `default` silently win over
 * the preset (ActivityWatch/activitywatch#1439). A stored set with the same
 * id always wins over the preset definition, so user edits stick.
 */
export function loadCategories(): { sets: CategorySet[]; activeIds: string[] } {
  const settingsStore = useSettingsStore();
  const storedSets: CategorySet[] = settingsStore.category_sets;
  const storedActiveIds: string[] = settingsStore.active_set_ids;
  const presets = getPresetCategorySets();

  let sets: CategorySet[];
  let activeIds: string[];

  const storedOwnSets = Boolean(storedSets && storedSets.length > 0);
  // `hasStoredCategories` is true as soon as `classes` exists in storage,
  // which first-run `settings.save()` always writes. Only a *custom* class
  // list should suppress the shipped preset.
  const storedCustomClasses =
    settingsStore.hasStoredCategories &&
    !storedOwnSets &&
    !classesLookUnconfigured(settingsStore.classes);

  if (storedOwnSets) {
    sets = storedSets.map(s => ({ ...s, categories: migrateLegacyDefaults(s.categories) }));
    activeIds =
      storedActiveIds && storedActiveIds.length > 0 ? [...storedActiveIds] : [storedSets[0].id];
  } else if (presets.length > 0 && !storedCustomClasses) {
    // First run on a build that ships presets: activate the first preset only.
    //
    // We deliberately limit the initial selection to one set: syncToPrimarySet()
    // in the category store cannot split state.classes back into individual sets
    // when multiple sets are active, so it skips the sync entirely. Activating
    // more than one preset on first run would therefore cause any category edit
    // the user makes to be lost on the next reload.
    //
    // The remaining presets are still appended below and are available in the UI
    // for the user to activate manually.
    sets = [];
    activeIds = [presets[0].id];
  } else {
    // Migration path: no sets defined yet — wrap the existing flat classes into a "default" set
    const legacyClasses = settingsStore.classes || defaultCategories;
    sets = [{ id: DEFAULT_SET_ID, categories: migrateLegacyDefaults(legacyClasses) }];
    activeIds = [DEFAULT_SET_ID];
  }

  // Presets are always offered as sets the user can switch to/combine,
  // unless a set with the same id is already stored (that one is authoritative).
  for (const preset of presets) {
    if (!sets.some(s => s.id === preset.id)) {
      sets.push(preset);
    }
  }

  // Never return a dangling or empty selection
  if (sets.length === 0) {
    sets = [{ id: DEFAULT_SET_ID, categories: defaultCategories }];
  }
  activeIds = activeIds.filter(id => sets.some(s => s.id === id));
  if (activeIds.length === 0) {
    activeIds = [sets[0].id];
  }

  return { sets, activeIds };
}

/** Rank of a category without an explicit priority: 10 per level of depth. */
export function defaultCategoryRank(depth: number): number {
  return depth * 10;
}

function categoryRank(category: Category): number {
  const explicit = category.rule.priority ?? category.rule.weight;
  if (typeof explicit === 'number' && Number.isInteger(explicit)) {
    return explicit;
  }
  return defaultCategoryRank(category.name.length);
}

/**
 * True if the category has a regex rule that can actually match: a pattern, or `fields`.
 *
 * A blank regex would match every string, so it is treated as "no rule", the
 * same as aw-core's server-side categorize() does. Without this, views that
 * classify client-side (Top Applications, Top Window Titles) put everything
 * into a blank-regex category while server-categorized views (Sunburst,
 * Timeline, Top Categories) ignore it (#382).
 */
export function hasMatchableRegex(c: Category): boolean {
  return c.rule.type == 'regex' && (!!c.rule.regex || !!normalizeRuleFields(c.rule.fields));
}

/**
 * True if the regex rule's pattern, or each of its `fields`, can be compiled at all (#1482).
 *
 * aw-server rejects the whole categorize query with HTTP 400 when one rule's
 * regex does not compile, so a single malformed rule that an import or an old
 * save left behind breaks every categorized view. The servers (Rust `regex`,
 * Python `re`) accept some syntax JS does not, and those rules must keep
 * reaching the server. Before compiling, the pattern is rewritten into JS
 * syntax for this check only (the stored rule is never changed):
 *  - comment groups `(?#...)` are dropped;
 *  - standalone flag groups anywhere, e.g. `(?i)`, `(?-i)`, `(?i-s)`, `(?i)(?m)`;
 *  - scoped flag groups `(?i:x)` become `(?:x)`;
 *  - Python named groups `(?P<n>x)` and `(?P=n)` become `(?<n>x)` and `\k<n>`;
 *  - atomic groups `(?>x)` become `(?:x)`;
 *  - possessive quantifiers such as `++` and `*+` become greedy ones.
 * A pattern that turns on verbose mode (`x`) cannot be checked this way, since
 * its comments and whitespace are ignored by the server but not by JS, so it is
 * left for the server to judge. Other differences (e.g. Rust rejecting
 * lookahead that JS accepts) are not detected.
 */
function rewriteRegexForJs(pattern: string): string | null {
  let out = '';
  let inCharClass = false;
  let classStart = -1;
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '\\') {
      // Preserve escape pairs verbatim so escaped `(` or quantifiers are not
      // mistaken for server-only group openers or possessive quantifiers.
      out += pattern.slice(i, i + 2);
      i += 2;
      continue;
    }

    if (inCharClass) {
      out += ch;
      if (ch === ']' && i > classStart) {
        inCharClass = false;
      }
      i += 1;
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      classStart = pattern[i + 1] === '^' ? i + 2 : i + 1;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '(' && pattern[i + 1] === '?') {
      const rest = pattern.slice(i);
      // Verbose mode (`x`) and conditional groups have no JS equivalent: let the server decide.
      if (/^\(\?[a-wyzA-Z]*x[a-zA-Z-]*[:)]/.test(rest) || rest.startsWith('(?(')) {
        return null;
      }
      const comment = rest.match(/^\(\?#[^)]*\)/);
      if (comment) {
        i += comment[0].length;
        continue;
      }
      const standaloneFlags = rest.match(/^\(\?(?:[a-zA-Z]+(?:-[a-zA-Z]+)?|-[a-zA-Z]+)\)/);
      if (standaloneFlags) {
        i += standaloneFlags[0].length;
        continue;
      }
      const scopedFlags = rest.match(/^\(\?[a-zA-Z]*(?:-[a-zA-Z]+)?:/);
      if (scopedFlags) {
        out += '(?:';
        i += scopedFlags[0].length;
        continue;
      }
      const pyNamedGroup = rest.match(/^\(\?P<([A-Za-z_]\w*)>/);
      if (pyNamedGroup) {
        out += `(?<${pyNamedGroup[1]}>`;
        i += pyNamedGroup[0].length;
        continue;
      }
      const pyBackref = rest.match(/^\(\?P=([A-Za-z_]\w*)\)/);
      if (pyBackref) {
        out += `\\k<${pyBackref[1]}>`;
        i += pyBackref[0].length;
        continue;
      }
      if (rest.startsWith('(?>')) {
        out += '(?:';
        i += 3;
        continue;
      }
    }

    if ((ch === '*' || ch === '+' || ch === '?' || ch === '}') && pattern[i + 1] === '+') {
      out += ch;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

export function hasCompilableRegex(c: Category): boolean {
  if (c.rule.type != 'regex') return true;
  return [c.rule.regex, ...Object.values(normalizeRuleFields(c.rule.fields) ?? {})].every(
    pattern => !pattern || compiles(pattern)
  );
}

function compiles(pattern: string): boolean {
  const jsPattern = rewriteRegexForJs(pattern);
  if (jsPattern === null) return true;
  try {
    new RegExp(jsPattern);
    return true;
  } catch {
    return false;
  }
}

function pickHighestRanked(categories: Category[]) {
  return _.maxBy(categories, categoryRank);
}

// Rules can be edited in place by the category editor, so a cached regex is
// only reused while the pattern and the rule's flags are unchanged.
const regexCache = new WeakMap<Rule, { flags: string; compiled: Map<string, RegExp | null> }>();
// Whether a rule's pattern matches a value, however their accented letters are stored: macOS
// keeps "é" or "ガ" in file names, and so in window titles, as a letter and a separate mark,
// while a keyboard types one character. The servers compose both, too.
function matchesValue(re: RegExp | null, value: unknown): boolean {
  return !!re && typeof value === 'string' && valueForms(value).some(form => re.test(form));
}

// Spaces that look like the one on the keyboard: "105\u00a0x\u00a0148\u00a0mm"
const OTHER_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
// Characters nobody sees: "Microsoft\u200b Edge", "\u200eWhatsApp" on a Mac. The joiners
// U+200C and U+200D are not among them, they change how the letters around them look.
const INVISIBLE = /[\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;

// The forms of a value in which a rule may match it, the same as in the servers: the composed
// text and, if it has other spaces or invisible characters, the text as somebody would type it.
// The first stays, so that a rule that names such a character keeps matching.
function valueForms(value: string): string[] {
  const text = value.normalize('NFC');
  const typed = text.replace(OTHER_SPACES, ' ').replace(INVISIBLE, '').normalize('NFC');
  return typed === text ? [text] : [text, typed];
}

// A rule's pattern, composed like the values. Composing can break it: the ends of the range
// [\uf900-\ufa6d] trade places. Then it is used as written.
function composedRegExp(source: string, flags: string): RegExp {
  try {
    return new RegExp(source.normalize('NFC'), flags);
  } catch {
    return new RegExp(source, flags);
  }
}

// Returns null for a pattern JS cannot compile (e.g. a server-valid `(?i)x` or an
// unclosed `[` that an import accepted). Such a rule never matches, instead of
// throwing out of every colouring/filtering call for every event (#1405).
function ruleRegExp(rule: Rule, source: string): RegExp | null {
  // using 'm' flag to make `$` and `^` in rules work
  const flags = (rule.ignore_case ? 'i' : '') + 'm';
  let cached = regexCache.get(rule);
  if (!cached || cached.flags !== flags) {
    cached = { flags, compiled: new Map() };
    regexCache.set(rule, cached);
  }
  let re = cached.compiled.get(source);
  if (re === undefined) {
    try {
      re = composedRegExp(source, flags);
    } catch (e) {
      console.warn(`Skipping category rule with an uncompilable regex: ${source}`, e);
      re = null;
    }
    cached.compiled.set(source, re);
  }
  return re;
}

// Whether an event satisfies a `fields` rule: every named field is text and matches its pattern.
function fieldsMatch(rule: Rule, data: IEvent['data']): boolean {
  const { regex, select_keys, fields } = rule;
  // The servers match nothing for a rule that mixes the two forms or has an unusable entry.
  const usable = normalizeRuleFields(fields);
  if (regex || select_keys?.length || !usable || !_.isEqual(usable, fields)) return false;
  return Object.entries(usable).every(([key, pattern]) => {
    return matchesValue(ruleRegExp(rule, pattern), data[key]);
  });
}

export function matchString(
  str: string,
  categories: Category[] | null,
  event?: IEvent
): Category | null {
  if (!categories) {
    console.log(
      'Categories not passed, loading... (if you see this outside of a test, you should probably pass them)'
    );
    categories = loadClasses();
  }

  // Prepared once here, not again for every rule (see matchesValue).
  const forms = typeof str === 'string' ? valueForms(str) : [];

  // Find the matching category.
  // If several categories match, explicit priority wins; otherwise depth wins.
  const matchingCats = categories.filter(hasMatchableRegex).filter(category => {
    // Without the event there is no telling which field `str` came from.
    if (category.rule.fields) return !!event && fieldsMatch(category.rule, event.data);
    const re = ruleRegExp(category.rule, category.rule.regex);
    if (!re) return false;
    const selectKeys = normalizeSelectKeys(category.rule.select_keys);
    if (event && selectKeys) {
      return selectKeys.some(key => matchesValue(re, event.data[key]));
    }
    return forms.some(form => re.test(form));
  });
  if (matchingCats.length > 0) {
    return pickHighestRanked(matchingCats);
  }
  return null;
}

// this is used only in tests
export function classifyEvents(events: IEvent[], categories: Category[]): IEvent[] {
  const regexes: [Category, RegExp][] = categories.filter(hasMatchableRegex).map(c => {
    const re = composedRegExp(c.rule.regex ?? '', c.rule.ignore_case ? 'i' : '');
    return [c, re];
  });

  return events.map((e: IEvent) => {
    const matchingCats = regexes.filter(([category, re]) => {
      if (category.rule.fields) return fieldsMatch(category.rule, e.data);
      const keys = normalizeSelectKeys(category.rule.select_keys) || CLASSIFY_KEYS;
      return keys.some(key => matchesValue(re, e.data[key]));
    });
    e.data.$category =
      matchingCats.length > 0
        ? pickHighestRanked(matchingCats.map(([category]) => category)).name
        : UNCATEGORIZED;
    return e;
  });
}
