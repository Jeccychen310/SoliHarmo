'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lyrics = require('../web/harmony-lyrics.js');

// Execute the actual application functions, replacing only browser/audio I/O.
const source = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8');
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`Missing application section: ${start}`);
  return source.slice(from, to);
}
const selectionCode = [
  section('const words=()=>', '\nfunction heightBars'),
  section('function rebuildHarmonyLyrics(', '\nasync function generate('),
  section('async function generate(', "\n$('generate').onclick"),
  section('function compileMask(', '\nfunction drawScore('),
  ...['wholeHarmony', 'partialHarmony', 'noWords'].map(id => {
    const line = source.split('\n').find(value => value.startsWith(`$('${id}').onclick=`));
    if (!line) throw new Error(`Missing application handler: ${id}`);
    return line;
  })
].join('\n');

const plain = value => JSON.parse(JSON.stringify(value));
function audioBuffer(data, rate) {
  return {length: data.length, duration: data.length / rate, sampleRate: rate, getChannelData(channel) { assert.equal(channel, 0); return data; }};
}
function fixture() {
  const rate = 1000;
  const voice = Float32Array.from({length: rate * 10}, (_, i) => Math.sin(i / 29) * .2);
  const original = Float32Array.from({length: rate * 10}, (_, i) => Math.cos(i / 47) * .3);
  const stem = Float32Array.from({length: rate * 10}, (_, i) => .2 + (i % 61) / 1000);
  const elements = new Map(), calls = [], messages = new Map();
  const context = {
    sampleRate: rate, ref: audioBuffer(voice, rate), rawVoice: audioBuffer(original, rate),
    bed: audioBuffer(new Float32Array(rate * 180).fill(.8), rate), takeStart: 100,
    lyricRef: lyrics.parse('[01:40]First complete sentence\n[01:42]\n[01:44]第二句，原词。\n[01:46]\n[01:48]Last complete sentence\n[01:50]'),
    phrases: [], ranges: [], selectAllClip: false, hearingWindows: [],
    arranged: [{id: 'upper-third', data: stem}], activeStems: [],
    session: 1, busy: false, generating: false, usedModel: false, engineJob: null, processedVoice: null,
    renderCount: 0, phraseRenderCount: 0, exportInvalidations: 0,
    Float32Array, AbortController, window: {StudioHarmonyLyrics: lyrics,
      StudioAudioEngine: {run: async input => ({voice: input.slice()})}},
    halt() {}, engineOptions: () => ({}), engineProgress() {},
    $: id => { if (!elements.has(id)) elements.set(id, {value: 'local'}); return elements.get(id); },
    buffer: data => audioBuffer(Float32Array.from(data), rate),
    setTimeout: callback => { callback(); return 0; },
    set: (id, message, error) => messages.set(id, {message, error}),
    resetMixExport: () => context.exportInvalidations++,
    render: () => context.renderCount++,
    renderPhrases: () => context.phraseRenderCount++,
    localTracks: async input => { calls.push({mode: 'local', input}); return {voice: input.slice(), tracks: [{id: 'local', data: Float32Array.from(input, value => value * .7)}], expected: 1}; },
    modelShift: async input => { calls.push({mode: 'model', input}); return {tracks: [{id: 'model', data: Float32Array.from(input, value => value * .5)}], expected: 1}; }
  };
  vm.createContext(context);
  vm.runInContext(selectionCode, context, {filename: 'app.js:selection'});
  return {context, voice, original, stem, calls, messages, elements};
}
function masked(context) { return context.activeStems[0].masked.getChannelData(0); }
function assertSilentOutside(data, start, end) {
  assert.ok(data.subarray(0, start).every(value => value === 0));
  assert.ok(data.subarray(end).every(value => value === 0));
}

test('actual LRC rebuild maps a nonzero recording start to full sentences with relative audio bounds', () => {
  const {context} = fixture();
  context.rebuildHarmonyLyrics(false, false);
  assert.deepEqual(plain(context.phrases.map(p => ({at:p.at,a:p.a,b:p.b,text:p.text,words:p.words.map(w=>w.t)}))), [
    {at:100,a:0,b:2,text:'First complete sentence',words:['First','complete','sentence']},
    {at:104,a:4,b:6,text:'第二句，原词。',words:['第','二','句','原','词']},
    {at:108,a:8,b:10,text:'Last complete sentence',words:['Last','complete','sentence']}
  ]);
  assert.deepEqual(plain(context.hearingWindows), []);
  assert.ok(masked(context).every(value => value === 0));
});

