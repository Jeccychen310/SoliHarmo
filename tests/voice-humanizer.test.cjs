'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const humanizer = require('../web/voice-humanizer.js');

const sampleRate = 48000;
const rms = data => Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
const sine = (hz, seconds = 1) => Float32Array.from({length: sampleRate * seconds}, (_, i) => Math.sin(2 * Math.PI * hz * i / sampleRate) * .5);

test('keeps the track length, stays finite and leaves the input untouched', () => {
  const input = sine(440), copy = input.slice();
  for (const voice of Object.keys(humanizer.PROFILES)) {
    const output = humanizer.process(input, {sampleRate, voice});
    assert.equal(output.length, input.length);
    assert.ok(output.every(Number.isFinite));
  }
  assert.deepEqual(input, copy);
});

test('silence stays silent and the same input always gives the same output', () => {
  assert.equal(rms(humanizer.process(new Float32Array(4800), {sampleRate, voice: 'upper-third'})), 0);
  const input = sine(330, .5);
  assert.deepEqual(humanizer.process(input, {sampleRate, voice: 'lower-third'}), humanizer.process(input, {sampleRate, voice: 'lower-third'}));
});

test('each voice enters late, within its own delay range', () => {
  for (const [voice, profile] of Object.entries(humanizer.PROFILES)) {
    const input = new Float32Array(sampleRate / 2);
    input[100] = 1;
    const output = humanizer.process(input, {sampleRate, voice});
    let peak = 0;
    for (let i = 1; i < output.length; i++) if (Math.abs(output[i]) > Math.abs(output[peak])) peak = i;
    const delayMs = (peak - 100) / sampleRate * 1000;
    assert.ok(delayMs >= profile.delayMs - profile.driftMs - .5 && delayMs <= profile.delayMs + profile.driftMs + .5, `${voice}: ${delayMs} ms`);
    assert.ok(delayMs >= 8 && delayMs <= 35, 'late enough to be a second take, early enough to stay one phrase');
  }
});

test('pitch drift is audible as life but never as out of tune', () => {
  for (const [voice, profile] of Object.entries(humanizer.PROFILES)) {
    const cents = humanizer.maxDriftCents(profile);
    assert.ok(cents > 4 && cents < 15, `${voice}: ${cents} cents`);
  }
});

test('two voices do not drift together', () => {
  const input = sine(440);
  const profile = humanizer.PROFILES['upper-third'];
  const first = humanizer.process(input, {sampleRate, voice: 'a', profile});
  const second = humanizer.process(input, {sampleRate, voice: 'b', profile});
  assert.notDeepEqual(first, second);
});

test('keeps the body of the voice and softens rumble and harsh highs', () => {
  const gain = hz => rms(humanizer.process(sine(hz), {sampleRate, voice: 'upper-third'}).subarray(sampleRate / 2)) / rms(sine(hz));
  assert.ok(gain(1000) > .75, `1 kHz ${gain(1000)}`);
  assert.ok(gain(50) < gain(1000) * .5, `50 Hz ${gain(50)}`);
  assert.ok(gain(14000) < gain(1000) * .7, `14 kHz ${gain(14000)}`);
});

test('rejects unknown voices and honours cancellation', () => {
  assert.throws(() => humanizer.process(new Float32Array(8), {sampleRate, voice: 'fifth'}), /和声声部/);
  assert.throws(() => humanizer.process([0, 1], {sampleRate, voice: 'upper-third'}), /音轨无效/);
  assert.throws(() => humanizer.process(new Float32Array(8), {sampleRate, voice: 'upper-third', signal: {aborted: true}}), {name: 'AbortError'});
});

test('three feels move from tight to relaxed without going out of tune', () => {
  const feels = ['close', 'natural', 'loose'].map(feel => humanizer.profileFor('upper-third', feel));
  for (const key of ['delayMs', 'driftMs', 'room']) assert.ok(feels[0][key] < feels[1][key] && feels[1][key] < feels[2][key], key);
  assert.ok(humanizer.maxDriftCents(feels[2]) < 25);
  assert.ok(feels[2].delayMs < 45, 'still one phrase, never an echo');
  assert.throws(() => humanizer.profileFor('upper-third', 'robot'), /质感/);
  assert.deepEqual(Object.values(humanizer.FEELS).map(feel => feel.label), ['贴近', '自然', '松弛']);
});

test('the room adds a tail after the voice stops and stays quieter than the voice', () => {
  const input = new Float32Array(sampleRate);
  input.set(sine(440, .25));
  const dryProfile = {...humanizer.PROFILES['upper-third'], room: 0};
  const dry = humanizer.process(input, {sampleRate, voice: 'upper-third', profile: dryProfile});
  const wet = humanizer.process(input, {sampleRate, voice: 'upper-third'});
  const tail = data => rms(data.subarray(sampleRate * .35, sampleRate * .6));
  assert.ok(tail(wet) > tail(dry) * 5 + 1e-5, 'reverb tail is present');
  assert.ok(tail(wet) < rms(wet.subarray(0, sampleRate * .25)) * .25, 'tail stays behind the voice');
  assert.ok(Math.max(...wet.map(Math.abs)) <= .6, 'no gain build-up');
});
