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

/** Follow a category path, or a path below a renamed category, through renames in order. */
export function movePath(path: string[], renames: CategoryRename[]): string[] {
  return renames.reduce(
    (p, { from, to }) =>
      _.isEqual(p.slice(0, from.length), from) ? to.concat(p.slice(from.length)) : p,
    path
  );
}

/**
 * Settings that store a category path, with those paths moved along with the renames.
 * Contains only the settings that change.
 */
export function moveSettingsPaths(
  settings: Record<string, any>,
  renames: CategoryRename[]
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
              typeof category === 'string'
                ? movePath(category.split(AW_NOTIFY_SEPARATOR), renames).join(AW_NOTIFY_SEPARATOR)
                : category
            ),
          }
        : notify,
  };
  return _.pickBy(moved, (value, key) => !_.isEqual(value, settings[key]));
}

/** Update the stored goals, hidden categories and notification alerts after a saved rename. */
export async function saveRenamedPaths(renames: CategoryRename[]): Promise<void> {
  // Read from the server: the notification settings are saved without the settings store.
  const client = getClient();
  const moved = moveSettingsPaths(await client.get_settings(), renames);
  const { [AW_NOTIFY_KEY]: notify, ...rest } = moved;
  if (Object.keys(rest).length > 0) await useSettingsStore().update(rest);
  if (notify) {
    await client.req.post(`/0/settings/${AW_NOTIFY_KEY}`, notify, {
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
