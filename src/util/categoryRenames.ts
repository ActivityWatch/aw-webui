import _ from 'lodash';
import { useSettingsStore } from '~/stores/settings';
import { getClient } from '~/util/awclient';

export interface CategoryRename {
  from: string[];
  to: string[];
}

const AW_NOTIFY_KEY = 'aw-notify';
// How aw-notify writes a category path.
const AW_NOTIFY_SEPARATOR = ' > ';
// Stands for the total time in aw-notify, not for a category with that name.
const AW_NOTIFY_TOTAL = 'All';

/** The categories left after a change of sets. */
export interface CategoryCheck {
  categories: string[][];
}

export type RenameStep = CategoryRename | CategoryCheck;

/**
 * Follow a category path, or a path below a renamed category, through the steps in order.
 * At a check, a moved path that leads to no category goes back to where it was the last
 * time that view was active, or else to its original name.
 */
export function movePath(path: string[], steps: RenameStep[]): string[] {
  const rename = (p: string[], { from, to }: CategoryRename) =>
    _.isEqual(p.slice(0, from.length), from) ? to.concat(p.slice(from.length)) : p;
  let p = path;
  // Where a check sent the path away from, most recent first: switching back takes it there.
  let left: string[][] = [];
  for (const step of steps) {
    if ('categories' in step) {
      const exists = (q: string[]) => step.categories.some(c => _.isEqual(c, q));
      if (exists(p)) continue;
      const next = left.find(exists) ?? path;
      left = [p, ...left.filter(q => !_.isEqual(q, next))];
      p = next;
    } else {
      p = rename(p, step);
      left = left.map(q => rename(q, step));
    }
  }
  return p;
}

/** Follow a category as aw-notify writes it. */
export function moveNotifyCategory(category: string, steps: RenameStep[]): string {
  if (category === AW_NOTIFY_TOTAL) return category;
  return movePath(category.split(AW_NOTIFY_SEPARATOR), steps).join(AW_NOTIFY_SEPARATOR);
}

/**
 * Settings that store a category path, with those paths moved along with the renames.
 * Contains only the settings that change.
 */
export function moveSettingsPaths(
  settings: Record<string, any>,
  renames: RenameStep[]
): Record<string, any> {
  const move = (path: unknown) =>
    Array.isArray(path) && path.length > 0 ? movePath(path, renames) : path;
  const moveAlerts = (alerts: unknown, moveCategory: (category: any) => any) =>
    Array.isArray(alerts)
      ? alerts.map(a => (a && a.category ? { ...a, category: moveCategory(a.category) } : a))
      : alerts;

  const { alerts, activityHiddenCategories: hidden, [AW_NOTIFY_KEY]: notify } = settings;
  const moved = {
    alerts: moveAlerts(alerts, move),
    activityHiddenCategories: Array.isArray(hidden) ? hidden.map(move) : hidden,
    [AW_NOTIFY_KEY]:
      notify && notify.alerts
        ? {
            ...notify,
            alerts: moveAlerts(notify.alerts, category =>
              typeof category === 'string' ? moveNotifyCategory(category, renames) : category
            ),
          }
        : notify,
  };
  return _.pickBy(moved, (value, key) => !_.isEqual(value, settings[key]));
}

// Settings each rename has reached. A retry, or a later save that was queued with the
// same rename, must not move a path twice: after a swap that would undo it.
const applied = new WeakMap<RenameStep, Set<string>>();

let notifyQueue: Promise<unknown> = Promise.resolve();

/**
 * Run `work` once everything before it is done with the stored aw-notify setting. A rename
 * reads, changes and writes it, and so does the settings form: neither may do so halfway
 * through the other.
 */
export function withNotifySetting<T>(work: () => Promise<T>): Promise<T> {
  const run = notifyQueue.then(work);
  notifyQueue = run.catch(() => undefined);
  return run;
}

type RenameListener = (steps: RenameStep[]) => void;
const notifyListeners = new Set<RenameListener>();

/**
 * Call `listener` with the steps that were just applied to the stored aw-notify setting,
 * before anything queued behind them runs.
 * An open form holds its own copy, and saving that would bring the old names back.
 * Returns a function that stops it.
 */
export function onNotifyCategoriesMoved(listener: RenameListener): () => void {
  notifyListeners.add(listener);
  return () => notifyListeners.delete(listener);
}

/** Update the stored goals, hidden categories and notification alerts after a saved rename. */
export async function saveRenamedPaths(renames: RenameStep[]): Promise<void> {
  const keys = ['alerts', 'activityHiddenCategories', AW_NOTIFY_KEY];
  const remaining = (key: string) => renames.filter(r => !applied.get(r)?.has(key));
  if (keys.every(key => remaining(key).length === 0)) return;

  // Read from the server: the notification settings are saved without the settings store.
  const client = getClient();
  const settings = await client.get_settings();
  const markApplied = (key: string, steps: RenameStep[]) => {
    for (const r of steps) applied.set(r, (applied.get(r) ?? new Set()).add(key));
  };
  // One write per setting, so a failure leaves a clear record of what was moved.
  for (const key of keys.filter(k => k !== AW_NOTIFY_KEY)) {
    const todo = remaining(key);
    const moved = moveSettingsPaths({ [key]: settings[key] }, todo);
    if (key in moved) {
      const store = useSettingsStore();
      const previous = _.cloneDeep({ [key]: store[key] });
      try {
        await store.update(moved);
      } catch (error) {
        // update() patches the store before persisting: undo that, as persistAlerts does.
        store.$patch(previous);
        throw error;
      }
    }
    markApplied(key, todo);
  }
  await withNotifySetting(async () => {
    const key = AW_NOTIFY_KEY;
    const todo = remaining(key);
    if (todo.length === 0) return;
    // Read again: the form may have saved since.
    const moved = moveSettingsPaths({ [key]: (await client.get_settings())[key] }, todo);
    if (key in moved) {
      await client.req.post(`/0/settings/${key}`, moved[key], {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    markApplied(key, todo);
    notifyListeners.forEach(l => l(todo));
  });
}
