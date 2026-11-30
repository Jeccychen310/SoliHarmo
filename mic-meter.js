/* Real microphone input only. This monitor never routes audio to speakers. */
(function (scope) {
  'use strict';
  const BAR_COUNT = 32, SAMPLE_MS = 50, QUIET_MS = 1200, HOT_HOLD_MS = 600;
  const labels = {
    idle: '开唱后，看看你的声音',
    permission: '等待麦克风授权…',
    active: '正在收音',
    quiet: '声音偏轻，试着靠近一点',
    hot: '音量偏高，离麦克风远一点',
    muted: '麦克风暂停了，请检查设备',
    unavailable: '暂时听不到你，请检查麦克风'
  };

  // Remove DC offset from RMS; keep the raw peak to detect input clipping.
  function measure(samples) {
    if (!samples || !samples.length) return {rms: 0, peak: 0, level: 0};
    let sum = 0, power = 0, peak = 0;
    for (const sample of samples) {
      const value = Number.isFinite(sample) ? sample : 0;
      sum += value; power += value * value; peak = Math.max(peak, Math.abs(value));
    }
    const mean = sum / samples.length;
    const rms = Math.sqrt(Math.max(0, power / samples.length - mean * mean));
    // 0–100 is a relative input level, not a physical sound-pressure reading.
    const level = rms <= .001 ? 0 : Math.max(0, Math.min(1, (20 * Math.log10(rms) + 60) / 60));
    return {rms, peak, level};
  }

  function classify(sample, time, memory) {
    if (sample.peak >= .985 || sample.rms >= .55) memory.hotUntil = time + HOT_HOLD_MS;
    if (sample.rms < .0025) memory.quietSince ??= time;
    else memory.quietSince = null;
    if (time < memory.hotUntil) return 'hot';
    return memory.quietSince !== null && time - memory.quietSince >= QUIET_MS ? 'quiet' : 'active';
  }

  function create(root, scheduler = {}) {
    if (!root) return {start: () => false, stop() {}, setState() {}};
    const barsRoot = root.querySelector('#micLevelBars');
    const valueNode = root.querySelector('#micLevelValue');
    const statusNode = root.querySelector('#micLevelStatus');
    const gauge = root.querySelector('#micLevelGauge');
    const requestFrame = scheduler.requestAnimationFrame || (fn => scope.requestAnimationFrame(fn));
    const cancelFrame = scheduler.cancelAnimationFrame || (id => scope.cancelAnimationFrame(id));
    const now = scheduler.now || (() => scope.performance.now());
    if (barsRoot && !barsRoot.children.length) {
      for (let i = 0; i < BAR_COUNT; i++) barsRoot.append(root.ownerDocument.createElement('i'));
    }
    const bars = barsRoot ? Array.from(barsRoot.children).slice(0, BAR_COUNT) : [];
    const history = new Float32Array(BAR_COUNT);
    let source = null, analyser = null, context = null, tracks = [], samples = null;
    let frame = null, running = false, lastSample = -Infinity, epoch = 0;
    let memory = {quietSince: null, hotUntil: 0}, listeners = [];

    function renderState(state) {
      state = Object.hasOwn(labels, state) ? state : 'idle';
      root.dataset.state = state;
      if (statusNode && statusNode.textContent !== labels[state]) statusNode.textContent = labels[state];
    }
    function renderLevel(level, reset = false) {
      if (reset) history.fill(0);
      else { history.copyWithin(0, 1); history[BAR_COUNT - 1] = level; }
      for (let i = 0; i < bars.length; i++) bars[i].style.setProperty('--level', history[i].toFixed(4));
      const percent = Math.round(level * 100);
      if (valueNode) valueNode.textContent = reset ? '—' : `${percent}%`;
      if (gauge) {
        gauge.setAttribute('aria-valuenow', String(percent));
        gauge.setAttribute('aria-valuetext', reset ? '尚无麦克风输入' : `麦克风相对音量 ${percent}%`);
      }
    }
    function stop(state = 'idle') {
      running = false; epoch++;
      if (frame !== null) cancelFrame(frame);
      frame = null;
      for (const [target, event, listener] of listeners) target.removeEventListener(event, listener);
      listeners = [];
      // Recording owns the stream and tracks; disconnect only this monitor.
      try { source?.disconnect(); } catch (_) {}
      try { analyser?.disconnect(); } catch (_) {}
      source = analyser = context = samples = null; tracks = [];
      memory = {quietSince: null, hotUntil: 0}; lastSample = -Infinity;
      renderLevel(0, true); renderState(state);
    }
    function listen(target, event, listener) {
      if (!target?.addEventListener) return;
      target.addEventListener(event, listener); listeners.push([target, event, listener]);
    }
    function start(audioContext, stream) {
      stop();
      try {
        tracks = stream.getAudioTracks();
        if (!tracks.some(track => track.readyState !== 'ended')) throw new Error('No live audio track');
        context = audioContext;
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0;
        samples = new Float32Array(analyser.fftSize);
        source.connect(analyser);
        // AnalyserNode can read an unconnected output. No audible mic monitoring.
        running = true; const currentEpoch = epoch;
        renderState('active');
        for (const track of tracks) {
          listen(track, 'ended', () => {
            if (!tracks.some(item => item.readyState !== 'ended')) stop('unavailable');
          });
          listen(track, 'mute', () => {
            if (tracks.every(item => item.muted || item.enabled === false || item.readyState === 'ended')) {
              renderLevel(0, true); renderState('muted');
            }
          });
        }
        listen(context, 'statechange', () => {
          if (context?.state === 'closed') stop('unavailable');
        });
        listen(root.ownerDocument?.defaultView || scope, 'pagehide', () => stop());
        function tick() {
          if (!running || currentEpoch !== epoch) return;
          frame = null;
          try {
            const time = now();
            if (time - lastSample >= SAMPLE_MS) {
              lastSample = time;
              const suspended = context.state === 'suspended' || context.state === 'interrupted';
              const muted = tracks.every(track => track.muted || track.enabled === false || track.readyState === 'ended');
              if (suspended || muted) {
                renderLevel(0, true); renderState('muted');
                memory = {quietSince: null, hotUntil: 0};
              } else {
                analyser.getFloatTimeDomainData(samples);
                const sample = measure(samples);
                renderLevel(sample.level); renderState(classify(sample, time, memory));
              }
            }
            frame = requestFrame(tick);
          } catch (_) { stop('unavailable'); }
        }
        frame = requestFrame(tick);
        return true;
      } catch (_) { stop('unavailable'); return false; }
    }
    stop();
    return {start, stop, setState: stop};
  }

  const api = {create, measure, classify};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.StudioMicMeter = api;
})(typeof window !== 'undefined' ? window : globalThis);
