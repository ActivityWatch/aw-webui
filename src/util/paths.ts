/** Last path component for watcher paths, independent of the server's OS. */
export function pathBasename(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() || '';
}
