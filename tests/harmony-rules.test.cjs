'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../web/harmony-rules.js');
const C = {root: 0, mode: 'major'};
const A = {root: 9, mode: 'minor'};
const mod = n => ((n % 12) + 12) % 12;
const median = values => values.slice().sort((a, b) => a - b)[values.length >> 1];
function tone(frequency, sampleRate, duration = .4, harmonics = [1]) {
  return Float32Array.from({length: Math.round(sampleRate * duration)}, (_, index) =>
    .2 * harmonics.reduce((sum, amplitude, harmonic) => sum + amplitude * Math.sin(2 * Math.PI * frequency * (harmonic + 1) * index / sampleRate), 0));
}
function melody(notes, key = C) {
  return {key, hopSeconds: .02, frames: notes.map((midi, index) => ({at: index * .02, midi,
    f0: midi === null ? 0 : 440 * 2 ** ((midi - 69) / 12), confidence: midi === null ? 0 : 1, voiced: midi !== null}))};
}

test('pitch detection returns absolute F0 and MIDI at 24 kHz and 48 kHz', () => {
  for (const sampleRate of [24000, 48000]) {
    for (const frequency of [70, 110, 220, 440, 880]) {
      const input = tone(frequency, sampleRate), before = input.slice();
      const result = rules.analyze(input, sampleRate, {key: C});
      const steady = result.frames.filter(frame => frame.at > .08 && frame.at < .32);
      assert.ok(steady.every(frame => frame.voiced), `${frequency} Hz @ ${sampleRate}`);
      const detected = median(steady.map(frame => frame.f0));
      assert.ok(Math.abs(1200 * Math.log2(detected / frequency)) < 12, `${frequency} became ${detected}`);
      assert.ok(Math.abs(median(steady.map(frame => frame.midi)) - (69 + 12 * Math.log2(frequency / 440))) < .12);
      assert.deepEqual(input, before, 'analysis cannot mutate the recording');
      assert.equal(result.key.manual, true);
      assert.equal(result.duration, .4);
      assert.equal(result.hopSeconds, .02);
      assert.ok(result.frames.every((frame, index) => Math.abs(frame.at - index * .02) < 1e-9));
    }
  }
});

test('harmonic-rich or missing-fundamental voice is not mistaken for the second harmonic', () => {
  for (const harmonics of [[.15, 1, .5, .2], [0, 1, .7, .3]]) {
    const input = tone(165, 48000, .5, harmonics);
    for (let index = 0; index < input.length; index++) input[index] += .11;
    const result = rules.analyze(input, 48000);
    const detected = median(result.notes.filter(frame => frame.at > .1 && frame.at < .4).map(frame => frame.f0));
    assert.ok(Math.abs(detected - 165) < 2, `expected 165 Hz, got ${detected}`);
  }
});

test('silence, aperiodic noise and out-of-band content do not become sung notes', () => {
  let seed = 137;
  const noise = Float32Array.from({length: 24000}, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return .1 * ((seed >>> 0) / 4294967296 - .5);
  });
  assert.equal(rules.analyze(new Float32Array(24000), 24000).notes.length, 0);
  assert.ok(rules.analyze(noise, 24000).notes.length <= 2);
  // A 7.78 kHz tone would alias to 220 Hz if decimated without a low-pass filter.
  const alias = rules.analyze(tone(7780, 48000, .8), 48000);
  assert.equal(alias.notes.filter(frame => frame.at > .1 && frame.at < .7).length, 0);
  assert.throws(() => rules.analyze(new Float32Array([NaN]), 24000), /无效采样/);
});

test('manual key always wins; insufficient melody is explicitly marked as fallback', () => {
  const insufficient = rules.estimateKey([{midi: 69, confidence: 1}]);
  assert.equal(insufficient.fallback, true);
  assert.equal(insufficient.confidence, 0);
  const manual = rules.estimateKey([], {root: 6, mode: 'minor'});
  assert.equal(manual.root, 6);
  assert.equal(manual.manual, true);
  assert.equal(manual.fallback, false);
  assert.throws(() => rules.estimateKey([], {root: 12, mode: 'major'}), /调性/);
  assert.throws(() => rules.estimateKey([], {root: 0, mode: 'dorian'}), /调性/);
  const profile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const notes = profile.flatMap((weight, pc) => Array.from({length: Math.round(weight * 10)}, () => ({midi: 60 + pc, confidence: 1})));
  const estimated = rules.estimateKey(notes);
  assert.equal(estimated.root, 0);
  assert.equal(estimated.mode, 'major');
  assert.equal(estimated.fallback, false);
  assert.equal(estimated.manual, false);
});

