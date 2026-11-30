/* UI-facing worker bridge. Aborting terminates DSP immediately and releases WASM. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudioAudioEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function (root) {
  'use strict';
  const scriptUrl = typeof document !== 'undefined' ? document.currentScript?.src : undefined;
  function abortError() {
    const error = new Error('音频处理已取消。');
    error.name = 'AbortError';
    return error;
  }
  function create(configuration = {}) {
    function run(input, options = {}) {
      return new Promise((resolve, reject) => {
        if (options.signal?.aborted) { reject(abortError()); return; }
        if (!(input instanceof Float32Array) || !input.length) { reject(new Error('请先录下一段人声。')); return; }
        const WorkerClass = configuration.Worker || root.Worker;
        if (!WorkerClass) { reject(new Error('当前浏览器无法运行音频处理线程，请换用新版浏览器。')); return; }
        let worker, settled = false;
        const cleanup = () => {
          options.signal?.removeEventListener('abort', cancel);
          if (worker) { worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null; worker.terminate(); }
        };
        const finish = (error, result) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (error) reject(error); else resolve(result);
        };
        const cancel = () => finish(abortError());
        try {
          const workerUrl = configuration.workerUrl || new URL('./audio-worker.js', scriptUrl || root.location?.href);
          worker = new WorkerClass(workerUrl, {type: 'module', name: 'SoliHarmo音频处理'});
          worker.onmessage = ({data}) => {
            if (settled) return;
            if (data?.type === 'progress') {
              try { options.onProgress?.({stage: data.stage, progress: data.progress}); }
              catch (error) { finish(error); }
            } else if (data?.type === 'result') finish(null, data.result);
            else if (data?.type === 'error') {
              const error = new Error(data.error?.message || '音频处理失败，请重试。');
              error.name = data.error?.name || 'Error';
              finish(error);
            }
          };
          worker.onerror = event => { event.preventDefault?.(); finish(new Error(event.message || '音频引擎加载失败，请刷新后重试。')); };
          worker.onmessageerror = () => finish(new Error('音频处理结果无法读取，请重试。'));
          options.signal?.addEventListener('abort', cancel, {once: true});
          if (options.signal?.aborted) { cancel(); return; }
          const {signal, onProgress, ...workerOptions} = options;
          const copy = input.slice();
          // Only this owned copy crosses the boundary. The original recording's
          // AudioBuffer channel data never gets detached by postMessage transfer.
          worker.postMessage({type: 'run', input: copy, options: workerOptions}, [copy.buffer]);
        } catch (error) { finish(error); }
      });
    }
    return {run};
  }
  return Object.freeze({create, run: (input, options) => create().run(input, options)});
});
