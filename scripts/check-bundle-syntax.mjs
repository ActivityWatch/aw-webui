#!/usr/bin/env node
/**
 * Checks that every script of the built page can be read by a browser that knows JavaScript
 * up to ES2019, like the WebView Android 10 came with (Chromium 74). A single newer operator,
 * from a dependency or from webpack itself, leaves the page blank there.
 * Usage: node scripts/check-bundle-syntax.mjs [dist]
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

// The parser webpack itself uses, so this needs no dependency of its own.
const { resolve } = createRequire(import.meta.url);
const { parse } = createRequire(resolve('webpack'))('acorn');

const dist = process.argv[2] || 'dist';
const files = fs
  .readdirSync(dist, { recursive: true })
  .filter(name => name.endsWith('.js'))
  .map(name => path.join(dist, name));
const errors = [];
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  try {
    parse(source, { ecmaVersion: 2019 });
  } catch (error) {
    if (error.pos === undefined) throw error;
    errors.push(`${file}: ${error.message}\n  …${source.slice(error.pos - 60, error.pos + 40)}…`);
  }
}
if (files.length === 0) errors.push(`No scripts found in ${dist}, build the page first.`);
if (errors.length) {
  console.error(`Not readable for browsers from before 2020:\n${errors.join('\n')}`);
  process.exit(1);
}
console.log(`${files.length} scripts are readable up to ES2019.`);