test('diatonic sixths use +8/+9, including scale and octave boundaries', () => {
  const major = [60, 62, 64, 65, 67, 69, 71, 72];
  const minor = [57, 59, 60, 62, 64, 65, 67, 69];
  assert.deepEqual(major.map(note => rules.interval(note, C, 'upper-sixth').semitones), [9, 9, 8, 9, 9, 8, 8, 9]);
  assert.deepEqual(minor.map(note => rules.interval(note, A, 'upper-sixth').semitones), [8, 8, 9, 9, 8, 9, 9, 8]);
  assert.equal(rules.interval(60, C, 'upper-third').semitones, 4);
  assert.equal(rules.interval(64, C, 'upper-third').semitones, 3);
  assert.equal(rules.interval(60, C, 'lower-third').semitones, -3);
  assert.equal(rules.interval(71, C, 'lower-third').semitones, -4);
  assert.equal(rules.interval(61, C, 'upper-sixth').chromatic, true);
  const planned = rules.plan(melody(major), {voice: 'upper-sixth'});
  assert.deepEqual(planned.points.map(point => point.semitones), [9, 9, 8, 9, 9, 8, 8, 9]);
});

test('chords parse strict timestamps, qualities, accidentals, slash bass and no-chord markers', () => {
  const parsed = rules.parseChords('[01:12.500] F♯m7/C♯\n0:00 Cmaj7\n0:12.25 Bbadd9\n0:30 N.C.');
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.chords.map(chord => chord.at), [0, 12.25, 30, 72.5]);
  assert.deepEqual(parsed.chords[0].pcs, [0, 4, 7, 11]);
  assert.equal(parsed.chords[3].root, 6);
  assert.equal(parsed.chords[3].bass, 1);
  assert.deepEqual(parsed.chords[2].pcs, []);
  assert.deepEqual(rules.parseChord('Dm7b5').pcs, [2, 5, 8, 0]);
  assert.deepEqual(rules.parseChord('G7sus4').pcs, [7, 0, 2, 5]);
  assert.deepEqual(rules.parseChord('C/D').pcs, [0, 4, 7], 'slash bass is not an extra upper harmony tone');
  const invalid = rules.parseChords('0:60 C\n-0:01 Am\n0:00 C\n0:00 G\n0:01 Cnonsense');
  assert.equal(invalid.errors.length, 4);
  assert.equal(invalid.chords.length, 1);
});

test('chord priority follows absolute song time and discloses changed intervals', () => {
  const chords = rules.parseChords('0:10 C\n0:20 Am\n0:30 N.C.').chords;
  const analysis = melody([60, 60, 60]);
  analysis.frames[1].at = 1;
  analysis.frames[2].at = 11;
  const before = structuredClone({analysis, chords});
  const planned = rules.plan(analysis, {voice: 'upper-sixth', chords, takeStart: 19});
  assert.deepEqual(planned.points.map(point => point.chord), ['C', 'Am', 'N.C.']);
  assert.deepEqual(planned.points.map(point => point.semitones), [7, 9, 9]);
  assert.equal(planned.chordAdjusted, true);
  assert.ok(planned.warnings.some(message => message.includes('和弦优先')));
  assert.deepEqual({analysis, chords}, before);
  const earlier = rules.plan(melody([60]), {voice: 'upper-sixth', chords, takeStart: 5});
  assert.equal(earlier.points[0].chord, null);
  assert.equal(earlier.points[0].semitones, 9);
});

test('chord voice leading stays inside chord, direction and configured range', () => {
  const chords = rules.parseChords('0:00 Fmaj7').chords;
  for (const voice of ['upper-third', 'lower-third', 'upper-sixth']) {
    const points = rules.plan(melody([60.07, 62.07, 64.07, 65.07, 67.07, 69.07]), {voice, chords, minMidi: 45, maxMidi: 85}).points;
    assert.ok(points.every(point => point.voiced));
    for (let index = 0; index < points.length; index++) {
      const point = points[index];
      assert.ok(chords[0].pcs.includes(mod(Math.round(point.targetMidi))));
      assert.ok(point.targetMidi >= 45 && point.targetMidi <= 85);
      assert.ok(voice === 'lower-third' ? point.semitones < 0 : point.semitones > 0);
      assert.ok(Math.abs(point.targetMidi - Math.round(point.targetMidi) - .07) < 1e-8, 'preserve source intonation');
    }
  }
});

