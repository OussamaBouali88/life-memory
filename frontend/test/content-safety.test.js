import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const srcDir = fileURLToPath(new URL('../src', import.meta.url));
const forbiddenSinks = [
  /dangerouslySetInnerHTML/,
  /\.innerHTML\s*=/,
  /\.outerHTML\s*=/,
  /document\.write\s*\(/,
  /\beval\s*\(/,
  /new\s+Function\s*\(/,
  /javascript\s*:/i,
  /data:\s*text\/html/i,
];

async function listSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(fullPath)));
    } else if (/\.(js|jsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

test('frontend renders user-generated content as escaped JSX text, never raw HTML', async () => {
  const files = await listSourceFiles(srcDir);
  assert.ok(files.length > 0);

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const pattern of forbiddenSinks) {
      assert.doesNotMatch(source, pattern, `${file} must not use ${pattern}`);
    }
  }
});
