// Runs `task` while no other tab of this browser runs one under the same name.
// The server can only replace a whole setting, so a list that is read, edited and
// written back loses an entry if two tabs do that at the same time.
// Web Locks exist only on localhost and https; elsewhere the task runs unguarded.
export async function withTabLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return task();
  let result: T;
  await locks.request(`aw-webui:${name}`, async () => {
    result = await task();
  });
  return result;
}
