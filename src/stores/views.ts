import { defineStore } from 'pinia';
import { set, del } from 'vue';
import { useSettingsStore } from './settings';
import { withTabLock } from '~/util/tabLock';

/** Items per row on large screens: 1 = full width, 2 = half, 3 = a third. */
export type ElementWidth = 1 | 2 | 3;

interface IElement {
  type: string;
  // Stored by every default view, but never read for layout (see `width`).
  size?: number;
  // Chosen by the user in edit mode. Unset keeps the per-type default.
  width?: ElementWidth;
  props?: Record<string, unknown>;
}

export interface View {
  id: string;
  name: string;
  elements: IElement[];
  // Stored with the layout in the same settings write, never a separate key.
  customized?: boolean;
}

const desktopViews: View[] = [
  {
    id: 'summary',
    name: 'Summary',
    elements: [
      { type: 'top_apps', size: 3 },
      { type: 'top_titles', size: 3 },
      { type: 'timeline_barchart', size: 3 },
      { type: 'top_categories', size: 3 },
      { type: 'category_tree', size: 3 },
      { type: 'category_sunburst', size: 3 },
    ],
  },
  {
    id: 'window',
    name: 'Window',
    elements: [
      { type: 'top_apps', size: 3 },
      { type: 'top_titles', size: 3 },
    ],
  },
  {
    id: 'browser',
    name: 'Browser',
    elements: [
      { type: 'top_domains', size: 3 },
      { type: 'top_urls', size: 3 },
      { type: 'top_browser_titles', size: 3 },
    ],
  },
  {
    id: 'editor',
    name: 'Editor',
    elements: [
      { type: 'top_editor_files', size: 3 },
      { type: 'top_editor_projects', size: 3 },
      { type: 'top_editor_languages', size: 3 },
    ],
  },
];

export const androidViews: View[] = [
  {
    id: 'summary',
    name: 'Summary',
    elements: [
      { type: 'top_apps', size: 3 },
      { type: 'top_categories', size: 3 },
      { type: 'timeline_barchart', size: 3 },
      { type: 'category_tree', size: 3 },
      { type: 'category_sunburst', size: 3 },
    ],
  },
  {
    id: 'browser',
    name: 'Browser',
    elements: [
      { type: 'top_domains', size: 3 },
      { type: 'top_urls', size: 3 },
      { type: 'top_browser_titles', size: 3 },
    ],
  },
];

const onAndroid = Boolean(process.env.VUE_APP_ON_ANDROID);

export const defaultViews = onAndroid ? androidViews : desktopViews;

// Desktop defaults that Android builds persisted by mistake. From the ESM config
// switch until #1061, `--os=android` was ignored, so Android shipped
// `desktopViews` as its default, and `settings.save()` writes every key, so any
// settings change stored them on the server. The first entry is the layout
// before `top_browser_titles` was added (#631). Keep this historical snapshot
// independent of desktopViews, so later default changes do not change matching.
const LEGACY_DESKTOP_WITH_BROWSER_TITLES: View[] = [
  {
    id: 'summary',
    name: 'Summary',
    elements: [
      { type: 'top_apps', size: 3 },
      { type: 'top_titles', size: 3 },
      { type: 'timeline_barchart', size: 3 },
      { type: 'top_categories', size: 3 },
      { type: 'category_tree', size: 3 },
      { type: 'category_sunburst', size: 3 },
    ],
  },
  {
    id: 'window',
    name: 'Window',
    elements: [
      { type: 'top_apps', size: 3 },
      { type: 'top_titles', size: 3 },
    ],
  },
  {
    id: 'browser',
    name: 'Browser',
    elements: [
      { type: 'top_domains', size: 3 },
      { type: 'top_urls', size: 3 },
      { type: 'top_browser_titles', size: 3 },
    ],
  },
  {
    id: 'editor',
    name: 'Editor',
    elements: [
      { type: 'top_editor_files', size: 3 },
      { type: 'top_editor_projects', size: 3 },
      { type: 'top_editor_languages', size: 3 },
    ],
  },
];
const LEGACY_DESKTOP_DEFAULTS: View[][] = [
  LEGACY_DESKTOP_WITH_BROWSER_TITLES.map(view =>
    view.id === 'browser'
      ? { ...view, elements: view.elements.filter(el => el.type !== 'top_browser_titles') }
      : view
  ),
  LEGACY_DESKTOP_WITH_BROWSER_TITLES,
];

