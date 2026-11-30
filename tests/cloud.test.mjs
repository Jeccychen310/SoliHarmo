import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createWorker } from '../worker/index.js';
import { buildCloud, projectRoot } from '../scripts/build-cloud.mjs';

const body = '<!doctype html><title>陪你唱</title>';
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

test('the real build is a self-contained ESM Worker with exact assets and manifest', async () => {
  const output = await mkdtemp(join(tmpdir(), 'duet-cloud-test-'));
  try {
    const result = await buildCloud(projectRoot, output);
    assert.ok(result.assets >= 19);
    const source = await readFile(result.worker, 'utf8');
    assert.equal(result.bytes, Buffer.byteLength(source));
    assert.ok(result.bytes < 64 * 1024 * 1024);
    const { default: built } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    const home = await built.fetch(new Request('https://studio.invalid/'));
    assert.equal(await home.text(), await readFile(resolve(projectRoot, 'index.html'), 'utf8'));
    const asset = await built.fetch(new Request('https://studio.invalid/assets/player.svg'));
    assert.equal(asset.headers.get('content-type'), 'image/svg+xml');
    assert.equal(await asset.text(), await readFile(resolve(projectRoot, 'assets/player.svg'), 'utf8'));
    const backing = await built.fetch(new Request('https://studio.invalid/assets/wo-zhidao.m4a'));
    const originalBacking = await readFile(resolve(projectRoot, 'assets/wo-zhidao.m4a'));
    assert.equal(backing.status, 200);
    assert.equal(backing.headers.get('content-type'), 'audio/mp4');
    assert.equal(Number(backing.headers.get('content-length')), originalBacking.length);
    assert.deepEqual(Buffer.from(await backing.arrayBuffer()), originalBacking);
    const lyrics = await built.fetch(new Request('https://studio.invalid/assets/wo-zhidao.lrc'));
    assert.equal(lyrics.status, 200);
    assert.equal(lyrics.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await lyrics.text(), await readFile(resolve(projectRoot, 'assets/wo-zhidao.lrc'), 'utf8'));
    assert.equal(await readFile(join(output, '.openai/hosting.json'), 'utf8'), await readFile(resolve(projectRoot, '.openai/hosting.json'), 'utf8'));
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
