/* Tempo of an accompaniment, so Xiaoman can nod at the speed of the song.
   Onset strength every 10 ms, then the lag at which it best repeats. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudioTempo = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  'use strict';
  const HOP_SECONDS = .01, MIN_BPM = 60, MAX_BPM = 180, WINDOW_SECONDS = 40;

  function estimate(samples, sampleRate) {
    if (!(samples instanceof Float32Array) || !(sampleRate > 0)) return null;
    const hop = Math.round(sampleRate * HOP_SECONDS);
    // Skip the first tenth: intros are often free-time or silent.
    const start = Math.floor(samples.length * .1 / hop) * hop;
    const frames = Math.min(Math.floor((samples.length - start) / hop), Math.round(WINDOW_SECONDS / HOP_SECONDS));
    const maxLag = Math.round(60 / MIN_BPM / HOP_SECONDS), minLag = Math.round(60 / MAX_BPM / HOP_SECONDS);
    if (frames < maxLag * 4) return null;

    const onset = new Float32Array(frames);
    let previous = 0, mean = 0;
    for (let frame = 0; frame < frames; frame++) {
      let energy = 0;
      for (let i = start + frame * hop, end = i + hop; i < end; i++) energy += samples[i] * samples[i];
      const level = Math.log1p(energy / hop * 1000);
      // Rises under a tenth of a log unit are ripple from the hop size, not notes.
      onset[frame] = Math.max(0, level - previous - .1);
      previous = level;
      mean += onset[frame];
    }
    mean /= frames;
    let power = 0;
    for (let i = 0; i < frames; i++) { onset[i] -= mean; power += onset[i] * onset[i]; }
    if (power < 1e-9) return null;

    const correlate = lag => {
      let sum = 0;
      for (let i = lag; i < frames; i++) sum += onset[i] * onset[i - lag];
      return sum / power;
    };
    let best = 0, bestScore = -Infinity;
    const scores = new Float32Array(maxLag + 2);
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) scores[lag] = correlate(lag);
    for (let lag = minLag; lag <= maxLag; lag++) {
      // A true beat also repeats at twice its period; a half-beat does not.
      const score = scores[lag] + .5 * correlate(lag * 2);
      if (score > bestScore) { bestScore = score; best = lag; }
    }
    if (scores[best] < .05) return null;
    // Parabolic refinement between 10 ms steps.
    const left = scores[best - 1], right = scores[best + 1], curve = left - 2 * scores[best] + right;
    const lag = best + (curve < 0 ? .5 * (left - right) / curve : 0);
    return {bpm: 60 / (lag * HOP_SECONDS), confidence: Math.min(1, scores[best])};
  }

  return Object.freeze({estimate});
});
