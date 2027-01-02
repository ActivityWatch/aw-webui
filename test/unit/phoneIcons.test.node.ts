import { readFileSync } from 'fs';
import { resolve } from 'path';

test('phone icons use a maintained framework-neutral package with a locked integrity hash', () => {
  const root = resolve(__dirname, '../..');
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));
  expect(manifest.dependencies['lucide-vue']).toBeUndefined();
  const entry = lock.packages['node_modules/lucide'];
  expect(entry.version).toBe(manifest.dependencies.lucide);
  expect(entry.deprecated).toBeUndefined();
  expect(entry.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
});
