/* Offline audio orchestration. Browser work runs in audio-worker.js, never the UI thread. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudioAudioPipeline = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function (root) {
  'use strict';
  const labels = {'lower-third': '低三度', 'upper-third': '高三度', 'upper-sixth': '高六度'};
  function checkAbort(signal) {
    if (!signal?.aborted) return;
    const error = new Error('音频处理已取消。');
    error.name = 'AbortError';
    throw error;
  }
  function dependency(supplied, name, globalName, path) {
    const value = supplied[name] || root[globalName] || (typeof require === 'function' ? require(path) : null);
    if (!value) throw new Error('音频引擎没有加载完成，请刷新后重试。');
    return value;
  }

  // Interpolate musical voicing controls, then smooth sample-by-sample. A brief
  // unvoiced consonant still has gain in the plan and must not be hard-gated.
  function applyGain(input, points, sampleRate, signal) {
    if (!Array.isArray(points) || !points.length) throw new Error('没有可用的和声控制点。');
    if (points.some((point, index) => !Number.isFinite(point.at) || point.at < 0 || !Number.isFinite(point.gain) ||
        point.gain < 0 || point.gain > 1 || (index && point.at < points[index - 1].at))) throw new Error('和声控制点无效。');
    const output = new Float32Array(input.length), attack = 1 - Math.exp(-1 / (sampleRate * .006)), release = 1 - Math.exp(-1 / (sampleRate * .012));
    let index = 0, gain = 0;
    for (let i = 0; i < input.length; i++) {
      if (!(i % 32768)) checkAbort(signal);
      if (!Number.isFinite(input[i])) throw new Error('移调引擎返回了无效采样。');
      const time = i / sampleRate;
      while (index + 1 < points.length && points[index + 1].at <= time) index++;
      const current = points[index], next = points[index + 1];
      const blend = next && next.at > current.at ? Math.max(0, Math.min(1, (time - current.at) / (next.at - current.at))) : 0;
      const target = current.gain + (next ? (next.gain - current.gain) * blend : 0);
      gain += (target - gain) * (target > gain ? attack : release);
      if (target === 0 && gain < 1e-7) gain = 0;
      output[i] = input[i] * gain;
    }
    return output;
  }

  function create(supplied = {}) {
    async function run(input, options = {}) {
      checkAbort(options.signal);
      const sampleRate = options.sampleRate ?? 48000, operation = options.operation ?? 'generate';
      if (!(input instanceof Float32Array) || !input.length) throw new Error('请先录下一段人声。');
      if (![24000, 48000].includes(sampleRate)) throw new Error('音频处理支持 24 kHz 或 48 kHz。');
      if (input.length > sampleRate * 120) throw new Error('单次音频处理最多支持 120 秒。');
      if (!['generate', 'denoise'].includes(operation)) throw new Error('音频处理操作无效。');
      for (const value of input) if (!Number.isFinite(value)) throw new Error('录音包含无效采样。');
      const signal = options.signal, warnings = new Set();
      let progress = 0;
      const report = (stage, value) => {
        checkAbort(signal);
        progress = Math.max(progress, Math.min(1, Math.max(0, value)));
        options.onProgress?.({stage, progress});
        checkAbort(signal);
      };
      let rules, voices = [], chords = [];
      if (operation === 'generate') {
        rules = dependency(supplied, 'rules', 'StudioHarmonyRules', './harmony-rules.js');
        if (!Array.isArray(options.voices ?? [])) throw new Error('和声声部无效。');
        voices = [...new Set(options.voices ?? ['lower-third', 'upper-third'])];
        if (!voices.length || voices.some(voice => !Object.hasOwn(labels, voice))) throw new Error('请选择有效的和声声部。');
        if (options.key != null) rules.estimateKey([], options.key);
        const parsed = rules.parseChords(options.chordText ?? '');
        if (parsed.errors.length) throw new Error(parsed.errors.join('\n'));
        chords = parsed.chords;
        if (!Number.isFinite(options.takeStart ?? 0) || (options.takeStart ?? 0) < 0) throw new Error('录音起始时间无效。');
      }
      report('准备人声', 0);
      // Own every working sample, even when effects are disabled or injected DSP
      // implementations process in-place. The recorded original remains intact.
      let voice = input.slice();
      if (options.denoise !== false) {
        const noise = dependency(supplied, 'noise', 'StudioNoiseEngine', './noise-engine.js');
        voice = await noise.process(voice, {sampleRate, amount: .20, signal,
          onProgress: value => report('轻度降噪', value * (operation === 'denoise' ? .98 : .25))});
      }
      checkAbort(signal);
      if (!(voice instanceof Float32Array) || voice.length !== input.length || !voice.every(Number.isFinite)) throw new Error('降噪引擎返回的音频无效。');
      if (operation === 'denoise') {
        report('人声就绪', 1);
        return {voice, tracks: [], expected: 0, keyLabel: '', warnings: []};
      }

      report('分析旋律', .25);
      const analysis = rules.analyze(voice, sampleRate, {key: options.key});
      checkAbort(signal);
      if (!analysis.notes?.length) throw new Error('没听到稳定的人声音高。请靠近麦克风，再唱几句。');
      if (analysis.key?.fallback) throw new Error('这段旋律还不足以判断调性，请手动选择歌曲调性后再生成。');
      if (!analysis.key?.manual) warnings.add(analysis.key.confidence < .18
        ? '这段人声的调性不够明确。若与伴奏不合，请返回「调性与和弦」选择歌曲调性后重新生成。'
        : '调性根据这段人声估计；如不合适，可以手动调整。');
      report('编排和声', .4);
      const plans = voices.map(id => ({id, plan: rules.plan(analysis, {
        voice: id, key: options.key, chords, takeStart: options.takeStart ?? 0,
        minMidi: options.minMidi ?? 40, maxMidi: options.maxMidi ?? 96
      })}));
      plans.forEach(({plan}) => plan.warnings.forEach(warning => warnings.add(warning)));
      const pitch = dependency(supplied, 'pitch', 'StudioPitchEngine', './pitch-engine.js');
      const engine = await pitch.create();
      const tracks = [];
      try {
        checkAbort(signal);
        for (let index = 0; index < plans.length; index++) {
          const {id, plan} = plans[index], stage = `生成${labels[id]}`;
          report(stage, .4 + .58 * index / plans.length);
          const rendered = await engine.render(voice, {
            sampleRate, timeline: plan.points, formantPreserve: options.formantPreserve !== false,
            transitionMs: 25, signal,
            onProgress: value => report(stage, .4 + .58 * (index + value) / plans.length)
          });
          checkAbort(signal);
          if (!(rendered instanceof Float32Array) || rendered.length !== voice.length) throw new Error('移调引擎返回的音频长度不正确。');
          let data = applyGain(rendered, plan.points, sampleRate, signal);
          // A second take is never sample-locked to the lead: enter late, drift a little.
          // `dry` keeps the unprocessed harmony so the mixer can compare the two.
          let dry;
          if (options.humanize !== false && options.humanize !== 'off') {
            dry = data;
            data = dependency(supplied, 'humanizer', 'StudioVoiceHumanizer', './voice-humanizer.js').process(data, {sampleRate, voice: id, signal,
              feel: typeof options.humanize === 'string' ? options.humanize : 'natural'});
            if (!(data instanceof Float32Array) || data.length !== voice.length) throw new Error('和声润色返回的音频长度不正确。');
          }
          tracks.push(dry ? {id, label: labels[id], data, dry, on: true} : {id, label: labels[id], data, on: true});
        }
      } finally { engine.dispose(); }
      report('和声就绪', 1);
      return {voice, tracks, expected: voices.length, keyLabel: analysis.key.label, warnings: [...warnings]};
    }
    return {run};
  }
  return Object.freeze({create, run: (input, options) => create().run(input, options), applyGain});
});
