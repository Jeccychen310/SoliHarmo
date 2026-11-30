import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, rm, mkdir, writeFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createWorker } from '../worker/index.js';
import { buildCloud, projectRoot, publicFiles } from '../scripts/build-cloud.mjs';

const audioEngineFiles = [
  'audio-engine.js', 'audio-worker.js', 'audio-pipeline.js',
  'harmony-rules.js', 'noise-engine.js', 'pitch-engine.js',
];
const vendorFiles = [
  'vendor/rnnoise/rnnoise.mjs', 'vendor/rnnoise/LICENSE-APACHE-2.0.txt',
  'vendor/rnnoise/LICENSE-RNNOISE.txt', 'vendor/rnnoise/NOTICE.txt',
  'vendor/signalsmith-stretch-1.3.2.js', 'vendor/signalsmith-license.txt',
  'vendor/signalsmith-notice.txt',
];

async function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const name = prefix + entry.name;
    assert.ok(entry.isFile() || entry.isDirectory(), `Unexpected special file: ${name}`);
    if (entry.isDirectory()) files.push(...await listFiles(join(directory, entry.name), name + '/'));
    else files.push(name);
  }
  return files.sort();
}

const body = '<!doctype html><title>SoliHarmo</title>';
const audioBytes = Buffer.from([0, 255, 128, 0, 32, 127, 195, 40, 254]);
const worker = createWorker({
  '/index.html': { body, contentType: 'text/html; charset=utf-8', byteLength: Buffer.byteLength(body), etag: '"home"' },
  '/app.js': { body: 'window.ready=true;', contentType: 'text/javascript; charset=utf-8', byteLength: 18, etag: '"app"' },
  '/assets/song.m4a': { body: audioBytes.toString('base64'), encoding: 'base64', contentType: 'audio/mp4', byteLength: audioBytes.length, etag: '"audio"' },
});
const request = (path, init) => worker.fetch(new Request(`https://studio.invalid${path}`, init));

test('home and static routes preserve content, MIME and security headers', async () => {
  const home = await request('/');
  assert.equal(home.status, 200);
  assert.equal(await home.text(), body);
  assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  const script = await request('/app.js?version=1');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
});

test('HEAD has no body and retains the correct UTF-8 content length', async () => {
  const response = await request('/', { method: 'HEAD' });
  assert.equal(await response.text(), '');
  assert.equal(Number(response.headers.get('content-length')), Buffer.byteLength(body));
});

test('matching etags revalidate assets without sending content', async () => {
  const response = await request('/', { headers: { 'If-None-Match': '"old", "home"' } });
  assert.equal(response.status, 304);
  assert.equal(await response.text(), '');
});

test('binary audio is returned byte-for-byte with decoded lengths and conditional GET/HEAD support', async () => {
  const response = await request('/assets/song.m4a');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/mp4');
  assert.equal(Number(response.headers.get('content-length')), audioBytes.length);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), audioBytes);
  const head = await request('/assets/song.m4a', {method: 'HEAD'});
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers.get('content-length')), audioBytes.length);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  assert.equal(head.headers.get('etag'), '"audio"');
  for (const method of ['GET', 'HEAD']) {
    const cached = await request('/assets/song.m4a', {method, headers: {'If-None-Match': '"audio"'}});
    assert.equal(cached.status, 304);
    assert.equal((await cached.arrayBuffer()).byteLength, 0);
  }
});

test('health and status explicitly distinguish cloud hosting from browser processing', async () => {
  const health = await (await request('/api/health')).json();
  assert.equal(health.ok, true);
  const response = await request('/api/status');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const status = await response.json();
  assert.equal(status.hosting, 'cloud-worker');
  assert.equal(status.audioProcessing, 'browser');
  assert.equal(status.recordingStorage, 'browser');
  for (const key of ['harmonizer', 'lyrics', 'cloudLyrics', 'decode']) assert.equal(status[key], false);
});

test('unconfigured audio APIs fail honestly without accepting jobs', async () => {
  for (const path of ['/api/lyrics', '/api/lyrics/cloud', '/api/harmonize', '/api/decode-backing']) {
    const response = await request(path, { method: 'POST', body: 'not-a-recording' });
    assert.equal(response.status, 503);
    assert.match(await response.text(), /未配置/);
  }
});

test('route method restrictions use the correct Allow header', async () => {
  assert.equal((await request('/', { method: 'POST' })).status, 405);
  const health = await request('/api/health', { method: 'POST' });
  assert.equal(health.headers.get('allow'), 'GET, HEAD');
  const lyrics = await request('/api/lyrics');
  assert.equal(lyrics.status, 405);
  assert.equal(lyrics.headers.get('allow'), 'POST');
});

