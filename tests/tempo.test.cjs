'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const tempo = require('../web/tempo.js');

const sampleRate = 44100;
function clickTrack(bpm, seconds = 30) {
  const data = new Float32Array(sampleRate * seconds), period = 60 / bpm * sampleRate;
  for (let beat = 0; beat * period < data.length; beat++) {
    const at = Math.round(beat * period), strong = beat % 4 === 0 ? 1 : .6;
    for (let i = 0; i < 2000 && at + i < data.length; i++) data[at + i] += strong * Math.sin(i * .3) * Math.exp(-i / 300);
  }
  // A steady pad under the clicks, as an accompaniment would have.
  for (let i = 0; i < data.length; i++) data[i] += .05 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
  return data;
}

test('finds the tempo of steady accompaniments', () => {
  for (const bpm of [72, 90, 120, 150]) {
    const result = tempo.estimate(clickTrack(bpm), sampleRate);
    assert.ok(result, `${bpm} BPM should be detected`);
    assert.ok(Math.abs(result.bpm - bpm) < 3, `${bpm} BPM read as ${result.bpm}`);
    assert.ok(result.confidence > .05 && result.confidence <= 1);
  }
});

test('returns nothing for silence, a plain tone, short clips or bad input', () => {
  assert.equal(tempo.estimate(new Float32Array(sampleRate * 20), sampleRate), null);
  const tone = Float32Array.from({length: sampleRate * 20}, (_, i) => Math.sin(2 * Math.PI * 330 * i / sampleRate) * .4);
  assert.equal(tempo.estimate(tone, sampleRate), null);
  assert.equal(tempo.estimate(clickTrack(120, 2), sampleRate), null);
  assert.equal(tempo.estimate([0, 1, 0], sampleRate), null);
  assert.equal(tempo.estimate(new Float32Array(100), 0), null);
});
