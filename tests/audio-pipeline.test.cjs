'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const pipeline = require('../web/audio-pipeline.js');
const bridge = require('../web/audio-engine.js');
const rules = require('../web/harmony-rules.js');
const C = {root: 0, mode: 'major'};

function fixture(settings = {}) {
  const events = [], renderedOptions = [];
  const dependencies = {
    noise: {async process(input, options) {
      events.push('denoise');
      assert.equal(options.amount, .20);
      options.onProgress(0);
      for (let i = 0; i < input.length; i++) input[i] *= .5;
      options.onProgress(1);
      return input;
    }},
    rules: {...rules,
      analyze(input, sampleRate, options) {
        events.push('analyze');
        assert.ok(Math.abs(input[0] - .1) < 1e-7);
        const frames = Array.from({length: 10}, (_, index) => ({at: index * .02, midi: 60, f0: 261.63, voiced: true, confidence: 1}));
        return {frames, notes: settings.noPitch ? [] : frames, hopSeconds: .02,
          key: settings.fallback ? rules.estimateKey([]) : rules.estimateKey([], options.key || C)};
      },
      plan(analysis, options) { events.push(`plan:${options.voice}`); return rules.plan(analysis, options); }
    },
    pitch: {async create() {
      events.push('create');
      return {
        async render(input, options) {
          events.push('render');
          renderedOptions.push(options);
          options.onProgress(0);
          if (settings.renderError) throw new Error('DSP failed');
          options.onProgress(1);
          return input.slice();
        },
        dispose() { events.push('dispose'); }
      };
    }}
  };
  return {runner: pipeline.create(dependencies), events, renderedOptions};
}

test('pipeline orders gentle denoise → analysis/rules → sequential render and owns its samples', async () => {
  const {runner, events, renderedOptions} = fixture();
  const input = new Float32Array(9600).fill(.2), original = input.slice(), progress = [];
  const result = await runner.run(input, {sampleRate: 48000, key: C, onProgress: value => progress.push(value)});
  assert.deepEqual(events, ['denoise', 'analyze', 'plan:lower-third', 'plan:upper-third', 'create', 'render', 'render', 'dispose']);
  assert.deepEqual(input, original);
  assert.notEqual(result.voice.buffer, input.buffer);
  assert.ok(result.voice.every(value => Math.abs(value - .1) < 1e-7));
  assert.deepEqual(result.tracks.map(track => track.id), ['lower-third', 'upper-third']);
  assert.ok(result.tracks.every(track => track.on && track.data.length === input.length && track.data.every(Number.isFinite)));
  assert.equal(result.expected, 2);
  assert.equal(result.keyLabel, 'C 大调');
  assert.ok(renderedOptions.every(options => options.formantPreserve && options.transitionMs === 25));
  assert.ok(progress.every((value, i) => value.stage && value.progress >= 0 && value.progress <= 1 && (!i || value.progress >= progress[i - 1].progress)));
  assert.equal(progress.at(-1).progress, 1);
});

test('selected upper-sixth respects absolute song chord timestamps and forwards formant toggle', async () => {
  const {runner, renderedOptions} = fixture();
  const result = await runner.run(new Float32Array(9600).fill(.2), {
    sampleRate: 48000, key: C, voices: ['upper-sixth'], formantPreserve: false,
    chordText: '0:00 Am\n0:15 C\n0:15.10 Am', takeStart: 15
  });
  assert.equal(result.tracks.length, 1);
  assert.equal(result.tracks[0].label, '高六度');
  assert.equal(renderedOptions[0].formantPreserve, false);
  assert.equal(renderedOptions[0].timeline[0].semitones, 7);
  assert.equal(renderedOptions[0].timeline[5].semitones, 9);
  assert.ok(result.warnings.some(warning => warning.includes('和弦优先')));
});

