import assert from 'node:assert/strict';
import { readFile, readdir, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { projectRoot, publicFiles, CLOUD_STATUS, WEB_DIR } from './build-cloud.mjs';

const out = resolve(projectRoot, 'dist'), client = resolve(out, 'client');
const manifest = JSON.parse(await readFile(resolve(out, '.openai/hosting.json'), 'utf8'));
const original = JSON.parse(await readFile(resolve(projectRoot, '.openai/hosting.json'), 'utf8'));
assert.deepEqual(manifest, original, 'Build must preserve the registered manifest.');
assert.equal(manifest.static, undefined);
assert.equal(manifest.d1, 'DB');
assert.equal(manifest.r2, 'BUCKET');
const files = await publicFiles(projectRoot);
for (const file of files) assert.deepEqual(await readFile(resolve(client, file)), await readFile(resolve(projectRoot, WEB_DIR, file)), `Asset bytes differ: ${file}`);

async function walk(directory, prefix = '') {
  const result = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const name = prefix + entry.name;
    assert.ok(entry.isDirectory() || entry.isFile(), `Special output file: ${name}`);
    if (entry.isDirectory()) result.push(...await walk(resolve(directory, entry.name), name + '/'));
    else result.push(name);
  }
  return result;
}
assert.deepEqual((await walk(client)).sort(), files.sort(), 'Only allowlisted public files may ship.');
assert.ok((await readFile(resolve(out, 'server/index.js'), 'utf8')).includes('libraryAPI'));
assert.ok((await readFile(resolve(out, 'server/library.js'), 'utf8')).includes("import './library-core.js'"));
console.log(`Validated Worker Site, original audio bytes, public allowlist and cloud library (${files.length} files).`);
