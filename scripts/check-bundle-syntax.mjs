#!/usr/bin/env node
/**
 * Checks that every script of the built page can be read by a browser that knows JavaScript
 * up to ES2019 and modules, like the WebView Android 10 came with (Chromium 74). A single newer
 * operator, from a dependency or from the bundler itself, leaves the page blank there.
 * Usage: node scripts/check-bundle-syntax.mjs [dist]
 */
import fs from 'fs';
import path from 'path';
import { parse, tokTypes } from 'acorn';

const dist = process.argv[2] || 'dist';
const files = fs
  .readdirSync(dist, { recursive: true })
  .filter(name => name.endsWith('.js'))
  .map(name => path.join(dist, name));
const errors = [];
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  try {
    // Modules, import() and import.meta came to browsers before the rest of ES2020.
    parse(source, {
      ecmaVersion: 2020,
      sourceType: 'module',
      onToken: token => {
        if (token.type === tokTypes.questionDot || token.type === tokTypes.coalesce)
          throw Object.assign(new Error('Newer than ES2019'), { pos: token.start });
        if (token.type === tokTypes.num && typeof token.value === 'bigint')
          throw Object.assign(new Error('Newer than ES2019'), { pos: token.start });
      },
    });
  } catch (error) {
    if (error.pos === undefined) throw error;
    const context = source.slice(Math.max(0, error.pos - 60), error.pos + 40);
    errors.push(`${file}: ${error.message}\n  …${context}…`);
  }
}
if (files.length === 0) errors.push(`No scripts found in ${dist}, build the page first.`);
if (errors.length) {
  console.error(`Not readable for browsers from before 2020:\n${errors.join('\n')}`);
  process.exit(1);
}
console.log(`${files.length} scripts are readable up to ES2019.`);