// The Android default before it had a Browser view (#1321). Browser data was
// queried but no view showed it, so an unmodified copy gets the current default.
const LEGACY_ANDROID_SUMMARY_ONLY: View[] = [
  {
    id: 'summary',
    name: 'Summary',
    elements: [
      { type: 'top_apps', size: 3 },
      { type: 'top_categories', size: 3 },
      { type: 'timeline_barchart', size: 3 },
      { type: 'category_tree', size: 3 },
      { type: 'category_sunburst', size: 3 },
    ],
  },
];

const LEGACY_ANDROID_DEFAULTS: View[][] = [...LEGACY_DESKTOP_DEFAULTS, LEGACY_ANDROID_SUMMARY_ONLY];

/**
 * Compare two view layouts element by element.
 *
 * `ignoreWidth` is for presentation-only callers: a card width has no effect
 * below `md` (every card is full width there), so a desktop-only width tweak
 * must not change phone presentation. Migration callers keep the default,
 * where a non-null width *is* a user edit worth preserving.
 */
function sameLayout(a: View[], b: View[], ignoreWidth = false): boolean {
  return (
    a.length === b.length &&
    a.every((view, i) => {
      const other = b[i];
      return (
        view.id === other.id &&
        view.name === other.name &&
        Array.isArray(view.elements) &&
        view.elements.length === other.elements.length &&
        view.elements.every(
          (el, j) =>
            el.type === other.elements[j].type &&
            el.size === other.elements[j].size &&
            // A null width renders as Automatic, so it is not a user edit.
            (ignoreWidth || el.width == null) &&
            el.props === undefined
        )
      );
    })
  );
}

/**
 * On Android, replace stored views that are an unmodified earlier default (the
 * desktop layout, aw-android#321, or the summary-only Android layout, #1321)
 * with the Android defaults. Views the user edited are kept.
 */
export function migrateStoredViews(stored: View[], isAndroid: boolean = onAndroid): View[] {
  if (!isAndroid || !Array.isArray(stored) || stored.some(view => view.customized === true)) {
    return stored;
  }
  if (!LEGACY_ANDROID_DEFAULTS.some(legacy => sameLayout(stored, legacy))) {
    return stored;
  }
  // A copy, so later view edits don't mutate the shared default.
  return JSON.parse(JSON.stringify(androidViews));
}

interface State {
  views: View[];
  // Ids this tab has shown. A stored view that is not among them came from elsewhere;
  // one that is, but is no longer in `views`, was removed here.
  seenIds: string[];
  saving: boolean;
}

