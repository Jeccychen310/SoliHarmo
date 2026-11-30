'use strict';
// The only external requests load the runtime and model weights; PCM is inferred inside this worker.
let transcriber;
const report=(text)=>postMessage({kind:'progress',text});
onmessage=async ({data})=>{
  try{
    if(!transcriber){
      report('首次加载本地语音识别模型（约 80 MB），请保持联网…');
      const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/dist/transformers.min.js');
      env.allowLocalModels=false;
      env.useBrowserCache=true;
      env.backends.onnx.wasm.numThreads=1;
      env.backends.onnx.wasm.proxy=false;
      let last=0;
      transcriber=await pipeline('automatic-speech-recognition','onnx-community/whisper-base_timestamped',{device:'wasm',dtype:'q8',progress_callback:x=>{
        const now=Date.now();if(x.status==='progress'&&x.total>2e6&&now-last>700){last=now;report(`识别模型下载中… ${Math.round(x.progress||0)}% · 音频不会上传`)}
      }});
    }
    report('正在本机听完整段录音，并对齐字词…');
    const opts={return_timestamps:'word',chunk_length_s:26,stride_length_s:4,task:'transcribe'};
    if(data.language)opts.language=data.language;
    const result=await transcriber(data.pcm,opts);
    const words=(result.chunks||[]).flatMap(x=>{
      const [a,b]=x.timestamp||[],text=String(x.text||'').trim();
      return text&&Number.isFinite(a)&&Number.isFinite(b)&&b>a?[{a,b,text}]:[];
    });
    postMessage({kind:'result',words});
  }catch(err){postMessage({kind:'error',text:String(err?.message||err)});}
};
