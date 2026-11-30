import { readFile, readdir, mkdir, writeFile, copyFile, rm, lstat } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_FILES = [
  'index.html', 'theme.css', 'workflow.css', 'app.js', 'home.js', 'diary.js',
  'asr-worker.js', 'mic-meter.js', 'harmony-lyrics.js',
  'audio-engine.js', 'audio-worker.js', 'audio-pipeline.js',
  'harmony-rules.js', 'noise-engine.js', 'pitch-engine.js',
  'story.js', 'story.css', 'guide.js', 'guide.css', 'learning.js', 'learning.css', 'discovery.js', 'discovery.css', 'product.html', 'product.md', 'flow.html',
];
// Ship only these pinned engines and their notices; vendor/ is not a public directory wildcard.
export const PUBLIC_VENDOR_FILES = [
  'vendor/rnnoise/rnnoise.mjs',
  'vendor/rnnoise/LICENSE-APACHE-2.0.txt',
  'vendor/rnnoise/LICENSE-RNNOISE.txt',
  'vendor/rnnoise/NOTICE.txt',
  'vendor/signalsmith-stretch-1.3.2.js',
  'vendor/signalsmith-license.txt',
  'vendor/signalsmith-notice.txt',
];
export const PUBLIC_ASSET_NAME = /^[a-z0-9-]+\.(?:svg|png|jpg|lrc|m4a|mp3|wav|ogg|flac)$/;
export const CLOUD_STATUS = Object.freeze({
  app: 'duet-studio-pixel', hosting: 'cloud-static', audioProcessing: 'browser', recordingStorage: 'browser',
  harmonizer: false, lyrics: false, cloudLyrics: false, decode: false,
});

export async function publicFiles(root = projectRoot) {
  const assets = (await readdir(resolve(root, 'assets'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && PUBLIC_ASSET_NAME.test(entry.name))
    .map(entry => `assets/${entry.name}`).sort();
  return [...PUBLIC_FILES, ...PUBLIC_VENDOR_FILES, ...assets];
}

export async function buildCloud(root = projectRoot, out = resolve(root, 'dist')) {
  root = resolve(root); out = resolve(out);
  const manifestText = await readFile(resolve(root, '.openai/hosting.json'), 'utf8');
  const manifest = JSON.parse(manifestText);
  if (typeof manifest.project_id !== 'string' || !manifest.project_id) throw new Error('A registered Sites project_id is required before building.');
  if (manifest.static?.directory !== 'dist/client') throw new Error('This build requires static.directory = dist/client.');
  if (manifest.d1 != null || manifest.r2 != null || manifest.capabilities?.length) throw new Error('Static hosting cannot use runtime bindings.');
  // Only the managed dist directory may be cleaned within the source project.
  // Separate temporary output roots are supported by the artifact tests.
  const inside = relative(root, out), ancestor = relative(out, root);
  if (!inside || !ancestor || (!ancestor.startsWith('..') && !isAbsolute(ancestor)) ||
      (out !== resolve(root, 'dist') && !inside.startsWith('..') && !isAbsolute(inside))) {
    throw new Error('Build output must be the project dist directory or a separate output directory.');
  }
  const outputStat = await lstat(out).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (outputStat?.isSymbolicLink()) throw new Error('Build output cannot be a symlink.');
  const files = await publicFiles(root);
  // Remove generated outputs, including the old audio-embedded Worker, never source files.
  for (const directory of ['client', 'server', '.openai']) await rm(resolve(out, directory), {recursive: true, force: true});
  const client = resolve(out, 'client');
  await mkdir(resolve(client, 'assets'), {recursive: true});
  await mkdir(resolve(client, 'api'), {recursive: true});
  await mkdir(resolve(out, '.openai'), {recursive: true});
  let bytes = 0;
  for (const file of files) {
    const destination = resolve(client, file);
    await mkdir(dirname(destination), {recursive: true});
    await copyFile(resolve(root, file), destination);
    bytes += (await lstat(resolve(client, file))).size;
  }
  const generated = {
    'api/status': CLOUD_STATUS,
    'api/health': {ok: true, service: 'duet-studio', hosting: 'cloud-static', audioProcessing: 'browser'},
  };
  for (const [file, value] of Object.entries(generated)) {
    const content = JSON.stringify(value) + '\n';
    await writeFile(resolve(client, file), content);
    bytes += Buffer.byteLength(content);
  }
  await writeFile(resolve(out, '.openai/hosting.json'), manifestText);
  return {kind: 'static', assets: files.length + Object.keys(generated).length, bytes, client};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await buildCloud()));
}