export const useViewsStore = defineStore('views', {
  state: (): State => ({
    views: [],
    seenIds: [],
    saving: false,
  }),
  getters: {
    getViewById: state => (id: string) => state.views.find(view => view.id === id),
    // Presentation only: recognize both platform defaults without rewriting saved views.
    isDefaultSummary:
      () =>
      (view?: View): boolean =>
        !!view &&
        [desktopViews[0], androidViews[0]].some(summary =>
          // Width is a desktop-only presentation detail, so ignore it here:
          // setting it must not disable the phone chart-first reorder.
          sameLayout([view], [summary], true)
        ),
  },
  actions: {
    async load() {
      const settingsStore = useSettingsStore();
      await settingsStore.ensureLoaded();
      const views = migrateStoredViews(settingsStore.views);
      this.loadViews(views);
    },
    async save() {
      // ActivityView can remount during a pending save. Own the lock here so
      // a later invocation cannot race the pending write or its rollback.
      if (this.saving) throw new Error('A view save is already in progress');
      this.saving = true;
      try {
        const settingsStore = useSettingsStore();
        // Settings.update patches its state before persistence. Keep its confirmed
        // baseline separate from the draft, including when persistence rejects.
        const confirmed = JSON.parse(JSON.stringify(settingsStore.views));
        const draft: View[] = JSON.parse(JSON.stringify(this.views));
        // A user can recreate an old default by deleting Browser. Persist the
        // distinction inside that layout, atomically with the views write.
        const keepCustomized =
          Array.isArray(confirmed) &&
          confirmed.some((view: View) => view.customized === true) &&
          sameLayout(draft, confirmed);
        if (
          (onAndroid || keepCustomized) &&
          LEGACY_ANDROID_DEFAULTS.some(legacy => sameLayout(draft, legacy))
        ) {
          draft[0].customized = true;
        }
        try {
          await withTabLock('views', () => settingsStore.update({ views: draft }));
        } catch (error) {
          settingsStore.$patch({ views: confirmed });
          throw error;
        }
        await this.load();
      } finally {
        this.saving = false;
      }
    },
    // Persist a new empty view on top of the *persisted* layout. save() would
    // serialise the in-memory list, which may hold unsaved ActivityView edits;
    // those must stay drafts. The view shows in the list right away (so the
    // form can't submit it twice) and is removed again if persistence fails.
    async saveNewView(this: State, view: View) {
      if (this.saving) throw new Error('A view save is already in progress');
      this.saving = true;
      const added = !this.views.some(v => v.id === view.id);
      if (added) this.views.push({ ...view, elements: [] });
      try {
        const settingsStore = useSettingsStore();
        const stored = await withTabLock('views', async () => {
          // Another tab may have added views since this one loaded the settings.
          await settingsStore.load();
          const confirmed = JSON.parse(JSON.stringify(settingsStore.views));
          const current = migrateStoredViews(confirmed);
          // Restore defaults drops custom views from the draft but not from
          // settings, so the draft alone cannot tell whether the id is free.
          if (current.some(v => v.id === view.id)) {
            throw new Error(`A saved view already uses the id "${view.id}"`);
          }
          const draft = [...current, { ...view, elements: [] }];
          try {
            await settingsStore.update({ views: draft });
          } catch (error) {
            settingsStore.$patch({ views: confirmed });
            throw error;
          }
          return current;
        });
        // Show those views here too, or the next layout save would drop them.
        const elsewhere = stored.filter(
          v => !this.seenIds.includes(v.id) && !this.views.some(shown => shown.id === v.id)
        );
        this.views.splice(-1, 0, ...JSON.parse(JSON.stringify(elsewhere)));
        this.seenIds.push(view.id, ...elsewhere.map(v => v.id));
      } catch (error) {
        if (added) {
          const idx = this.views.findIndex(v => v.id === view.id);
          if (idx >= 0) this.views.splice(idx, 1);
        }
        throw error;
      } finally {
        this.saving = false;
      }
    },
    // An id is taken if the draft or the saved layout uses it.
    isViewIdTaken(this: State, id: string): boolean {
      const stored = migrateStoredViews(useSettingsStore().views);
      return [...this.views, ...stored].some(v => v.id === id);
    },
    loadViews(views: View[]) {
      // Persistence metadata is not part of the editable layout.
      const editable = views.map(({ customized: _customized, ...view }) => view);
      this.$patch({
        views: JSON.parse(JSON.stringify(editable)),
        seenIds: editable.map(view => view.id),
      });
      console.log('Loaded views:', this.views);
    },
    clearViews(this: State) {
      this.views = [];
    },
    setElements(this: State, { view_id, elements }: { view_id: string; elements: IElement[] }) {
      this.views.find(v => v.id == view_id).elements = elements;
    },
    restoreDefaults(this: State) {
      this.views = JSON.parse(JSON.stringify(defaultViews));
    },
    viewsForHost(_host: string): View[] {
      return this.views;
    },
    addView(this: State, view: View) {
      this.views.push({ ...view, elements: [] });
    },
    removeView(this: State, { view_id }) {
      const idx = this.views.map(v => v.id).indexOf(view_id);
      this.views.splice(idx, 1);
    },
    editView(
      this: State,
      {
        view_id,
        el_id,
        type,
        props,
      }: { view_id: string; el_id: string; type: string; props: Record<string, unknown> }
    ) {
      console.log(view_id, el_id, type, props);
      console.log(this.views);
      const element = this.views.find(v => v.id == view_id).elements[el_id];
      element.type = type;
      element.props = props;
    },
    setVisualizationWidth(
      this: State,
      { view_id, el_id, width }: { view_id: string; el_id: number; width: ElementWidth | null }
    ) {
      const element = this.views.find(v => v.id == view_id).elements[el_id];
      // Most elements have no `width` key yet; Vue 2 only tracks added or
      // removed keys through set/del.
      if (width === null) {
        del(element, 'width');
      } else {
        set(element, 'width', width);
      }
    },
    addVisualization(this: State, { view_id, type }) {
      this.views.find(v => v.id == view_id).elements.push({ type: type });
    },
    removeVisualization(this: State, { view_id, el_id }) {
      this.views.find(v => v.id == view_id).elements.splice(el_id, 1);
    },
  },
});
