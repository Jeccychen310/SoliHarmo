/* Makes a pitch-shifted harmony sit like a second take instead of a locked copy.
   One slowly moving delay line gives both the late entry and a few cents of
   pitch drift; two gentle filters keep the harmony behind the lead vocal. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudioVoiceHumanizer = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  'use strict';

  // Taste lives here. Each harmony voice gets its own character so two voices
  // never drift together.
  //   delayMs  how late the voice enters (a real double sits 10 to 30 ms behind)
  //   driftMs  how far the delay wanders; larger means more pitch movement
  //   rate     wander speed in Hz; keep it well under vibrato speed (5 Hz)
  //   lowCut   Hz, removes the muddy low end that shifting adds
  //   highCut  Hz, softens shifted consonants so the lead stays the clear one
  //   level    final gain
  const PROFILES = Object.freeze({
    'lower-third': Object.freeze({delayMs: 16, driftMs: 2.2, rate: .27, lowCut: 110, highCut: 7500, level: .92}),
    'upper-third': Object.freeze({delayMs: 22, driftMs: 2.6, rate: .33, lowCut: 160, highCut: 8500, level: .88}),
    'upper-sixth': Object.freeze({delayMs: 27, driftMs: 3.0, rate: .23, lowCut: 190, highCut: 8000, level: .84}),
  });
  // The second partial of the wander is slower than twice the first, so the
  // curve never repeats within a take.
  const PARTIAL_RATIO = 1.73, PARTIAL_MIX = [.6, .4];

  function phases(voice) {
    let hash = 2166136261;
    for (const char of String(voice)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    return [(hash & 0xffff) / 0xffff * Math.PI * 2, (hash >>> 16) / 0xffff * Math.PI * 2];
  }

  function delaySeconds(profile, phase, time) {
    const wander = PARTIAL_MIX[0] * Math.sin(2 * Math.PI * profile.rate * time + phase[0]) +
      PARTIAL_MIX[1] * Math.sin(2 * Math.PI * profile.rate * PARTIAL_RATIO * time + phase[1]);
    return Math.max(0, profile.delayMs + profile.driftMs * wander) / 1000;
  }

  // Largest pitch deviation the wander can cause, in cents. A changing delay
  // resamples the signal by (1 - d'), so the bound follows from the slope.
  function maxDriftCents(profile) {
    const slope = profile.driftMs / 1000 * 2 * Math.PI * profile.rate * (PARTIAL_MIX[0] + PARTIAL_MIX[1] * PARTIAL_RATIO);
    return 1200 * Math.log2(1 / (1 - slope));
  }

  function process(input, options = {}) {
    const sampleRate = options.sampleRate ?? 48000, profile = options.profile ?? PROFILES[options.voice];
    if (!(input instanceof Float32Array)) throw new Error('和声音轨无效。');
    if (!profile) throw new Error('请选择有效的和声声部。');
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('采样率无效。');
    const output = new Float32Array(input.length), phase = phases(options.voice ?? 'voice');
    const highPass = Math.exp(-2 * Math.PI * profile.lowCut / sampleRate);
    const lowPass = 1 - Math.exp(-2 * Math.PI * profile.highCut / sampleRate);
    let low = 0, smooth = 0;
    for (let i = 0; i < input.length; i++) {
      if (!(i % 32768) && options.signal?.aborted) {
        const error = new Error('音频处理已取消。');
        error.name = 'AbortError';
        throw error;
      }
      const position = i - delaySeconds(profile, phase, i / sampleRate) * sampleRate;
      let sample = 0;
      if (position >= 0) {
        const index = Math.floor(position), fraction = position - index;
        const next = index + 1 < input.length ? input[index + 1] : 0;
        sample = input[index] + (next - input[index]) * fraction;
      }
      low = highPass * low + (1 - highPass) * sample;
      smooth += lowPass * (sample - low - smooth);
      output[i] = smooth * profile.level;
    }
    return output;
  }

  return Object.freeze({PROFILES, process, maxDriftCents});
});
