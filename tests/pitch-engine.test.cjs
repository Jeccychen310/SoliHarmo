const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const pitch = require('../web/pitch-engine.js');

function sine(sampleRate, frequency = 220, seconds = 2) {
  return Float32Array.from({ length: Math.round(sampleRate * seconds) },
    (_, i) => 0.3 * Math.sin(2 * Math.PI * frequency * i / sampleRate));
}

function frequencyOf(audio, sampleRate, start = 0.4, end = 1.6) {
  const crossings = [];
  for (let i = Math.ceil(start * sampleRate); i < Math.min(audio.length, end * sampleRate); i++) {
    if (audio[i - 1] <= 0 && audio[i] > 0) {
      crossings.push(i - 1 + (-audio[i - 1]) / (audio[i] - audio[i - 1]));
    }
  }
  assert.ok(crossings.length > 5, 'rendered signal contains periodic audio');
  return sampleRate * (crossings.length - 1) / (crossings.at(-1) - crossings[0]);
}

function assertPitch(actual, expected) {
  const cents = Math.abs(1200 * Math.log2(actual / expected));
  assert.ok(cents < 15, `pitch error ${cents.toFixed(2)} cents (${actual} Hz, expected ${expected} Hz)`);
}

function harmonicPower(audio, sampleRate, frequency) {
  const first = Math.floor(sampleRate * 0.5), last = Math.floor(sampleRate * 1.5);
  let re = 0, im = 0;
  for (let i = first; i < last; i++) {
    const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i - first) / (last - first - 1));
    re += audio[i] * window * Math.cos(2 * Math.PI * frequency * i / sampleRate);
    im -= audio[i] * window * Math.sin(2 * Math.PI * frequency * i / sampleRate);
  }
  return re * re + im * im;
}

function vowel(sampleRate, f0 = 120) {
  const input = new Float32Array(sampleRate * 2);
  // Harmonic source with fixed vowel-like spectral-envelope peaks. This makes
  // envelope preservation measurable separately from fundamental pitch.
  for (let h = 1; h * f0 < sampleRate * 0.45; h++) {
    const f = h * f0;
    const amplitude = (0.01 + Math.exp(-0.5 * ((f - 700) / 100) ** 2)
      + 0.65 * Math.exp(-0.5 * ((f - 1200) / 140) ** 2)
      + 0.4 * Math.exp(-0.5 * ((f - 2500) / 230) ** 2)) / Math.sqrt(h);
    for (let i = 0; i < input.length; i++) input[i] += amplitude * Math.sin(2 * Math.PI * f * i / sampleRate + h * 0.37);
  }
  let peak = 0;
  for (const value of input) peak = Math.max(peak, Math.abs(value));
  for (let i = 0; i < input.length; i++) input[i] *= 0.5 / peak;
  return input;
}

test('real WASM shifts pitch upward a major sixth and downward a minor third at 24/48 kHz', async () => {
  const engine = await pitch.create();
  try {
    for (const sampleRate of [24000, 48000]) {
      for (const semitones of [9, -3]) {
        const input = sine(sampleRate);
        const saved = input.slice();
        const output = await engine.render(input, { sampleRate, semitones });
        const expected = 220 * 2 ** (semitones / 12);
        assert.equal(output.length, input.length);
        assertPitch(frequencyOf(output, sampleRate), expected);
        assert.deepEqual(input, saved, 'the original vocal is never overwritten');
        assert.ok(output.every(Number.isFinite));
        assert.equal(engine.lastRender.formantPreserve, true);
      }
    }
  } finally { engine.dispose(); }
});

test('latency compensation retains sample-zero, mid-phrase and final-sample transients', async () => {
  const engine = await pitch.create();
  try {
    for (const sampleRate of [24000, 48000]) {
      // A non-block-aligned length catches an incomplete final process call.
      const input = new Float32Array(sampleRate + 137);
      input[0] = 0.4;
      input[4003] = 0.7;
      input[input.length - 1] = 0.5;
      const output = await engine.render(input, { sampleRate, semitones: 0 });
      assert.equal(output.length, input.length);
      let maxError = 0;
      for (let i = 0; i < input.length; i++) maxError = Math.max(maxError, Math.abs(output[i] - input[i]));
      assert.ok(maxError < 0.00001, `identity alignment error ${maxError}`);
      assert.equal(engine.lastRender.compensatedLatency, Math.round(sampleRate * 0.12));
    }
  } finally { engine.dispose(); }
});

test('timeline changes pitch at the original audio time after latency trimming', async () => {
  const sampleRate = 24000;
  const output = await pitch.render(sine(sampleRate, 220, 3), {
    sampleRate,
    timeline: [{ at: 0, semitones: 0, f0: 220 }, { at: 1, semitones: 9, f0: 220 }, { at: 2, semitones: -3, f0: 220 }]
  });
  assertPitch(frequencyOf(output, sampleRate, 0.5, 0.9), 220);
  assertPitch(frequencyOf(output, sampleRate, 1.15, 1.8), 220 * 2 ** (9 / 12));
  assertPitch(frequencyOf(output, sampleRate, 2.15, 2.8), 220 * 2 ** (-3 / 12));
});

