import assert from 'node:assert/strict';
import { readFile, readdir, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { projectRoot, publicFiles, CLOUD_STATUS } from './build-cloud.mjs';

const out = resolve(projectRoot, 'dist'), client = resolve(out, 'client');
const manifest = JSON.parse(await readFile(resolve(out, '.openai/hosting.json'), 'utf8'));
const original = JSON.parse(await readFile(resolve(projectRoot, '.openai/hosting.json'), 'utf8'));
assert.deepEqual(manifest, original, 'Build must preserve the registered manifest.');
assert.equal(manifest.static.directory, 'dist/client');
assert.equal(manifest.static.not_found_handling, 'none');
const files = await publicFiles(projectRoot);
for (const file of files) assert.deepEqual(await readFile(resolve(client, file)), await readFile(resolve(projectRoot, file)), `Asset bytes differ: ${file}`);
assert.deepEqual(JSON.parse(await readFile(resolve(client, 'api/status'), 'utf8')), CLOUD_STATUS);
assert.equal(JSON.parse(await readFile(resolve(client, 'api/health'), 'utf8')).ok, true);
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
assert.deepEqual((await walk(client)).sort(), [...files, 'api/status', 'api/health'].sort(), 'Only allowlisted public files may ship.');
await assert.rejects(lstat(resolve(out, 'server')), {code: 'ENOENT'}, 'Obsolete embedded Worker must be removed.');
console.log(`Validated static Site, original audio bytes, public allowlist and status (${files.length + 2} files).`);