test('unknown routes, source and private files never receive the HTML fallback', async () => {
  for (const path of ['/api/missing', '/server.py', '/.env', '/README.md', '/.openai/hosting.json', '/constructor']) {
    const response = await request(path);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), 'Not found');
  }
});

test('malformed and encoded traversal requests are rejected', async () => {
  for (const path of ['/assets/%2e%2e%2fserver.py', '/assets/%5c..%5cserver.py', '/%00', '/%zz']) {
    assert.equal((await request(path)).status, 400, path);
  }
  assert.equal((await request('/assets/../server.py')).status, 404);
});

test('public allowlist includes pinned audio engines and licenses without exposing other vendor files', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'duet-public-files-test-'));
  try {
    await mkdir(join(fixture, 'assets'));
    await mkdir(join(fixture, 'vendor/rnnoise'), {recursive: true});
    await writeFile(join(fixture, 'vendor/development.js'), 'private development helper');
    await writeFile(join(fixture, 'vendor/rnnoise/model-debug.json'), '{"debug":true}');
    await writeFile(join(fixture, 'assets/unlisted.json'), '{}');
    await writeFile(join(fixture, 'assets/cover.svg'), '<svg/>');
    const files = await publicFiles(fixture);
    for (const file of audioEngineFiles) assert.ok(files.includes(file), `Missing audio runtime: ${file}`);
    assert.deepEqual(files.filter(file => file.startsWith('vendor/')).sort(), [...vendorFiles].sort());
    assert.deepEqual(files.filter(file => file.startsWith('assets/')), ['assets/cover.svg']);
    assert.equal(new Set(files).size, files.length);
  } finally {
    await rm(fixture, {recursive: true, force: true});
  }
});

test('the cloud build ships exact engines, licenses and original accompaniment bytes as static assets', async () => {
  const output = await mkdtemp(join(tmpdir(), 'duet-cloud-test-'));
  try {
    await mkdir(join(output, 'server'));
    await writeFile(join(output, 'server/index.js'), 'obsolete worker');
    const result = await buildCloud(projectRoot, output);
    assert.equal(result.kind, 'static');
    assert.ok(result.assets >= 27);
    assert.equal(result.client, join(output, 'client'));
    assert.ok(result.bytes < 64 * 1024 * 1024);
    const files = await publicFiles(projectRoot);
    assert.equal(result.assets, files.length + 2);
    for (const file of [...audioEngineFiles, ...vendorFiles, 'assets/wo-zhidao.m4a', 'assets/dou-quan.m4a']) {
      assert.ok(files.includes(file), `Missing deployed asset: ${file}`);
    }
    for (const file of files) {
      assert.deepEqual(await readFile(join(result.client, file)), await readFile(resolve(projectRoot, file)), file);
    }
    assert.deepEqual(await listFiles(result.client), [...files, 'api/status', 'api/health'].sort());
    for (const privateFile of ['server.py', '.env', 'README.md', 'worker/index.js', 'tests/cloud.test.mjs', '.openai/hosting.json']) {
      await assert.rejects(lstat(join(result.client, privateFile)), {code: 'ENOENT'}, privateFile);
    }
    await assert.rejects(lstat(join(output, 'server')), {code: 'ENOENT'});
    const status = JSON.parse(await readFile(join(result.client, 'api/status'), 'utf8'));
    assert.equal(status.hosting, 'cloud-static');
    assert.equal(status.audioProcessing, 'browser');
    assert.equal(status.recordingStorage, 'browser');
    for (const flag of ['harmonizer', 'lyrics', 'cloudLyrics', 'decode']) assert.equal(status[flag], false);
    const health = JSON.parse(await readFile(join(result.client, 'api/health'), 'utf8'));
    assert.equal(health.ok, true);
    assert.equal(health.hosting, 'cloud-static');
    const manifest = JSON.parse(await readFile(join(output, '.openai/hosting.json'), 'utf8'));
    assert.deepEqual(manifest, JSON.parse(await readFile(resolve(projectRoot, '.openai/hosting.json'), 'utf8')));
    assert.deepEqual(manifest.static, {directory: 'dist/client', not_found_handling: 'none'});
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('the cloud build refuses to clean source directories', async () => {
  for (const directory of [projectRoot, resolve(projectRoot, '..'), resolve(projectRoot, 'assets')]) {
    await assert.rejects(buildCloud(projectRoot, directory), /Build output must/);
  }
});