test('one selected sentence masks only its recording-relative interval using the original harmony data', () => {
  const {context, stem} = fixture();
  context.rebuildHarmonyLyrics(false, false);
  context.phrases[1].words.forEach(w => w.on = true);
  context.compileMask();
  assert.deepEqual(plain(context.hearingWindows), [[4, 6]]);
  const output = masked(context);
  assert.equal(output.length, context.ref.length);
  assertSilentOutside(output, 4000, 6000);
  assert.equal(output[5000], stem[5000]);
  assert.ok(output[4010] > 0 && output[4010] < stem[4010]);
  assert.ok(output[5990] > 0 && output[5990] < stem[5990]);
  assert.notEqual(output, stem);
});

test('live marks may preselect overlapping LRC lines but cannot secretly add deselected intervals', () => {
  const {context} = fixture();
  context.ranges = [[.5, 1], [8.25, 8.5]];
  context.selectAllClip = true;
  context.rebuildHarmonyLyrics(false, true);
  assert.deepEqual(plain(context.phrases.map(p => p.words.some(w => w.on))), [true, false, true]);
  assert.equal(context.selectAllClip, false);
  context.phrases.forEach(p => p.words.forEach(w => w.on = false));
  context.phrases[1].words.forEach(w => w.on = true);
  context.compileMask();
  assert.deepEqual(plain(context.hearingWindows), [[4, 6]]);
  assertSilentOutside(masked(context), 4000, 6000);
  assert.deepEqual(context.ranges, [[.5, 1], [8.25, 8.5]]);
});

test('whole-recording action covers the entire recorded buffer even without LRC', () => {
  const {context, elements, stem} = fixture();
  context.lyricRef = lyrics.parse('Plain text without timestamps');
  context.rebuildHarmonyLyrics(false, false);
  assert.equal(context.phrases.length, 0);
  elements.get('wholeHarmony').onclick();
  assert.equal(context.selectAllClip, true);
  assert.deepEqual(plain(context.hearingWindows), [[0, 10]]);
  const output = masked(context);
  assert.equal(output.length, context.ref.length);
  assert.equal(output[1000], stem[1000]);
  assert.equal(output[5000], stem[5000]);
  assert.equal(output[9000], stem[9000]);
  assert.ok(output[1] > 0 && output.at(-1) > 0);
  assert.ok(context.ref.duration < context.bed.duration);
});

test('clear action in partial mode makes every harmony sample silent despite remaining live marks', () => {
  const {context, elements} = fixture();
  context.rebuildHarmonyLyrics(false, false);
  context.phrases.forEach(p => { p.words[0].on = true; });
  context.ranges = [[0, context.ref.duration]];
  elements.get('partialHarmony').onclick();
  assert.ok(masked(context).some(value => value !== 0));
  elements.get('noWords').onclick();
  assert.deepEqual(plain(context.hearingWindows), []);
  assert.ok(context.phrases.every(p => p.words.every(w => w.on === false)));
  assert.ok(masked(context).every(value => value === 0));
});

test('rebuilding, changing selection and masking never modify recorded voice or source harmony buffers', () => {
  const {context, voice, original, stem, elements} = fixture();
  const before = [Float32Array.from(voice), Float32Array.from(original), Float32Array.from(stem)];
  const ref = context.ref, rawVoice = context.rawVoice;
  context.rebuildHarmonyLyrics(false, false);
  context.phrases[1].words.forEach(w => w.on = true);
  context.compileMask();
  context.rebuildHarmonyLyrics(true, false);
  assert.equal(context.phrases[1].words[0].on, true);
  elements.get('wholeHarmony').onclick();
  elements.get('partialHarmony').onclick();
  elements.get('noWords').onclick();
  assert.equal(context.ref, ref);
  assert.equal(context.rawVoice, rawVoice);
  assert.deepEqual(voice, before[0]);
  assert.deepEqual(original, before[1]);
  assert.deepEqual(stem, before[2]);
});

