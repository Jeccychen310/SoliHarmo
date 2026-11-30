/* Gentle, offline RNNoise adapter. The input/recorded original is never modified. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudioNoiseEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RN_RATE = 48000, FRAME_SIZE = 480, DELAY = 960;
  // Singing needs a larger dry contribution than speech: this also bounds the
  // loss to 1.94 dB when the model rejects a sustained vowel entirely.
  const DEFAULT_AMOUNT = .20;
  let enginePromise;

  function cancelled(signal) {
    if (!signal?.aborted) return;
    const error = new Error('音频处理已取消。');
    error.name = 'AbortError';
    throw error;
  }

  async function engine() {
    if (!enginePromise) {
      enginePromise = import('./vendor/rnnoise/rnnoise.mjs').then(({Rnnoise}) => Rnnoise.load());
      enginePromise.catch(() => { enginePromise = undefined; });
    }
    const value = await enginePromise;
    if (value.frameSize !== FRAME_SIZE) throw new Error('降噪引擎帧大小不匹配。');
    return value;
  }

  function sinc(x) { return Math.abs(x) < 1e-10 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x); }

  // Symmetric windowed-sinc conversion has no net sample delay. In the 24/48 kHz
  // path this is an interpolation filter on the way in and an antialias filter
  // on the way out. Only the wet signal is resampled; the dry original is exact.
  function resample(input, fromRate, toRate, length = Math.round(input.length * toRate / fromRate)) {
    if (fromRate === toRate && length === input.length) return input.slice();
    const output = new Float32Array(length);
    const scale = Math.min(1, toRate / fromRate), radius = 24 / scale;
    const kernels = [0, .5].map(fraction => {
      const coefficients = [];
      for (let offset = Math.ceil(fraction - radius); offset <= Math.floor(fraction + radius); offset++) {
        const distance = offset - fraction, windowAt = distance / radius;
        const window = .42 + .5 * Math.cos(Math.PI * windowAt) + .08 * Math.cos(2 * Math.PI * windowAt);
        const weight = scale * sinc(distance * scale) * window;
        if (Math.abs(weight) > 1e-10) coefficients.push([offset, weight]);
      }
      return coefficients;
    });
    for (let i = 0; i < length; i++) {
      const at = i * fromRate / toRate, center = Math.floor(at);
      let sum = 0, weight = 0;
      for (const [offset, w] of kernels[at === center ? 0 : 1]) {
        const j = center + offset;
        if (j < 0 || j >= input.length) continue;
        sum += input[j] * w;
        weight += w;
      }
      output[i] = Math.abs(weight) > 1e-10 ? sum / weight : 0;
    }
    return output;
  }

  async function process(input, options = {}) {
    if (!(input instanceof Float32Array)) throw new TypeError('降噪需要 Float32Array 人声音频。');
    const sampleRate = options.sampleRate ?? 24000, amount = options.amount ?? DEFAULT_AMOUNT;
    if (![24000, 48000].includes(sampleRate)) throw new RangeError('降噪支持 24 kHz 或 48 kHz 人声。');
    if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw new RangeError('降噪比例需要在 0 到 1 之间。');
    if (input.length > sampleRate * 120) throw new RangeError('单次降噪最多处理 120 秒。');
    cancelled(options.signal);
    for (let i = 0; i < input.length; i++) if (!Number.isFinite(input[i])) throw new RangeError('录音包含无效采样。');
    if (!input.length || !amount) { options.onProgress?.(1); return input.slice(); }

    const rnnoise = await engine();
    cancelled(options.signal);
    const converted = sampleRate === RN_RATE ? input : resample(input, sampleRate, RN_RATE);
    const output = new Float32Array(Math.ceil((converted.length + DELAY) / FRAME_SIZE) * FRAME_SIZE);
    const state = rnnoise.createDenoiseState(), frame = new Float32Array(FRAME_SIZE);
    try {
      for (let at = 0; at < output.length; at += FRAME_SIZE) {
        cancelled(options.signal);
        for (let j = 0; j < FRAME_SIZE; j++) frame[j] = at + j < converted.length ? converted[at + j] * 32768 : 0;
        // Deliberately ignore the speech VAD score: singing/breath/tails must not
        // be hard-gated. A conservative dry/wet mix limits model suppression.
        state.processFrame(frame);
        for (let j = 0; j < FRAME_SIZE; j++) output[at + j] = frame[j] / 32768;
        if (at % (FRAME_SIZE * 50) === 0) {
          options.onProgress?.(Math.min(.95, at / output.length));
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
    } finally { state.destroy(); }
    cancelled(options.signal);
    // The pinned model emits two delayed frames (20 ms). Flush above, then
    // discard preroll before resampling or blending to preserve LRC alignment.
    const aligned = output.subarray(DELAY, DELAY + converted.length);
    const wet = sampleRate === RN_RATE ? aligned : resample(aligned, RN_RATE, sampleRate, input.length);
    const result = new Float32Array(input.length);
    for (let i = 0; i < result.length; i++) {
      if (!Number.isFinite(wet[i])) throw new Error('降噪引擎返回了无效采样。');
      result[i] = input[i] * (1 - amount) + wet[i] * amount;
    }
    options.onProgress?.(1);
    return result;
  }

  return Object.freeze({process, DEFAULT_AMOUNT, latencySamples48k: DELAY});
});
