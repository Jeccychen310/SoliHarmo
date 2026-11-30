/* Offline, mono, formant-preserving pitch rendering.
 * Load vendor/signalsmith-stretch-1.3.2.js before this file in browsers/workers.
 * Signalsmith's embedded WASM is MIT licensed; see vendor/signalsmith-license.txt.
 */
(function (root, make) {
  const api = make(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.StudioPitchEngine = api;
})(typeof globalThis === 'object' ? globalThis : self, function (root) {
  'use strict';

  const VERSION = 'signalsmith-stretch-1.3.2';
  const PROCESS_SAMPLES = 256;

  function abortIfNeeded(signal) {
    if (!signal?.aborted) return;
    const error = new Error('和声生成已取消');
    error.name = 'AbortError';
    throw error;
  }

  function validate(input, options) {
    if (!(input instanceof Float32Array)) throw new TypeError('input must be a mono Float32Array');
    const sampleRate = options.sampleRate ?? 48000;
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 96000) {
      throw new RangeError('sampleRate must be between 8000 and 96000 Hz');
    }
    const points = options.timeline ?? [{ at: 0, semitones: options.semitones ?? 0 }];
    if (!Array.isArray(points)) throw new TypeError('timeline must be an array');
    const duration = input.length / sampleRate;
    let previousAt = -Infinity;
    const timeline = points.map(point => {
      if (!point || !Number.isFinite(point.at) || point.at < 0 || point.at < previousAt) {
        throw new RangeError('timeline times must be finite, nonnegative and sorted');
      }
      if (point.at > duration + 1e-8) {
        throw new RangeError(`timeline time ${point.at}s exceeds audio duration ${duration}s`);
      }
      if (!Number.isFinite(point.semitones) || Math.abs(point.semitones) > 24) {
        throw new RangeError('pitch shifts must be finite and within two octaves');
      }
      previousAt = point.at;
      // F0 is optional. A zero value asks Signalsmith to track the formant base.
      const f0 = Number.isFinite(point.f0) && point.f0 > 0 ? Math.min(point.f0, sampleRate / 2) : 0;
      return { at: Math.min(point.at, duration), semitones: point.semitones, f0 };
    });
    if (!timeline.length) timeline.push({ at: 0, semitones: options.semitones ?? 0, f0: 0 });
    if (!Number.isFinite(timeline[0].semitones) || Math.abs(timeline[0].semitones) > 24) {
      throw new RangeError('pitch shifts must be finite and within two octaves');
    }
    const transitionMs = options.transitionMs ?? 20;
    if (!Number.isFinite(transitionMs) || transitionMs < 0 || transitionMs > 200) {
      throw new RangeError('transitionMs must be between 0 and 200');
    }
    return { sampleRate, timeline, transitionSeconds: transitionMs / 1000 };
  }

  async function create() {
    let factory = root.StudioSignalsmithFactory;
    if (!factory && typeof require === 'function') {
      factory = require('./vendor/signalsmith-stretch-1.3.2.js');
    }
    if (!factory) throw new Error('请先加载 vendor/signalsmith-stretch-1.3.2.js');
    let wasm = await factory();
    let busy = false;
    let disposed = false;
    let lastRender = null;

    async function render(input, options = {}) {
      if (disposed) throw new Error('This pitch renderer has been disposed');
      if (busy) throw new Error('A pitch renderer can process only one voice at a time');
      const { sampleRate, timeline, transitionSeconds } = validate(input, options);
      abortIfNeeded(options.signal);
      busy = true;
      try {
        if (!input.length) {
          options.onProgress?.(1);
          return new Float32Array(0);
        }
        wasm._presetDefault(1, sampleRate);
        wasm._reset();
        // A neutral formant shift plus compensation cancels the spectral-envelope
        // movement caused by pitch shifting, retaining the source envelope.
        wasm._setFormantSemitones(0, options.formantPreserve === false ? 0 : 1);
        const inputLatency = wasm._inputLatency();
        const outputLatency = wasm._outputLatency();
        const totalLatency = inputLatency + outputLatency;
        const pointer = wasm._setBuffers(1, PROCESS_SAMPLES);
        const output = new Float32Array(input.length);
        const totalSamples = input.length + totalLatency;
        let timelineIndex = 0;
        let lastYield = Date.now();
        let smoothedShift = timeline[0].semitones;
        let lastControlTime = -inputLatency / sampleRate;
        let lastSetShift = NaN;
        let lastSetF0 = NaN;
        const tonalityLimit = Math.min(8000 / sampleRate, 0.5);
        options.onProgress?.(0);

        for (let position = 0; position < totalSamples; position += PROCESS_SAMPLES) {
          abortIfNeeded(options.signal);
          const count = Math.min(PROCESS_SAMPLES, totalSamples - position);
          const sourceEnd = Math.min(input.length, position + count);
          const heap = new Float32Array(wasm.HEAP8.buffer);
          const offset = pointer / Float32Array.BYTES_PER_ELEMENT;
          heap.fill(0, offset, offset + PROCESS_SAMPLES);
          if (position < input.length) {
            const source = input.subarray(position, sourceEnd);
            for (let i = 0; i < source.length; i++) {
              if (!Number.isFinite(source[i])) throw new TypeError('Audio contains a non-finite sample');
            }
            heap.set(source, offset);
          }

          // The engine analyses audio inputLatency samples behind the supplied
          // input. Automation uses that processing-centre time, not wall-clock
          // time or the delayed output position. LRC-selected ranges therefore
          // keep their original recording-relative timestamps after trimming.
          const controlTime = Math.min((input.length - 1) / sampleRate,
            (position + count / 2 - inputLatency) / sampleRate);
          while (timelineIndex + 1 < timeline.length && timeline[timelineIndex + 1].at <= controlTime) {
            timelineIndex++;
          }
          const point = timeline[timelineIndex];
          const elapsed = Math.max(0, controlTime - lastControlTime);
          // Smooth only the target shift. Natural source vibrato remains in the
          // input, while abrupt note-rule changes do not click or jump instantly.
          const smoothing = transitionSeconds > 0 ? 1 - Math.exp(-elapsed / (transitionSeconds / 3)) : 1;
          smoothedShift += (point.semitones - smoothedShift) * smoothing;
          lastControlTime = controlTime;
          if (Math.abs(smoothedShift - point.semitones) < 0.001) smoothedShift = point.semitones;
          if (smoothedShift !== lastSetShift) {
            wasm._setTransposeSemitones(smoothedShift, tonalityLimit);
            lastSetShift = smoothedShift;
          }
          if (point.f0 !== lastSetF0) {
            wasm._setFormantBase(point.f0 / sampleRate);
            lastSetF0 = point.f0;
          }
          wasm._process(count, count);

          // Processing zero-padded tail audio flushes both analysis and synthesis
          // latency. Copy only the aligned intersection: exact original length,
          // including an onset at sample zero and a phrase at the final sample.
          const alignedStart = position - totalLatency;
          const copyStart = Math.max(0, -alignedStart);
          const copyEnd = Math.min(count, output.length - alignedStart);
          if (copyEnd > copyStart) {
            const rendered = new Float32Array(wasm.HEAP8.buffer, pointer + PROCESS_SAMPLES * 4, PROCESS_SAMPLES);
            output.set(rendered.subarray(copyStart, copyEnd), alignedStart + copyStart);
          }

          if (Date.now() - lastYield >= 16) {
            options.onProgress?.(Math.min(0.999, (position + count) / totalSamples));
            await new Promise(resolve => setTimeout(resolve, 0));
            lastYield = Date.now();
          }
        }
        abortIfNeeded(options.signal);
        lastRender = Object.freeze({
          backend: VERSION, sampleRate, samples: input.length,
          inputLatency, outputLatency, compensatedLatency: totalLatency,
          formantPreserve: options.formantPreserve !== false,
          wasmMemoryBytes: wasm.HEAP8.buffer.byteLength
        });
        options.onProgress?.(1);
        return output;
      } finally {
        busy = false;
      }
    }

    return {
      render,
      get lastRender() { return lastRender; },
      dispose() {
        if (busy) throw new Error('Wait for rendering or cancellation before disposing');
        disposed = true;
        wasm = null;
      }
    };
  }

  async function render(input, options) {
    const engine = await create();
    try { return await engine.render(input, options); }
    finally { engine.dispose(); }
  }

  return Object.freeze({ version: VERSION, create, render });
});