test('actual generate sends recorded voice, not accompaniment, to both harmony engines', async () => {
  for (const mode of ['local', 'model']) {
    const {context, elements, calls, voice} = fixture();
    const before = Float32Array.from(voice);
    context.rebuildHarmonyLyrics(false, false);
    context.phrases[1].words.forEach(w => w.on = true);
    context.$('mode').value = mode;
    assert.equal(await context.generate(), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].mode, mode);
    assert.deepEqual(calls[0].input, context.ref.getChannelData(0));
    assert.notEqual(calls[0].input, context.bed.getChannelData(0));
    assert.equal(calls[0].input.length, context.ref.length);
    assert.deepEqual(plain(context.hearingWindows), [[4, 6]]);
    assertSilentOutside(masked(context), 4000, 6000);
    assert.deepEqual(voice, before);
    assert.deepEqual(context.processedVoice.getChannelData(0), before);
    assert.equal(context.generating, false);
    assert.equal(context.usedModel, mode === 'model');
    elements.get('noWords').onclick();
    assert.equal(await context.generate(), undefined);
    assert.equal(calls.length, 1);
  }
});

test('cancelled and failed generation keep the original and selected lyrics and unlock controls', async () => {
  for (const cancel of [true, false]) {
    const {context, original, voice, messages} = fixture();
    context.rebuildHarmonyLyrics(false, false);
    context.phrases[1].words.forEach(w => w.on = true);
    const previous = context.arranged;
    context.localTracks = async () => {
      if (cancel) { context.engineJob.abort(); context.engineJob.signal.throwIfAborted(); }
      throw new Error('WASM unavailable');
    };
    assert.equal(await context.generate(), false);
    assert.equal(context.generating, false);
    assert.equal(context.engineJob, null);
    assert.equal(context.processedVoice, null);
    assert.equal(context.arranged, previous);
    assert.equal(context.phrases[1].words[0].on, true);
    assert.deepEqual(context.ref.getChannelData(0), voice);
    assert.deepEqual(context.rawVoice.getChannelData(0), original);
    assert.equal(messages.get('genInfo').error, !cancel);
  }
});

test('late generation result cannot overwrite a replaced recording session', async () => {
  const {context} = fixture();
  context.selectAllClip = true;
  const previous = context.arranged;
  context.localTracks = async input => { context.session++; return {voice: input.slice(), tracks: [], expected: 0}; };
  assert.equal(await context.generate(), false);
  assert.equal(context.arranged, previous);
  assert.equal(context.processedVoice, null);
  assert.equal(context.generating, false);
});


test('one character creates a short envelope, and manual timing affects only that character', () => {
  const {context, stem} = fixture();
  context.rebuildHarmonyLyrics(false, false);
  const w = context.phrases[1].words[2]; w.on = true;
  context.compileMask();
  assert.ok(Math.abs(context.hearingWindows[0][0]-4.8)<1e-8);
  assert.ok(Math.abs(context.hearingWindows[0][1]-5.2)<1e-8);
  assertSilentOutside(masked(context),4800,5200);
  assert.ok(masked(context)[5000]>0);
  assert.equal(lyrics.retime(w,4.9,5.1,4,6),true);
  context.compileMask();
  assert.deepEqual(plain(context.hearingWindows),[[4.9,5.1]]);
  assertSilentOutside(masked(context),4900,5100);
  context.rebuildHarmonyLyrics(true,false);
  assert.equal(context.phrases[1].words[2].a,4.9);
  assert.equal(context.phrases[1].words[2].on,true);
  assert.equal(context.phrases[1].words.filter(w=>w.on).length,1);
  assert.equal(stem[5000],masked(context)[5000]);
});

test('a selected English word and adjacent Chinese characters merge only their own windows', () => {
 const {context}=fixture();context.rebuildHarmonyLyrics(false,false);
 context.phrases[0].words[1].on=true;
 lyrics.selectTokens(context.phrases,4,5,true);
 context.compileMask();
 assert.equal(context.hearingWindows.length,2);
 assert.ok(context.hearingWindows[0][0]>.6 && context.hearingWindows[0][1]<1.4);
 assert.ok(context.hearingWindows[1][0]>4.3 && context.hearingWindows[1][1]<5.3);
 assert.equal(masked(context)[2000],0);assert.equal(masked(context)[4500]>0,true);
});
