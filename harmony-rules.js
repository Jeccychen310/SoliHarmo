/* Melody analysis and editable harmony rules. No audio generation or chord guessing. */
(function (scope) {
  'use strict';
  const mod = (value, size = 12) => ((value % size) + size) % size;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const noteNames = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const scales = {major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10]};
  const profiles = {
    major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
  };
  const voices = {'upper-third': 2, 'lower-third': -2, 'upper-sixth': 5};
  function median(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b), middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }
  function keyValue(key) {
    if (!key || !Number.isInteger(key.root) || key.root < 0 || key.root > 11 || !scales[key.mode]) {
      throw new Error('请选择有效的调性。');
    }
    return {root: key.root, mode: key.mode, label: `${noteNames[key.root]} ${key.mode === 'major' ? '大调' : '小调'}`};
  }

  function estimateKey(notes, manualKey) {
    if (manualKey) return {...keyValue(manualKey), confidence: 1, fallback: false, manual: true};
    const bins = Array(12).fill(0);
    for (const note of notes || []) {
      if (!Number.isFinite(note.midi)) continue;
      bins[mod(Math.round(note.midi))] += clamp(note.confidence ?? 1, 0, 1);
    }
    const total = bins.reduce((sum, value) => sum + value, 0);
    const diverse = bins.filter(value => value >= Math.max(2, total * .025)).length;
    if (total < 12 || diverse < 3) return {...keyValue({root: 0, mode: 'major'}), confidence: 0, fallback: true, manual: false};
    const mean = total / 12, centered = bins.map(value => value - mean);
    const energy = Math.sqrt(centered.reduce((sum, value) => sum + value * value, 0));
    const candidates = [];
    for (const mode of Object.keys(profiles)) {
      const profile = profiles[mode], average = profile.reduce((sum, value) => sum + value, 0) / 12;
      const norm = Math.sqrt(profile.reduce((sum, value) => sum + (value - average) ** 2, 0));
      for (let root = 0; root < 12; root++) {
        let score = 0;
        for (let pc = 0; pc < 12; pc++) score += centered[pc] * (profile[mod(pc - root)] - average);
        candidates.push({root, mode, score: score / Math.max(1e-12, energy * norm)});
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const winner = candidates[0], margin = winner.score - candidates[1].score;
    return {...keyValue(winner), confidence: clamp(margin * 3.5, 0, 1), fallback: false, manual: false};
  }

  // YIN-style cumulative mean normalized difference with parabolic period refinement.
  // Analysis timestamps stay on the original recording clock; no DSP delay is introduced.
  function analyze(input, sampleRate, options = {}) {
    if (!(input instanceof Float32Array) || !Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new Error('无法分析这个音频格式。');
    const minHz = Number(options.minHz ?? 65), maxHz = Number(options.maxHz ?? 1000);
    if (!(minHz >= 40 && maxHz > minHz && maxHz <= 2000)) throw new Error('人声音高范围无效。');
    for (const value of input) if (!Number.isFinite(value)) throw new Error('录音包含无效采样。');
    const stride = Math.max(1, Math.floor(sampleRate / 8000)), rate = sampleRate / stride;
    const data = stride === 1 ? input : new Float32Array(Math.ceil(input.length / stride));
    if (stride > 1) {
      // Zero-phase windowed-sinc low-pass before decimation. Centered convolution
      // removes ultrasonic harmonics without shifting recording/chord timestamps.
      const radius = stride * 8, cutoff = .42 / stride, kernel = new Float64Array(radius * 2 + 1);
      let weight = 0;
      for (let offset = -radius; offset <= radius; offset++) {
        const sinc = offset === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * offset) / (Math.PI * offset);
        kernel[offset + radius] = sinc * (.5 + .5 * Math.cos(Math.PI * offset / radius));
        weight += kernel[offset + radius];
      }
      for (let index = 0; index < kernel.length; index++) kernel[index] /= weight;
      for (let index = 0; index < data.length; index++) {
        const center = index * stride;
        let sum = 0;
        for (let offset = Math.max(-radius, -center); offset <= Math.min(radius, input.length - center - 1); offset++) sum += input[center + offset] * kernel[offset + radius];
        data[index] = sum;
      }
    }
    const size = Math.ceil(rate * .064), half = Math.floor(size / 2), hop = Math.max(1, Math.round(rate * .02));
    const lo = Math.max(2, Math.floor(rate / maxHz)), hi = Math.min(half - 2, Math.ceil(rate / minHz));
    const frame = new Float64Array(size), normalized = new Float64Array(hi + 2);
    const frames = [], duration = input.length / sampleRate;
    for (let center = 0; center < data.length; center += hop) {
      let mean = 0, energy = 0;
      for (let index = 0; index < size; index++) {
        const at = center - half + index;
        frame[index] = at >= 0 && at < data.length ? data[at] : 0;
        mean += frame[index];
      }
      mean /= size;
      for (let index = 0; index < size; index++) { frame[index] -= mean; energy += frame[index] ** 2; }
      const rms = Math.sqrt(energy / size), point = {at: center / rate, f0: 0, midi: null, pc: null, confidence: 0, rms, voiced: false};
      if (rms >= .0018) {
        let cumulative = 0;
        normalized[0] = 1;
        for (let lag = 1; lag <= hi + 1; lag++) {
          let sum = 0;
          for (let index = 0; index < half; index++) sum += (frame[index] - frame[index + lag]) ** 2;
          cumulative += sum;
          normalized[lag] = cumulative > 1e-14 ? sum * lag / cumulative : 1;
        }
        let lag = 0, best = lo;
        for (let candidate = lo; candidate <= hi; candidate++) {
          if (normalized[candidate] < normalized[best]) best = candidate;
          if (normalized[candidate] < .16) {
            while (candidate < hi && normalized[candidate + 1] < normalized[candidate]) candidate++;
            lag = candidate; break;
          }
        }
        if (!lag && normalized[best] < .27) lag = best;
        if (lag) {
          const left = normalized[lag - 1], middle = normalized[lag], right = normalized[lag + 1];
          const curve = left - 2 * middle + right;
          const period = lag + (Math.abs(curve) > 1e-12 ? clamp(.5 * (left - right) / curve, -.5, .5) : 0);
          const f0 = rate / period, confidence = clamp(1 - middle, 0, 1);
          if (f0 >= minHz && f0 <= maxHz && confidence >= .73) {
            point.f0 = f0; point.midi = 69 + 12 * Math.log2(f0 / 440);
            point.pc = mod(Math.round(point.midi)); point.confidence = confidence; point.voiced = true;
          }
        }
      }
      frames.push(point);
    }
    const notes = frames.filter(point => point.voiced);
    return {frames, notes, key: estimateKey(notes, options.key), duration, hopSeconds: hop / rate, medianF0: median(notes.map(point => point.f0))};
  }

  function interval(midi, key, voice) {
    if (!Number.isFinite(midi) || !Object.hasOwn(voices, voice)) throw new Error('和声声部或音高无效。');
    key = keyValue(key);
    const scale = scales[key.mode], note = Math.round(midi), relative = note - key.root;
    let nearest = null;
    for (let octave = Math.floor(relative / 12) - 1; octave <= Math.floor(relative / 12) + 1; octave++) {
      for (let degree = 0; degree < 7; degree++) {
        const value = key.root + 12 * octave + scale[degree], distance = Math.abs(value - note);
        if (!nearest || distance < nearest.distance || (distance === nearest.distance && value < nearest.value)) nearest = {value, distance, degree, octave};
      }
    }
    const degree = nearest.degree + voices[voice];
    const target = key.root + 12 * (nearest.octave + Math.floor(degree / 7)) + scale[mod(degree, 7)];
    return {semitones: target - nearest.value, chromatic: nearest.distance > 0};
  }

  const roots = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};
  const qualities = {
    '': [0, 4, 7], maj: [0, 4, 7], M: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7],
    '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], M7: [0, 4, 7, 11], m7: [0, 3, 7, 10], min7: [0, 3, 7, 10],
    '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], '9': [0, 4, 7, 10, 2], maj9: [0, 4, 7, 11, 2], m9: [0, 3, 7, 10, 2],
    add9: [0, 4, 7, 2], madd9: [0, 3, 7, 2], sus: [0, 5, 7], sus4: [0, 5, 7], sus2: [0, 2, 7],
    '7sus4': [0, 5, 7, 10], dim: [0, 3, 6], '°': [0, 3, 6], dim7: [0, 3, 6, 9], '°7': [0, 3, 6, 9],
    m7b5: [0, 3, 6, 10], 'ø7': [0, 3, 6, 10], aug: [0, 4, 8], '+': [0, 4, 8], '5': [0, 7],
  };
  function pitchClass(letter, accidental = '') { return mod(roots[letter.toUpperCase()] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0)); }
  function parseChord(name) {
    const clean = String(name).trim().replace(/♯/g, '#').replace(/♭/g, 'b');
    if (/^(?:N\.?C\.?|N|-)$/i.test(clean)) return {name: 'N.C.', root: null, pcs: [], bass: null};
    const match = clean.match(/^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/);
    if (!match || !Object.hasOwn(qualities, match[3])) throw new Error(`暂不支持和弦「${name}」。可使用 C、Am、Fmaj7、G7 等。`);
    const root = pitchClass(match[1], match[2]);
    return {name: clean, root, pcs: qualities[match[3]].map(value => mod(root + value)), bass: match[4] ? pitchClass(match[4], match[5]) : null};
  }
  function parseChords(text) {
    const chords = [], errors = [], times = new Set();
    String(text ?? '').split(/\r\n?|\n/).forEach((raw, line) => {
      const source = raw.trim();
      if (!source || source.startsWith('//')) return;
      const match = source.match(/^(?:\[(\d{1,3}):([0-5]\d(?:\.\d{1,3})?)\]|(\d{1,3}):([0-5]\d(?:\.\d{1,3})?))\s*(\S+)\s*$/);
      if (!match) { errors.push(`第 ${line + 1} 行请写成 0:00 C，每行一个和弦。`); return; }
      const at = Number(match[1] ?? match[3]) * 60 + Number(match[2] ?? match[4]);
      if (times.has(at)) { errors.push(`第 ${line + 1} 行的时间与前面重复。`); return; }
      try { chords.push({at, ...parseChord(match[5])}); times.add(at); }
      catch (error) { errors.push(`第 ${line + 1} 行：${error.message}`); }
    });
    chords.sort((a, b) => a.at - b.at);
    return {chords, errors};
  }

  // Stabilise the *rule* note, not the recorded waveform: source vibrato and
  // intonation still pass through the pitch renderer unchanged. Offline lookahead
  // removes isolated octave errors and backdates confirmed boundary crossings.
  function melodyControls(frames) {
    const midi = frames.map(frame => frame.voiced && Number.isFinite(frame.midi) ? frame.midi : null);
    for (let i = 1; i < midi.length - 1; i++) {
      if (midi[i - 1] === null || midi[i] === null || Math.abs(Math.abs(midi[i] - midi[i - 1]) - 12) > .6) continue;
      for (let end = i + 1; end <= Math.min(i + 2, midi.length - 1); end++) {
        if (midi[end] === null || frames[end].at - frames[i].at > .045 || Math.abs(midi[end] - midi[i - 1]) > .5) continue;
        if (!midi.slice(i, end).every(value => value !== null && Math.abs(Math.abs(value - midi[i - 1]) - 12) < .6)) break;
        for (let j = i; j < end; j++) midi[j] += 12 * Math.round((midi[i - 1] - midi[j]) / 12);
        break;
      }
    }
    const controls = [], pending = [];
    let stable = null, lastVoicedAt = -Infinity;
    for (let i = 0; i < frames.length; i++) {
      const pitch = midi[i], at = frames[i].at;
      if (pitch === null) { pending.length = 0; controls.push({midi: null, note: stable}); continue; }
      const candidate = Math.round(pitch);
      if (stable === null || at - lastVoicedAt > .25) stable = candidate;
      lastVoicedAt = at;
      if (candidate === stable) pending.length = 0;
      else if (Math.abs(pitch - stable) >= .8 || Math.abs(pitch - candidate) <= .18) {
        // Clear attacks/fast runs need no waiting. Only an ambiguous half-step
        // boundary needs 100 ms of evidence rather than following every vibrato.
        stable = candidate; pending.length = 0;
      } else {
        if (pending.length && pending[0].note !== candidate) pending.length = 0;
        pending.push({index: i, at, note: candidate});
        if (at - pending[0].at >= .1 - 1e-9) {
          stable = candidate;
          for (const point of pending) if (controls[point.index]) controls[point.index].note = stable;
          pending.length = 0;
        }
      }
      controls.push({midi: pitch, note: stable});
    }
    return controls;
  }

  function plan(analysis, options = {}) {
    const voice = options.voice ?? 'upper-third';
    if (!Object.hasOwn(voices, voice)) throw new Error('请选择有效的和声声部。');
    const key = keyValue(options.key || analysis.key), takeStart = Number(options.takeStart ?? 0);
    const minMidi = Number(options.minMidi ?? 40), maxMidi = Number(options.maxMidi ?? 96);
    if (!(Number.isFinite(minMidi) && Number.isFinite(maxMidi) && minMidi < maxMidi && Number.isFinite(takeStart))) throw new Error('和声范围无效。');
    if (!Array.isArray(options.chords ?? [])) throw new Error('和弦列表无效。');
    const chords = (options.chords || []).map(chord => {
      if (!chord || !Array.isArray(chord.pcs)) throw new Error('和弦音符无效。');
      return {...chord, pcs: [...chord.pcs]};
    }).sort((a, b) => a.at - b.at);
    if (chords.some(chord => !Number.isFinite(chord.at) || chord.at < 0 || chord.pcs.some(pc => !Number.isInteger(pc) || pc < 0 || pc > 11))) throw new Error('和弦时间或音符无效。');
    const frames = analysis.frames || [], controls = melodyControls(frames), points = [], warnings = new Set();
    const direction = voice === 'lower-third' ? -1 : 1;
    let chordIndex = -1, lastTarget = null, lastSemitones = direction * (voice === 'upper-sixth' ? 9 : 3), lastF0 = 0;
    let gain = 1, chordAdjusted = false, rangeLimited = false;
    for (let index = 0; index < frames.length; index++) {
      const frame = frames[index], control = controls[index];
      const absoluteTime = takeStart + frame.at;
      while (chordIndex + 1 < chords.length && chords[chordIndex + 1].at <= absoluteTime + 1e-9) chordIndex++;
      const chord = chords[chordIndex] || null, chordName = chord?.name || null;
      let target = null, valid = control.midi !== null, semitones = lastSemitones;
      if (valid) {
        const rule = interval(control.note, key, voice);
        semitones = rule.semitones; target = control.midi + semitones;
        if (rule.chromatic) warnings.add('调外经过音保留原旋律的音高偏移。');
        if (chord?.pcs.length) {
          const rounded = control.note, cents = control.midi - rounded, ideal = rounded + semitones;
          const candidates = [];
          for (let note = Math.ceil(minMidi - cents); note <= Math.floor(maxMidi - cents); note++) {
            const shift = note - rounded;
            if (shift * direction < 1 || Math.abs(shift) > 12 || !chord.pcs.includes(mod(note))) continue;
            const score = Math.abs(note - ideal) + (lastTarget === null ? 0 : .14 * Math.min(12, Math.abs(note + cents - lastTarget)));
            candidates.push({target: note + cents, shift, score});
          }
          candidates.sort((a, b) => a.score - b.score || Math.abs(a.shift) - Math.abs(b.shift));
          if (candidates.length) {
            target = candidates[0].target; semitones = candidates[0].shift;
            if (semitones !== rule.semitones) chordAdjusted = true;
          } else valid = false;
        }
        if (target < minMidi || target > maxMidi || (target - control.midi) * direction < 1) valid = false;
        if (valid) {
          target = control.midi + semitones;
          lastSemitones = semitones; lastTarget = target;
          lastF0 = 440 * 2 ** ((control.midi - 69) / 12);
          gain = 1;
        } else { rangeLimited = true; gain *= .35; }
      }
      // Missing F0 means "not periodic", not "silent": /s/, /f/, breath and
      // soft tails remain audible. Denoising handles background noise separately.
      // Hold the last reliable formant base through consonants instead of toggling
      // the spectral-envelope estimator between explicit F0 and automatic mode.
      points.push({at: frame.at, semitones, targetMidi: valid ? target : null, f0: lastF0, voiced: !!valid, gain: clamp(gain, 0, 1), chord: chordName});
    }
    if (chordAdjusted) warnings.add('和弦优先时会调整音程，不保证每个音都是固定三度或六度。');
    if (rangeLimited) warnings.add('部分和声音高超出范围，已淡出这些音。');
    return {voice, points, keyLabel: key.label, warnings: [...warnings], chordAdjusted, rangeLimited};
  }

  const api = {analyze, estimateKey, interval, parseChords, parseChord, plan};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (typeof define === 'function' && define.amd) define([], () => api);
  else scope.StudioHarmonyRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
