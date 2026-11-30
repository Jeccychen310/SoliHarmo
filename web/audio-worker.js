/* All expensive DSP and bundled WASM run in this dedicated module worker. */
import './vendor/signalsmith-stretch-1.3.2.js';
import './noise-engine.js';
import './pitch-engine.js';
import './harmony-rules.js';
import './voice-humanizer.js';
import './audio-pipeline.js';

let busy = false;
self.onmessage = async ({data}) => {
  if (data?.type !== 'run' || busy) return;
  busy = true;
  try {
    const result = await self.StudioAudioPipeline.run(data.input, {
      ...data.options,
      onProgress: progress => self.postMessage({type: 'progress', ...progress})
    });
    const transfers = [...new Set([result.voice.buffer, ...result.tracks.flatMap(track => track.dry ? [track.data.buffer, track.dry.buffer] : [track.data.buffer])])];
    self.postMessage({type: 'result', result}, transfers);
  } catch (error) {
    self.postMessage({type: 'error', error: {name: error?.name || 'Error', message: error?.message || '音频处理失败，请重试。'}});
  } finally { busy = false; }
};
