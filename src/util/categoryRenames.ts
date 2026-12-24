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
 * At a check, a moved path that leads to no category goes back to its original name.
 */
export function movePath(path: string[], steps: RenameStep[]): string[] {
  return steps.reduce((p, step) => {
    if ('categories' in step) return step.categories.some(c => _.isEqual(c, p)) ? p : path;
    const { from, to } = step;
    return _.isEqual(p.slice(0, from.length), from) ? to.concat(p.slice(from.length)) : p;
  }, path);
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
              typeof category === 'string' && category !== AW_NOTIFY_TOTAL
                ? movePath(category.split(AW_NOTIFY_SEPARATOR), renames).join(AW_NOTIFY_SEPARATOR)
                : category
            ),
          }
        : notify,
  };
  return _.pickBy(moved, (value, key) => !_.isEqual(value, settings[key]));
}

// Settings each rename has reached. A retry, or a later save that was queued with the
// same rename, must not move a path twice: after a swap that would undo it.
const applied = new WeakMap<RenameStep, Set<string>>();

/** Update the stored goals, hidden categories and notification alerts after a saved rename. */
export async function saveRenamedPaths(renames: RenameStep[]): Promise<void> {
  const keys = ['alerts', 'activityHiddenCategories', AW_NOTIFY_KEY];
  const remaining = (key: string) => renames.filter(r => !applied.get(r)?.has(key));
  if (keys.every(key => remaining(key).length === 0)) return;

  // Read from the server: the notification settings are saved without the settings store.
  const client = getClient();
  const settings = await client.get_settings();
  // One write per setting, so a failure leaves a clear record of what was moved.
  for (const key of keys) {
    const todo = remaining(key);
    const moved = moveSettingsPaths({ [key]: settings[key] }, todo);
    if (key in moved) {
      if (key === AW_NOTIFY_KEY) {
        await client.req.post(`/0/settings/${key}`, moved[key], {
          headers: { 'Content-Type': 'application/json' },
        });
      } else {
        await useSettingsStore().update(moved);
      }
    }
    for (const r of todo) applied.set(r, (applied.get(r) ?? new Set()).add(key));
  }
}