test('out-of-range notes fade instead of flipping the upper voice below the singer', () => {
  const planned = rules.plan(melody([85, 88, 90, 91]), {voice: 'upper-sixth', maxMidi: 94});
  assert.equal(planned.points[0].voiced, true);
  assert.ok(planned.points.slice(1).every(point => !point.voiced && point.targetMidi === null));
  assert.ok(planned.points.every(point => point.semitones >= 8));
  assert.equal(planned.rangeLimited, true);
  assert.ok(planned.warnings.some(message => message.includes('范围')));
});

test('pitch confidence never mutes consonants, breath or quiet tails', () => {
  const notes = [60, 60, 60, 60, 60, null, null, 60, ...Array(20).fill(null), 64];
  const points = rules.plan(melody(notes), {voice: 'upper-sixth'}).points;
  assert.ok(points[4].gain > .95);
  assert.equal(points[5].gain, points[4].gain);
  assert.equal(points[6].gain, points[4].gain);
  assert.equal(points[25].gain, 1, 'aperiodic sound is not proof of silence; keep the recorded envelope');
  assert.ok(points.at(-1).gain > 0);
  assert.ok(points.every(point => Number.isFinite(point.gain) && Number.isFinite(point.semitones)));
  assert.throws(() => rules.plan(melody([60]), {chords: [{at: 0}]}), /和弦音符/);
  assert.throws(() => rules.plan(melody([60]), {minMidi: 90, maxMidi: 40}), /范围/);
  const weak = melody(Array(30).fill(60));
  weak.frames.forEach(frame => { frame.confidence = .74; frame.rms = .003; });
  assert.ok(rules.plan(weak).points.every(point => point.gain === 1));
  assert.equal(points[25].f0, points[7].f0, 'hold a reliable formant base through consonants');
});

test('vibrato at a semitone boundary cannot flip the harmony interval every cycle', () => {
  const notes = Array.from({length: 150}, (_, i) => 64.45 + .2 * Math.sin(i * .02 * 2 * Math.PI * 6));
  for (const voice of ['upper-third', 'upper-sixth']) {
    const points = rules.plan(melody(notes), {voice}).points;
    assert.equal(new Set(points.map(point => point.semitones)).size, 1);
    points.forEach((point, i) => assert.ok(Math.abs(point.targetMidi - notes[i] - point.semitones) < 1e-9,
      'source intonation is retained, not snapped to a grid'));
  }
});

test('a sustained ambiguous new note is accepted and backdated; clear fast notes remain immediate', () => {
  const notes = [...Array(10).fill(64.1), ...Array(12).fill(64.65), ...Array(8).fill(64.9)];
  const points = rules.plan(melody(notes), {voice: 'upper-third'}).points;
  assert.ok(points.slice(0, 10).every(point => point.semitones === 3));
  assert.ok(points.slice(10).every(point => point.semitones === 4), 'confirmed onset must not be delayed');
  const fast = [64.05, 65.05, 64.05, 65.05];
  assert.deepEqual(rules.plan(melody(fast), {voice: 'upper-third'}).points.map(p => p.semitones), [3, 4, 3, 4]);
});

test('isolated octave errors do not cause range dropouts; genuine sustained jumps still obey the range', () => {
  const analysis = melody([86, 86, 98, 98, 86, 86]);
  const saved = structuredClone(analysis);
  const corrected = rules.plan(analysis, {voice: 'upper-sixth', maxMidi: 95});
  assert.ok(corrected.points.every(point => point.gain === 1 && point.voiced));
  assert.equal(corrected.rangeLimited, false);
  assert.deepEqual(analysis, saved);
  const real = rules.plan(melody([86, 86, 98, 98, 98, 98, 86]), {voice: 'upper-sixth', maxMidi: 95});
  assert.equal(real.rangeLimited, true);
  assert.ok(real.points.slice(2, 6).every(point => !point.voiced));
});