test('an exact-end control point is legal and cannot alter the zero-padded audio tail', async () => {
  const sampleRate = 24000, input = sine(sampleRate, 220, 1);
  const output = await pitch.render(input, {
    sampleRate, transitionMs: 0,
    timeline: [{ at: 0, semitones: 0 }, { at: 1, semitones: 9 }]
  });
  let tailError = 0;
  for (let i = input.length - 3000; i < input.length; i++) tailError = Math.max(tailError, Math.abs(output[i] - input[i]));
  assert.ok(tailError < 0.00001);
  await assert.rejects(pitch.render(input, {
    sampleRate, timeline: [{ at: 0, semitones: 0 }, { at: 1.001, semitones: 9 }]
  }), /exceeds audio duration/);
});

test('formant compensation keeps a vowel envelope near its source frequencies', async () => {
  const sampleRate = 24000, f0 = 120, factor = 2 ** (9 / 12);
  const input = vowel(sampleRate, f0);
  const engine = await pitch.create();
  try {
    const ratios = [];
    for (const formantPreserve of [false, true]) {
      const output = await engine.render(input, {
        sampleRate, timeline: [{ at: 0, semitones: 9, f0 }], formantPreserve
      });
      let originalFormant = 0, shiftedFormant = 0;
      for (let h = 1; h < 30; h++) {
        const frequency = f0 * factor * h;
        if (frequency >= 2300 && frequency <= 2800) originalFormant += harmonicPower(output, sampleRate, frequency);
        if (frequency >= 3800 && frequency <= 4600) shiftedFormant += harmonicPower(output, sampleRate, frequency);
      }
      ratios.push(originalFormant / Math.max(shiftedFormant, 1e-12));
    }
    assert.ok(ratios[0] < 0.2, 'without protection the source third formant rises with the notes');
    assert.ok(ratios[1] > 5, 'with protection energy remains around the original third formant');
    assert.ok(ratios[1] > ratios[0] * 20, 'the toggle changes actual spectral-envelope processing');
  } finally { engine.dispose(); }
});

test('silence, invalid audio and cancellation do not produce corrupt output or poison reuse', async () => {
  const engine = await pitch.create();
  try {
    const empty = await engine.render(new Float32Array(0), { sampleRate: 48000 });
    assert.equal(empty.length, 0);
    const silent = await engine.render(new Float32Array(48000), { sampleRate: 48000, semitones: 9 });
    assert.ok(silent.every(value => value === 0));
    await assert.rejects(engine.render(Float32Array.from([0, NaN])), /non-finite/);
    await assert.rejects(engine.render(new Float32Array(48000), { timeline: [{ at: 1, semitones: 9 }, { at: 0, semitones: 0 }] }), /sorted/);
    const controller = new AbortController();
    await assert.rejects(engine.render(sine(24000, 220, 10), {
      sampleRate: 24000, signal: controller.signal,
      onProgress(progress) { if (progress < 1) controller.abort(); }
    }), { name: 'AbortError' });
    const output = await engine.render(sine(24000), { sampleRate: 24000, semitones: 9 });
    assert.ok(Math.abs(frequencyOf(output, 24000) - 220 * 2 ** (9 / 12)) < 1.1);
  } finally { engine.dispose(); }
});

test('bundled scripts also load without CommonJS or a CDN in a browser-worker global', async () => {
  const context = vm.createContext({
    console, setTimeout, clearTimeout, setInterval, clearInterval, WebAssembly,
    Float32Array, Uint8Array, atob,
    WorkerGlobalScope: function WorkerGlobalScope() {},
    location: { href: 'https://example.test/vocal-worker.js' },
    fetch() { throw new Error('Bundled renderer must not fetch remote assets'); }
  });
  vm.runInContext('self = globalThis', context);
  const vendor = fs.readFileSync(path.join(__dirname, '../web/vendor/signalsmith-stretch-1.3.2.js'), 'utf8');
  const adapter = fs.readFileSync(path.join(__dirname, '../web/pitch-engine.js'), 'utf8');
  vm.runInContext(vendor, context);
  vm.runInContext(adapter, context);
  const output = await context.StudioPitchEngine.render(sine(24000), { sampleRate: 24000, semitones: 9 });
  assert.ok(Math.abs(frequencyOf(output, 24000) - 220 * 2 ** (9 / 12)) < 1.1);
});

test('90-second 48 kHz render uses bounded WASM memory and retains exact duration', async () => {
  const engine = await pitch.create();
  try {
    const input = sine(48000, 220, 90);
    const output = await engine.render(input, { sampleRate: 48000, semitones: 9 });
    assert.equal(output.length, 4320000);
    assert.ok(output.every(Number.isFinite));
    assert.ok(engine.lastRender.wasmMemoryBytes < 8 * 1024 * 1024, 'DSP processes bounded blocks, not a second 90-second WASM copy');
    assert.ok(Math.abs(frequencyOf(output, 48000, 88, 89.5) - 220 * 2 ** (9 / 12)) < 1.1);
  } finally { engine.dispose(); }
});
