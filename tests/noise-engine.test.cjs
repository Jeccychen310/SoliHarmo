'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
// The official single-file module is built for web/worker. Its only required
// environment marker is supplied here; all processing below uses real WASM.
globalThis.WorkerGlobalScope ??= class WorkerGlobalScope {};
const noise = require('../web/noise-engine.js');

function voice(sampleRate, seconds = 1.7) {
  const output = new Float32Array(Math.round(sampleRate * seconds));
  let phase = 0;
  for (let i = 0; i < output.length; i++) {
    const t = i / sampleRate, frequency = 140 + 140 * t / seconds;
    phase += 2 * Math.PI * frequency / sampleRate;
    const envelope = (.5 + .5 * Math.sin(t * 2 * Math.PI * 3)) * .16;
    output[i] = envelope * (Math.sin(phase) + .4 * Math.sin(2 * phase) + .2 * Math.sin(3 * phase));
  }
  return output;
}

function rms(input, start = 0, end = input.length) {
  let power = 0;
  for (let i = start; i < end; i++) power += input[i] * input[i];
  return Math.sqrt(power / (end - start));
}

function alignment(input, output, rate) {
  let best = {score: -Infinity, lag: 0};
  for (let lag = -Math.round(rate * .025); lag <= Math.round(rate * .025); lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = Math.round(rate * .2); i < input.length - rate * .1; i += 12) {
      xy += input[i] * output[i + lag]; xx += input[i] ** 2; yy += output[i + lag] ** 2;
    }
    const score = xy / Math.sqrt(xx * yy);
    if (score > best.score) best = {score, lag};
  }
  return best;
}

test('off returns an exact independent copy, and invalid or cancelled input fails clearly', async () => {
  const input = Float32Array.from([0, .1, -.1, .000001]);
  const output = await noise.process(input, {amount: 0, sampleRate: 48000});
  assert.deepEqual(output, input);
  assert.notEqual(output, input);
  await assert.rejects(noise.process(new Float32Array([NaN])), /无效采样/);
  await assert.rejects(noise.process(input, {sampleRate: 44100}), /24 kHz 或 48 kHz/);
  await assert.rejects(noise.process(input, {amount: 1.1}), /0 到 1/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(noise.process(input, {signal: controller.signal}), {name: 'AbortError'});
});

test('real RNNoise preserves exact output length, silence and the unchanged original at both supported rates', async () => {
  for (const sampleRate of [24000, 48000]) {
    const input = new Float32Array(12231), original = input.slice(), progress = [];
    const output = await noise.process(input, {sampleRate, onProgress: value => progress.push(value)});
    assert.equal(output.length, input.length);
    assert.ok(output.every(value => value === 0));
    assert.deepEqual(input, original);
    assert.notEqual(input, output);
    assert.equal(progress.at(-1), 1);
    assert.ok(progress.every((value, i) => value >= 0 && value <= 1 && (!i || value >= progress[i - 1])));
  }
});

test('the pinned model two-frame delay is compensated and flushed, including through 24/48 kHz conversion', async () => {
  assert.equal(noise.latencySamples48k, 960);
  for (const sampleRate of [24000, 48000]) {
    const input = voice(sampleRate), original = input.slice();
    const output = await noise.process(input, {sampleRate, amount: 1});
    const best = alignment(input, output, sampleRate);
    assert.ok(Math.abs(best.lag) < sampleRate * .0002, `Uncompensated ${sampleRate} Hz delay: ${best.lag} samples`);
    assert.ok(best.score > .98, `Unexpected synthetic voiced-signal damage: ${best.score}`);
    assert.ok(rms(output, output.length - sampleRate * .01) > rms(input, input.length - sampleRate * .01) * .5, 'Final buffered frame must not be lost');
    assert.equal(output.length, input.length);
    assert.deepEqual(input, original);
  }
});

test('default gentle blend reduces stationary noise without a VAD gate or replacing the dry voice', async () => {
  const sampleRate = 48000;
  let state = 234567;
  const input = Float32Array.from({length: sampleRate * 2}, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2147483648 - 1) * .03;
  });
  const output = await noise.process(input, {sampleRate});
  const ratio = rms(output, sampleRate) / rms(input, sampleRate);
  assert.ok(ratio < .85 && ratio > .55, `Unexpected gentle suppression ratio: ${ratio}`);
  assert.ok(output.subarray(sampleRate).some(value => Math.abs(value) > .001), 'Noise/quiet sections must not be hard-muted');
  const source = voice(sampleRate, .731), original = source.slice();
  const wet = await noise.process(source, {sampleRate, amount: 1});
  const gentle = await noise.process(source, {sampleRate});
  for (let i = 0; i < source.length; i += 37) assert.ok(Math.abs(gentle[i] - (source[i] * .8 + wet[i] * .2)) < 2e-8);
  assert.deepEqual(source, original);
});

test('a high sustained vowel rejected by speech denoising retains at least 78% of its RMS', async () => {
  const sampleRate = 48000, input = new Float32Array(sampleRate * 2), f0 = 440;
  for (let h = 1; h * f0 < 8000; h++) {
    const f = h * f0;
    const amplitude = .03 * (Math.exp(-.5 * ((f - 700) / 100) ** 2)
      + .65 * Math.exp(-.5 * ((f - 1250) / 140) ** 2) + .4 * Math.exp(-.5 * ((f - 2600) / 230) ** 2)) / Math.sqrt(h);
    for (let i = 0; i < input.length; i++) input[i] += amplitude * Math.sin(2 * Math.PI * f * i / sampleRate + h * .37);
  }
  const output = await noise.process(input, {sampleRate});
  assert.ok(rms(output, sampleRate / 2) / rms(input, sampleRate / 2) >= .78, 'gentle mode must preserve sung high notes');
});

test('mid-process cancellation releases state and a later process remains usable', async () => {
  const controller = new AbortController(), input = voice(48000, .6);
  await assert.rejects(noise.process(input, {sampleRate: 48000, signal: controller.signal, onProgress() { controller.abort(); }}), {name: 'AbortError'});
  const output = await noise.process(input, {sampleRate: 48000});
  assert.equal(output.length, input.length);
  assert.ok(output.every(Number.isFinite));
  assert.ok(rms(output) > .01);
});