test('invalid chords, missing pitch and fallback key stop generation rather than silently changing rules', async () => {
  const input = new Float32Array(9600).fill(.2);
  const invalid = fixture();
  await assert.rejects(invalid.runner.run(input, {key: C, chordText: '0:99 C'}), /第 1 行/);
  assert.deepEqual(invalid.events, []);
  const missing = fixture({noPitch: true});
  await assert.rejects(missing.runner.run(input, {key: C}), /没听到稳定/);
  assert.ok(!missing.events.includes('create'));
  const fallback = fixture({fallback: true});
  await assert.rejects(fallback.runner.run(input), /手动选择歌曲调性/);
  assert.ok(!fallback.events.includes('create'));
  await assert.rejects(pipeline.run(new Float32Array([NaN]), {operation: 'denoise'}), /无效采样/);
});

test('denoise-only avoids harmony work, and disabled denoise returns an independent original', async () => {
  const {runner, events} = fixture(), input = new Float32Array(9600).fill(.2);
  const result = await runner.run(input, {operation: 'denoise', sampleRate: 48000, chordText: 'irrelevant'});
  assert.deepEqual(events, ['denoise']);
  assert.deepEqual(result.tracks, []);
  const clean = await pipeline.run(input, {operation: 'denoise', denoise: false});
  assert.deepEqual(clean.voice, input);
  assert.notEqual(clean.voice.buffer, input.buffer);
});

test('gain envelopes carry consonants, fade rests and never modify the rendered input', () => {
  const sampleRate = 48000, input = new Float32Array(sampleRate / 2).fill(1);
  const output = pipeline.applyGain(input, [
    {at: 0, gain: 1, voiced: true}, {at: .1, gain: 1, voiced: false},
    {at: .14, gain: 1, voiced: true}, {at: .3, gain: 0, voiced: false}
  ], sampleRate);
  assert.ok(output[Math.round(.12 * sampleRate)] > .99, 'unvoiced consonant is not gated');
  assert.ok(output[Math.round(.47 * sampleRate)] < 1e-6, 'rest fades away');
  assert.ok(input.every(value => value === 1));
  assert.ok(output.every((value, i) => Number.isFinite(value) && value >= 0 && value <= 1 && (!i || Math.abs(value - output[i - 1]) < .004)));
});

test('cancellation and renderer errors propagate and dispose the shared pitch instance', async () => {
  const input = new Float32Array(9600).fill(.2), controller = new AbortController(), cancelled = fixture();
  await assert.rejects(cancelled.runner.run(input, {key: C, signal: controller.signal,
    onProgress({stage}) { if (stage === '生成低三度') controller.abort(); }
  }), {name: 'AbortError'});
  assert.equal(cancelled.events.at(-1), 'dispose');
  const broken = fixture({renderError: true});
  await assert.rejects(broken.runner.run(input, {key: C}), /DSP failed/);
  assert.equal(broken.events.at(-1), 'dispose');
  const preAborted = fixture();
  await assert.rejects(preAborted.runner.run(input, {signal: controller.signal}), {name: 'AbortError'});
  assert.deepEqual(preAborted.events, []);
});

class FakeWorker {
  static instances = [];
  constructor(url, options) { this.url = url; this.options = options; FakeWorker.instances.push(this); }
  postMessage(packet, transfers) { this.packet = structuredClone(packet, {transfer: transfers}); }
  terminate() { this.terminated = true; }
  emit(data) { this.onmessage?.({data}); }
}
const fakeBridge = () => bridge.create({Worker: FakeWorker, workerUrl: 'https://example.test/audio-worker.js'});

