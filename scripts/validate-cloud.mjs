import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { projectRoot } from './build-cloud.mjs';

const source = await readFile(resolve(projectRoot, 'dist/server/index.js'), 'utf8');
const manifest = JSON.parse(await readFile(resolve(projectRoot, 'dist/.openai/hosting.json'), 'utf8'));
const original = JSON.parse(await readFile(resolve(projectRoot, '.openai/hosting.json'), 'utf8'));
assert.deepEqual(manifest, original, 'Build must preserve the registered manifest.');
const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
assert.equal(typeof worker?.fetch, 'function');
const response = await worker.fetch(new Request('https://studio.invalid/api/health'));
assert.equal(response.status, 200);
assert.equal((await response.json()).ok, true);
console.log(`Validated Worker ESM, manifest and health endpoint (${Buffer.byteLength(source).toLocaleString()} bytes).`);