test('worker bridge transfers only a copy, returns result, forwards progress and cleans up', async () => {
  const input = new Float32Array([.1, .2, .3]), before = input.slice(), progress = [];
  const pending = fakeBridge().run(input, {key: C, onProgress: value => progress.push(value)});
  const worker = FakeWorker.instances.at(-1);
  assert.equal(worker.options.type, 'module');
  assert.equal(input.byteLength, 12);
  assert.deepEqual(input, before);
  assert.deepEqual(worker.packet.input, before);
  assert.ok(!Object.hasOwn(worker.packet.options, 'onProgress'));
  assert.ok(!Object.hasOwn(worker.packet.options, 'signal'));
  worker.emit({type: 'progress', stage: '轻度降噪', progress: .1});
  const result = {voice: before.slice(), tracks: [], expected: 0, keyLabel: '', warnings: []};
  worker.emit({type: 'result', result});
  assert.equal(await pending, result);
  assert.deepEqual(progress, [{stage: '轻度降噪', progress: .1}]);
  assert.equal(worker.terminated, true);
});

test('worker bridge abort terminates promptly and worker failures never fall back silently', async () => {
  const input = new Float32Array([.1]), controller = new AbortController();
  const pending = fakeBridge().run(input, {signal: controller.signal});
  const cancelled = FakeWorker.instances.at(-1);
  controller.abort();
  await assert.rejects(pending, {name: 'AbortError'});
  assert.equal(cancelled.terminated, true);
  assert.equal(input.byteLength, 4);
  const failure = fakeBridge().run(input);
  const failed = FakeWorker.instances.at(-1);
  failed.emit({type: 'error', error: {name: 'Error', message: '模型加载失败'}});
  await assert.rejects(failure, /模型加载失败/);
  assert.equal(failed.terminated, true);
});

test('real RNNoise → rules → Signalsmith produces an aligned sixth from the singer at 48 kHz', async () => {
  globalThis.WorkerGlobalScope ??= class WorkerGlobalScope {};
  globalThis.self ??= globalThis;
  globalThis.location ??= {href: 'https://example.test/audio-worker.js'};
  const sampleRate = 48000, seconds = .85, input = new Float32Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < input.length; i++) input[i] = .22 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
  const original = input.slice();
  const result = await pipeline.run(input, {sampleRate, key: {root: 9, mode: 'minor'}, voices: ['upper-sixth'], denoise: true, formantPreserve: true});
  assert.deepEqual(input, original);
  assert.equal(result.voice.length, input.length);
  assert.equal(result.tracks.length, 1);
  const output = result.tracks[0].data;
  assert.equal(output.length, input.length);
  assert.ok(output.every(Number.isFinite));
  const crossings = [];
  for (let i = Math.floor(sampleRate * .25); i < sampleRate * .7; i++) {
    if (output[i - 1] <= 0 && output[i] > 0) crossings.push(i - 1 - output[i - 1] / (output[i] - output[i - 1]));
  }
  assert.ok(crossings.length > 20);
  const frequency = sampleRate * (crossings.length - 1) / (crossings.at(-1) - crossings[0]);
  const expected = 220 * 2 ** (8 / 12);
  assert.ok(Math.abs(1200 * Math.log2(frequency / expected)) < 20, `upper sixth: ${frequency} Hz, expected ${expected}`);
});

test('real rendering keeps a sustained unvoiced consonant between vowels audible', async () => {
  globalThis.WorkerGlobalScope ??= class WorkerGlobalScope {};
  globalThis.self ??= globalThis;
  globalThis.location ??= {href: 'https://example.test/audio-worker.js'};
  const sampleRate = 24000, input = new Float32Array(sampleRate * 2);
  let seed = 1327;
  for (let i = 0; i < input.length; i++) {
    const t = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    input[i] = t >= .6 && t < 1.1 ? .12 * (seed / 2147483648 - 1) : .15 * Math.sin(2 * Math.PI * 330 * t);
  }
  const result = await pipeline.run(input, {sampleRate, key: C, voices: ['upper-third'], denoise: false});
  const energy = audio => audio.subarray(sampleRate * .85, sampleRate).reduce((sum, x) => sum + x * x, 0);
  assert.ok(energy(result.tracks[0].data) / energy(input) > .25, 'a half-second /s/ must not be mistaken for silence');
});
