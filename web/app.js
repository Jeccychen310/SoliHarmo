'use strict';

const $=x=>document.getElementById(x),sampleRate=48000,MAX=90;
const clamp=(n,l,h)=>Math.min(h,Math.max(l,n)),time=s=>`${Math.floor(s/60)}:${(s%60).toFixed(1).padStart(4,'0')}`;
const set=(id,str,error=false)=>{$(id).textContent=str;$(id).classList.toggle('error',error);if(id==='backInfo'&&step===0&&$('homeStatus')){$('homeStatus').textContent=str;$('homeStatus').classList.toggle('error',error)}};
const normTime=t=>Math.round(t*1000)/1000;
const num=(id,def)=>$(id)?.valueAsNumber??def;
let ac,bed=null,songName='',ref=null,takeStart=0,recordedAt=0,position=0,step=0,player=null,recording=null,busy=false,generating=false,pitchCache=null,arranged=[],phrases=[],harm=null,previewMode='mix',canDecode=false,scrubbing=false,resumeAfterSeek=false,frame=0,scoreIndex=-1,phraseNode=null,usedModel=false,session=0,wave=[],playEpoch=0;
const arrNode=[...document.querySelectorAll('[data-go]')];
const sampleAt=2.4;
function audio(){return ac ||= new AudioContext()}
const micMeter=window.StudioMicMeter?.create($('micInputMeter'));
// Catalog entries carry their own audio, original LRC and display metadata.
const builtInSongs=Object.freeze({
  2:{title:'Back to December',artist:'Taylor Swift',cover:'assets/cover-winter.svg',audioElement:'builtInSong',lyricsElement:'builtInLyrics'},
  6:{title:'我知道',artist:'BY2',cover:'assets/cover-wo-zhidao-album.jpg',audioUrl:'assets/wo-zhidao.m4a',lyricsUrl:'assets/wo-zhidao.lrc',lyricsNote:'当前歌词到 2:20，后半段待补充。'},
  7:{title:'兜圈',artist:'林宥嘉',cover:'assets/cover-dou-quan-album.jpg',audioUrl:'assets/dou-quan.m4a',lyricsUrl:'assets/dou-quan.lrc'}
});
const featuredAlbum=7;
// Named classics have a clear a cappella route until accompaniment is supplied.
const acapellaSongs=Object.freeze({
  0:{title:'后来',artist:'刘若英',cover:'assets/cover-houlai-album.jpg',tag:'传唱经典',acapella:true},
  1:{title:'江南',artist:'林俊杰',cover:'assets/cover-jiangnan-album.jpg',tag:'华语金曲',acapella:true},
  3:{title:'小幸运',artist:'田馥甄',cover:'assets/cover-amber.svg',tag:'青春回忆',acapella:true},
  4:{title:'晴天',artist:'周杰伦',cover:'assets/cover-coast.svg',tag:'校园回忆',acapella:true},
  5:{title:'遇见',artist:'孙燕姿',cover:'assets/cover-night.svg',tag:'温柔情歌',acapella:true}
});
let acapellaMode=false;


const noteNames=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
function buffer(data,rate=sampleRate){let b=audio().createBuffer(1,data.length,rate);b.copyToChannel(data,0);return b}
function pack(data,rate){let a=new ArrayBuffer(44+data.length*2),v=new DataView(a);const str=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));str(0,'RIFF');v.setUint32(4,a.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,data.length*2,true);for(let i=0;i<data.length;i++)v.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,data[i]))*32767),true);return new Blob([a],{type:'audio/wav'})}
async function mono(blob){const b=await audio().decodeAudioData(await blob.arrayBuffer());if(b.duration>MAX)throw Error(`请选择不超过 ${MAX} 秒的音频。`);if(b.duration<.5)throw Error('音频不足半秒。');let off=new OfflineAudioContext(1,Math.ceil(b.duration*sampleRate),sampleRate),s=off.createBufferSource();s.buffer=b;s.connect(off.destination);s.start();return off.startRendering()}

function sample(){const d=new Float32Array(sampleRate*10);const notes=[[60,62,64,67],[64,67,69,67],[64,67,69,67]];for(let k=0;k<12;k++){let start=(.25+k*.75+Math.floor(k/4)*.25),f=440*2**((notes[Math.floor(k/4)][k%4]-69)/12);let phase=0;for(let j=0;j<.66*sampleRate;j++){let t=j/sampleRate,idx=Math.round(start*sampleRate)+j;phase+=2*Math.PI*f*(1+.003*Math.sin(35*t))/sampleRate;let env=Math.min(1,t/.05,(.66-t)/.1);d[idx]=env*(.23*Math.sin(phase)+.11*Math.sin(2*phase)+.06*Math.sin(3*phase)+.027*Math.sin(5*phase))}}return buffer(d)}

const CAPTURE_WORKLET = `class StudioCapture extends AudioWorkletProcessor {
 constructor(){super();this.buf=new Float32Array(4096);this.used=0;this.at=0;this.done=false;this.port.onmessage=()=>{this.flush();this.done=true;this.port.postMessage({end:true})}}
 flush(){if(!this.used)return;const x=this.buf.slice(0,this.used);this.port.postMessage({at:this.at,x},[x.buffer]);this.used=0}
 process(inputs){if(this.done)return false;const x=inputs[0]?.[0];if(!x){this.flush();return true}for(let i=0;i<x.length;){if(!this.used)this.at=currentFrame+i;const n=Math.min(x.length-i,this.buf.length-this.used);this.buf.set(x.subarray(i,i+n),this.used);i+=n;this.used+=n;if(this.used===this.buf.length)this.flush()}return true}
}
registerProcessor('studio-capture', StudioCapture);`;
let workletReady,rawVoice=null,processedVoice=null,engineJob=null;
async function mic(){if(!navigator.mediaDevices?.getUserMedia)throw Error('请用 Chrome 打开，或运行源码包里的本机启动器。');return navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1},echoCancellation:false,noiseSuppression:false,autoGainControl:false}})}
async function capture(stream){
 const a=audio();if(a.audioWorklet&&location.protocol!=='file:'){try{
 workletReady??=(async()=>{const url=URL.createObjectURL(new Blob([CAPTURE_WORKLET],{type:'application/javascript'}));try{await a.audioWorklet.addModule(url)}finally{URL.revokeObjectURL(url)}})();await workletReady;
 const source=a.createMediaStreamSource(stream),node=new AudioWorkletNode(a,'studio-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:'explicit'}),silent=a.createGain();silent.gain.value=0;source.connect(node).connect(silent).connect(a.destination);
 const blocks=[];let resolve,stopPending=false,latest=0,finish;
 const done=new Promise(ok=>resolve=ok);let timer;
 const cleanup=()=>{clearTimeout(timer);source.disconnect();node.disconnect();silent.disconnect();node.port.close()};
 finish=()=>{cleanup();resolve(blocks)};
 node.port.onmessage=({data})=>{if(data.end){finish();return}if(data.x){blocks.push(data);latest=data.at+data.x.length}};
 return {kind:'pcm',begin:()=>latest,rate:a.sampleRate,stop:()=>{if(!stopPending){stopPending=true;node.port.postMessage('stop');timer=setTimeout(finish,750)}return done}};
 }catch(e){console.warn('PCM capture unavailable',e);workletReady=undefined}}
 if(a.createScriptProcessor){
  const source=a.createMediaStreamSource(stream),node=a.createScriptProcessor(1024,1,1),silent=a.createGain(),blocks=[];silent.gain.value=0;source.connect(node).connect(silent).connect(a.destination);
  let stopAt=null,next=null,timer,doneResolve,finished=false;const done=new Promise(ok=>doneResolve=ok);
  function end(){if(finished)return;finished=true;clearTimeout(timer);node.onaudioprocess=null;source.disconnect();node.disconnect();silent.disconnect();doneResolve(blocks)}
  node.onaudioprocess=e=>{const x=e.inputBuffer.getChannelData(0).slice(),now=Math.round(e.playbackTime*a.sampleRate)-x.length;let at=next??now;if(Math.abs(now-at)>x.length*2)at=now;blocks.push({at,x});next=at+x.length;if(stopAt!==null&&next>=stopAt)end()};
  return {kind:'pcm',rate:a.sampleRate,stop:(when=a.currentTime)=>{stopAt=Math.round(when*a.sampleRate);if(next!==null&&next>=stopAt)end();else timer=setTimeout(end,500);return done}};
 }
 const r=new MediaRecorder(stream,{audioBitsPerSecond:192000}),chunks=[];
 const done=new Promise((ok,no)=>{r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};r.onerror=e=>no(e.error);r.onstop=()=>ok(new Blob(chunks,{type:r.mimeType}))});r.start(150);const started=a.currentTime;
 return {kind:'codec',started,stop:()=>{if(r.state==='recording')r.stop();return done}};
}
function buildPcm(blocks,begin,end,rate){const last=Math.min(end,blocks.length?blocks.at(-1).at+blocks.at(-1).x.length:begin),len=Math.max(0,last-begin);if(len<rate*.45)throw Error('这一段没有录到足够的人声，请检查麦克风再试。');const out=audio().createBuffer(1,len,rate),x=out.getChannelData(0);let count=0;for(const b of blocks){const from=Math.max(begin,b.at),to=Math.min(last,b.at+b.x.length);if(to>from){x.set(b.x.subarray(from-b.at,to-b.at),from-begin);count+=to-from}}return {out,missing:len-count,cut:end-last}}
function resampleVoice(b){if(b.sampleRate===sampleRate)return Promise.resolve(b);const out=new OfflineAudioContext(1,Math.ceil(b.duration*sampleRate),sampleRate),s=out.createBufferSource();s.buffer=b;s.connect(out.destination);s.start();return out.startRendering()}
function levelCheck(b){const x=b.getChannelData(0);let peak=0,clip=0,p=0,tail=0;for(let i=0;i<x.length;i++){const v=x[i];peak=Math.max(peak,Math.abs(v));if(Math.abs(v)>=.985)clip++;p+=v*v;if(i>=x.length-b.sampleRate*1.2)tail+=v*v}return {peak,clip,rms:Math.sqrt(p/x.length),tail:Math.sqrt(tail/Math.min(x.length,b.sampleRate*1.2))}}
function packWav(b){const channels=b.numberOfChannels,n=b.length,data=new ArrayBuffer(44+n*channels*2),v=new DataView(data),write=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};write(0,'RIFF');v.setUint32(4,data.byteLength-8,true);write(8,'WAVE');write(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,b.sampleRate,true);v.setUint32(28,b.sampleRate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);write(36,'data');v.setUint32(40,data.byteLength-44,true);const ch=Array.from({length:channels},(_,i)=>b.getChannelData(i));for(let i=0,k=44;i<n;i++)for(const x of ch){v.setInt16(k,Math.round(clamp(x[i],-1,1)*32767),true);k+=2}return new Blob([data],{type:'audio/wav'})}
function safetyBus(ctx){const s=ctx.createWaveShaper();s.curve=Float32Array.from({length:16385},(_,i)=>{const a=(i-8192)/8192,x=Math.abs(a);return Math.sign(a)*(x<=.82?x:.82+.16*Math.tanh((x-.82)/.16))});s.connect(ctx.destination);return s}
let masterBus;
function outputBus(){return masterBus??=safetyBus(audio())}

async function modelShift(input,signal=engineJob.signal){
 const response=await fetch('/api/harmonize',{method:'POST',body:pack(input,sampleRate),signal:AbortSignal.any([signal,AbortSignal.timeout(240000)])});signal.throwIfAborted();
 if(!response.ok)throw Error((await response.text()).slice(0,300)||'模型服务不可用');
 const result=await response.json();signal.throwIfAborted();if(!Array.isArray(result.tracks)||!result.tracks.length)throw Error('模型没有返回独立音轨。');
 const tracks=[];
 for(const t of result.tracks){
  signal.throwIfAborted();
  try{
   const bytes=Uint8Array.from(atob(t.audio),c=>c.charCodeAt(0)),original=await audio().decodeAudioData(bytes.buffer);signal.throwIfAborted();
   const off=new OfflineAudioContext(1,input.length,sampleRate),s=off.createBufferSource();s.buffer=original;s.connect(off.destination);s.start();
   const data=(await off.startRendering()).getChannelData(0);signal.throwIfAborted();tracks.push({id:t.id,label:t.label,data,on:true});
  }catch(e){signal.throwIfAborted();console.warn('Could not decode harmony stem',t.id,e)}
 }
 if(!tracks.length)throw Error('模型返回的音轨无法解码。');return {tracks,expected:result.expected||result.tracks.length};
}
function engineOptions(){
 const key=$('harmonyKey').value;
 return {sampleRate,denoise:$('gentleNoise').checked,formantPreserve:$('preserveFormants').checked,humanize:$('harmonyFeel')?.value||'natural',
  voices:[...document.querySelectorAll('[name="harmonyVoice"]:checked')].map(e=>e.value),
  key:key==='auto'?undefined:{root:Number(key),mode:$('harmonyMode').value},chordText:$('harmonyChords').value,takeStart};
}
function engineProgress({stage,progress}){set('genInfo',`${stage} · ${Math.round(progress*100)}%`)}
function localTracks(input){return window.StudioAudioEngine.run(input,{...engineOptions(),operation:'generate',signal:engineJob.signal,onProgress:engineProgress})}
function leadVoice(){return processedVoice||rawVoice||ref}
function resetVoiceEngine(){engineJob?.abort();engineJob=null;processedVoice=null;set('engineSummary','')}
function invalidateVoiceSettings(){
 if(generating)return;halt(false);resetVoiceEngine();arranged=[];activeStems=[];harm=null;resetMixExport();set('genInfo','设置已更新，重新生成就能听到。');render();
}
function syncVoiceSettings(locked){
 const external=$('mode').value==='model';
 $('harmonyVoices').disabled=locked||external;
 for(const id of ['preserveFormants','harmonyKey','harmonyChords'])$(id).disabled=locked||external;
 $('gentleNoise').disabled=locked;$('harmonyMode').disabled=locked||external||$('harmonyKey').value==='auto';
 $('listenRaw').disabled=locked||!ref;$('listenClean').disabled=locked||!ref;
 $('listenRaw').textContent=player?.mode==='voice'?'暂停原声':'听原声';$('listenClean').textContent=player?.mode==='clean'?'暂停试听':'听处理后';
 $('cancelEngine').hidden=!generating;$('externalEngineNote').hidden=!external;
 const errors=external?[]:window.StudioHarmonyRules.parseChords($('harmonyChords').value).errors;
 set('chordError',errors.join(' '),!!errors.length);$('harmonyChords').setAttribute('aria-invalid',String(!!errors.length));
 const noVoice=!external&&!document.querySelector('[name="harmonyVoice"]:checked');
 if(errors.length||noVoice)$('generate').disabled=true;
 if(noVoice)set('selectionNext','选一个声部，就能陪你唱。');
 document.querySelector('[data-mode="clean"]').disabled=locked||!processedVoice;
}
for(const e of document.querySelectorAll('.voice-settings input,.voice-settings select,.voice-settings textarea'))e.addEventListener('input',invalidateVoiceSettings);
$('mode').addEventListener('change',invalidateVoiceSettings);
$('cancelEngine').onclick=()=>engineJob?.abort();
$('listenRaw').onclick=()=>{if(player?.mode==='voice')halt();else playAt('voice',takeStart)};
$('listenClean').onclick=async()=>{
 if(!ref||generating)return;if(player?.mode==='clean'){halt();return}
 const ver=session;
 if(!processedVoice){
  generating=true;engineJob=new AbortController();halt(false);render();
  try{const result=await window.StudioAudioEngine.run(ref.getChannelData(0),{...engineOptions(),operation:'denoise',signal:engineJob.signal,onProgress:engineProgress});if(ver!==session)return;processedVoice=buffer(result.voice);set('genInfo',$('gentleNoise').checked?'轻度降噪已准备好。':'降噪已关闭，听到的是未降噪人声。')}
  catch(e){set('genInfo',e.name==='AbortError'?'已取消，原声还在。':e.message,e.name!=='AbortError');return}
  finally{generating=false;engineJob=null;render()}
 }
 if(ver===session)await playAt('clean',takeStart);
};

function limit(a){let peak=.93;for(let v of a)peak=Math.max(Math.abs(v),peak);if(peak>.93)for(let i=0;i<a.length;i++)a[i]*=.93/peak;return a}

function download(blob,name){let a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
const current=()=>player?clamp(player.from+Math.max(0,ac.currentTime-player.when),0,bed.duration):position;
const words=()=>phrases.flatMap(p=>p.words);
function heightBars(node,b,count){node.replaceChildren();if(!b)return [];const x=b.getChannelData(0),bars=[];for(let i=0;i<count;i++){let m=0,lo=Math.floor(i*x.length/count),hi=Math.floor((i+1)*x.length/count),hop=Math.max(1,Math.floor((hi-lo)/1100));for(let j=lo;j<hi;j+=hop)m=Math.max(m,Math.abs(x[j]));const el=document.createElement('i');el.style.setProperty('--w',`${clamp(m*145,7,100)}%`);bars.push(el);node.append(el)}return bars}
function clock(t){if(!bed)return;if(recording){const left=Math.max(0,Math.ceil(recording.limit-t));$('recRemaining').textContent=` · 剩余 ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`}else $('recRemaining').textContent='';$('startPoint').textContent=time(step===1&&recording?recording.start:t);$('clock').textContent=`${time(t)} / ${time(bed.duration)}`;if(!scrubbing)$('seek').value=t;const n=Math.floor(t/bed.duration*wave.length);wave.forEach((b,i)=>b.classList.toggle('done',i<n));if(step>=3)score(t);if(step===1)updateRecordLyrics(t);drawFlowWave(t);paintMarks(t);portrait(t)}
function render(){
 const locked=busy||!!recording||generating;
 for(const b of arrNode){const n=+b.dataset.go;b.disabled=locked||n===1&&!bed||n===2&&!ref||n>=3&&!arranged.length;if(n===step)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current')}
 for(const id of ['sample','backFile','homeImport','homeFeatured','welcomeDemo','freeSing','openLibrary','openRecordings','learnHarmony'])if($(id))$(id).disabled=locked;
 document.querySelectorAll('[data-album]').forEach(b=>b.disabled=locked);$('featured').disabled=locked||!(builtInSongs[albumIndex]||acapellaSongs[albumIndex]);
 $('record').disabled=!bed||busy||generating||recording?.stopping;$('recordText').textContent=recording?'停止录音':requestingMic?'等待麦克风授权…':'开始录音';
 $('holdMark').disabled=!recording||!!recording.stopping;$('useTake').hidden=!ref;$('useTake').disabled=locked;$('exampleTake').hidden=!!recording||!!ref;$('exampleTake').disabled=locked;$('seek').disabled=!bed||locked;
 for(const id of ['play','jumpBack','jumpAhead'])$(id).disabled=!bed||locked;
 for(const id of ['mode','wholeHarmony','partialHarmony','lyricsFile','lyricsText','lyricsApply','lyricsFileEdit','lyricsTextEdit','lyricsApplyEdit'])$(id).disabled=locked;
 syncHarmonySelection(locked);syncVoiceSettings(locked);
 $('getLrc').disabled=locked||!phrases.length;
 $('play').hidden=step===1;set('recordingTip',recording?(acapellaMode?' · 正在清唱录音':' · 正在跟伴奏录音，停止后可重新定位'):'');
 $('play').textContent=player?'Ⅱ 暂停':step===1||activeMode()==='bed'?'▶ 播放伴奏':step===4&&liveMix?'▶ 开始自己唱':activeMode()==='harmony'?'▶ 播放和声':activeMode()==='voice'?'▶ 听听原声':activeMode()==='clean'?'▶ 听处理后':'▶ 播放混音';
 if(bed&&ref){$('takeBand').hidden=false;$('takeBand').style.left=`${100*takeStart/bed.duration}%`;$('takeBand').style.width=`${100*ref.duration/bed.duration}%`;set('takeRange',`录音 ${time(takeStart)}–${time(takeStart+ref.duration)}`)}else{$('takeBand').hidden=true;set('takeRange','')}
 syncRecordRoom();portrait();
 window.dispatchEvent(new CustomEvent('studio:state',{detail:{step,busy,acapella:acapellaMode,recording:!!recording,stopping:!!recording?.stopping,requestingMic,generating,hasTake:!!ref,canGenerate:!$('generate').disabled,partial:!selectAllClip}}));
}
function halt(update=true){playEpoch++;if(player){position=current();let p=player;player=null;cancelAnimationFrame(frame);for(const s of p.nodes)try{s.stop()}catch{}}if(update){clock(position);render()}}
function quietPhrase(){if(phraseNode){try{phraseNode.stop()}catch{}phraseNode=null}}
function navigate(n,{keep=false}={}){halt(false);quietPhrase();document.documentElement.style.setProperty('--dir',(n===-1||n>=step?'9px':'-9px'));step=n;if(n===-1)set('backInfo','');document.body.dataset.page=n;scrubbing=false;resumeAfterSeek=false;document.querySelector('.journey').hidden=n===0;for(const x of document.querySelectorAll('.panel'))x.hidden=x.id!==`step${n}`;$('transport').hidden=![1,3,4].includes(n);if(!$('transport').hidden)$('dock'+n).append($('transport'));if(n===3){if(!keep)position=clamp(takeStart-.55,0,bed.duration);previewMode='mix';document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode==='mix')));drawScore()}if(n===4){drawScore();drawMixer()}scoreIndex=-1;clock(position);render();window.scrollTo(0,0);$('step'+n).focus({preventScroll:true});window.dispatchEvent(new CustomEvent('studio:navigate',{detail:{step:n}}))}
for(const b of arrNode)b.onclick=()=>navigate(+b.dataset.go);
function source(b,when,off,duration,gain,nodes){if(!b||!Number.isFinite(off)||off>=b.duration||duration<.005)return;const s=ac.createBufferSource(),v=ac.createGain();s.buffer=b;v.gain.value=gain;s.connect(v).connect(outputBus());s.start(when,off,Math.min(b.duration-off,duration));nodes.push(s);s.mixGain=v;return s}
function insertClip(buffer,seek,clockTime,gain,nodes){if(!buffer)return;const rel=seek-takeStart,offset=clamp(rel,0,buffer.duration),wait=Math.max(0,-rel);if(offset<buffer.duration)return source(buffer,clockTime+wait,offset,Math.min(buffer.duration-offset,bed.duration-seek-wait),gain,nodes)}
async function playAt(mode,point=position,explicitClock=null){
 if(!bed)return;halt(false);const request=playEpoch;quietPhrase();await audio().resume();if(request!==playEpoch)return;
 const solo=['voice','clean'].includes(mode),lead=mode==='voice'?(rawVoice||ref):leadVoice();
 const where=point>=bed.duration-.005&&mode!=='record'?0:clamp(point,0,bed.duration);
 if(solo&&lead&&(where<takeStart||where>=takeStart+lead.duration-.005))return playAt(mode,takeStart);
 position=where;const when=explicitClock??ac.currentTime+.055,nodes=[],gains=new Map(),headroom=['mix','live','harmony'].includes(mode)?.68:1;
 const main=['harmony','voice','clean'].includes(mode)?null:source(bed,when,where,bed.duration-where,volume('bed')*headroom,nodes);withTrack('bed',main,gains);
 if(solo||mode==='mix')withTrack('voice',insertClip(lead,where,when,solo?1:volume('voice')*headroom,nodes),gains);
 if(['mix','live','harmony'].includes(mode))for(const t of activeStems)withTrack(t.id,insertClip(t.masked,where,when,volume(t.id)*headroom,nodes),gains);
 const p={from:where,when,nodes,mode,main,gains,headroom};player=p;
 const tick=()=>{if(player!==p)return;const t=current();clock(t);if(recording&&t>=recording.limit){stopRecord('limit');return}if(!recording&&t>=(solo?Math.min(bed.duration,takeStart+lead.duration):bed.duration)-.005){halt();return}frame=requestAnimationFrame(tick)};tick();render();
}
function activeMode(){return step===1?'bed':step===4?(liveMix?'live':'mix'):previewMode}
$('play').onclick=()=>player?halt():playAt(activeMode());$('jumpBack').onclick=()=>seekTo(current()-5);$('jumpAhead').onclick=()=>seekTo(current()+5);
async function seekTo(v){const mode=player?.mode;halt(false);position=clamp(v,0,bed.duration);clock(position);render();if(mode&&position<bed.duration-.02)await playAt(mode,position)}
$('seek').oninput=e=>{if(!scrubbing){resumeAfterSeek=!!player;scrubbing=true;halt(false)}position=clamp(+e.target.value,0,bed.duration);clock(position);render()};
$('seek').onchange=()=>{scrubbing=false;if(resumeAfterSeek&&position<bed.duration-.02)playAt(activeMode(),position);resumeAfterSeek=false;clock(position)};
$('fromZero').onclick=()=>playAt(activeMode(),0);$('fromTake').onclick=()=>seekTo(takeStart);
for(const e of document.querySelectorAll('[data-mode]'))e.onclick=()=>{previewMode=e.dataset.mode;for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b===e));playAt(previewMode,current())};
function newBed(b,name,preset=null,lyrics=''){
 resetMixExport();resetVoiceEngine();$('harmonyChords').value='';$('harmonyKey').value='auto';halt(false);quietPhrase();session++;rawVoice=null;lyricRef=[];lyricName='';
 for(const id of ['lyricsStatus','lyricsStatusEdit','lyricsText','lyricsTextEdit']){const e=$(id);if(e.tagName==='TEXTAREA')e.value='';else set(id,'')}
 ranges=[];held=null;selectAllClip=false;hearingWindows=[];activeStems=[];faders.clear();example=false;bed=b;songName=name;position=0;
 set('markStatus','想加和声时按住标记。也可以录完再选。');$('holdMark').setAttribute('aria-pressed','false');ref=harm=null;arranged=[];phrases=[];set('genInfo','');pitchCache=null;scrubbing=false;acapellaMode=!!preset?.acapella;
 $('seek').max=b.duration;wave=heightBars($('songWave'),b,84);set('songLabel',name);set('recordSongTitle',name);
 $('recordCover').src=preset?.cover||(name==='随便唱唱'?'assets/microphone.svg':'assets/music-file.svg');
 set('recordArtist',preset?`${preset.artist} · ${acapellaMode?'清唱模式 · 无伴奏':'内置伴奏'}`:'当前歌曲 · 已载入伴奏');
 set('recordTimelineTitle',acapellaMode?'清唱时间轴':'伴奏时间轴');
 buildFlowEnvelope();if(preset&&lyrics)loadLyrics(lyrics,`内置歌词 · ${preset.title}`);else buildRecordLyrics();
 set('backInfo',`${time(b.duration)} · 拖动后可先试听`);set('recInfo',preset?.lyricsNote||'');clock(0);render();
}
function startAcapella(index=null){
 if(busy||recording||generating)return false;
 const song=index===null?{title:'随便唱唱',artist:'随心清唱',cover:'assets/microphone.svg',acapella:true}:acapellaSongs[index];
 if(!song)return false;
 if(ref&&!confirm('开始新的清唱会替换当前片段，已保存的录音会保留。继续吗？'))return false;
 const silence=audio().createBuffer(1,MAX*sampleRate,sampleRate);
 newBed(silence,song.title,song);navigate(1);
 set('recInfo','清唱模式：没有伴奏和内置歌词。点「开始录音」，唱你记得的旋律；录完可以给整段加和声，也可导入 LRC 选字词。');
 return true;
}
async function loadBackingFile(f){const input=$('backFile');if(!f||busy||recording||generating)return;if(ref&&!confirm('更换伴奏会清空当前录音和选择。继续吗？')){input.value='';return}busy=true;halt();set('backInfo','正在准备伴奏…');set('homeStatus','正在读取伴奏，准备好就带你进录音室…');render();try{if(f.size>55_000_000)throw Error('伴奏最大 55 MB。');let a;try{a=await audio().decodeAudioData(await f.arrayBuffer())}catch{if(!canDecode)throw Error('浏览器无法解码这个文件。请换 MP3 / WAV，或用带 FFmpeg 的本机服务。');const r=await fetch('/api/decode-backing',{method:'POST',body:f,headers:{'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(75000)});if(!r.ok)throw Error(await r.text());a=await audio().decodeAudioData(await r.arrayBuffer())}if(a.duration<.7||a.duration>900)throw Error('支持 0.7 秒至 15 分钟的伴奏。');newBed(a,f.name);navigate(1)}catch(err){set('backInfo',err.message,true);set('homeStatus',err.message,true)}finally{busy=false;input.value='';render()}}
$('backFile').onchange=e=>loadBackingFile(e.target.files[0]);
document.querySelector('label[for=backFile]').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('backFile').click()}};
function demoBed(){const out=new Float32Array(sampleRate*24);for(let j=0;j<32;j++){const start=Math.round(j*.75*sampleRate),notes=[48,52,55,60],m=notes[j%4],f=440*2**((m-69)/12);for(let i=0;i<sampleRate*.55&&start+i<out.length;i++){const t=i/sampleRate,y=Math.sin(2*Math.PI*f*t)*.10+Math.sin(4*Math.PI*f*t)*.025;out[start+i]+=y*Math.min(1,t/.025,(.55-t)/.04)*Math.exp(-t*3)}}return buffer(out)}
$('sample').onclick=()=>{if(ref&&!confirm('载入练习曲会替换当前录音。继续吗？'))return;newBed(demoBed(),'星光练习曲');example=true;navigate(1)};
function useSample(){newBed(demoBed(),'《星光》· 免麦克风示例');example=true;setTake(sample(),sampleAt,['星光落在窗外','让我轻轻唱吧','我们一起回家']);set('takeQuality','这是预录示例，没有使用你的麦克风。');navigate(2);compileMask()}
$('exampleTake').onclick=useSample;
$('useTake').onclick=()=>navigate(2);
$('record').onclick=async()=>{
 if(recording){stopRecord();return}if(!bed||busy)return;if(ref&&!confirm('重新录音会替换当前片段与选择。继续吗？'))return;
 const start=current();halt();if(start>bed.duration-.55){set('recInfo','当前位置离结尾太近，请往前拖一点。',true);return}
 busy=true;render();let stream;
 try{requestingMic=true;micMeter?.setState('permission');render();await audio().resume();stream=await mic();requestingMic=false;micGranted=true;
 const recCapture=await capture(stream), a=audio(), t0=Math.ceil((a.currentTime+.19)*a.sampleRate)/a.sampleRate;
 ranges=[];held=null;$('holdMark').setAttribute('aria-pressed','false');set('markStatus','唱到想加和声的地方，按住标记；松开结束。');selectAllClip=false;recording={id:globalThis.crypto?.randomUUID?.()||('take-'+Date.now()+'-'+Math.random().toString(36).slice(2)),startedAt:Date.now()+Math.round((t0-a.currentTime)*1000),capture:recCapture,clock:t0,stream,start,limit:Math.min(bed.duration,start+MAX)};
 const rec=recording;micMeter?.start(a,stream);rec.timeout=setTimeout(()=>stopRecord('limit'),Math.ceil((rec.limit-start+t0-a.currentTime+.10)*1000));
 stream.getAudioTracks().forEach(t=>t.addEventListener('ended',()=>{if(recording===rec)stopRecord('device')},{once:true}));
 set('recInfo',`正在录音 · ${recCapture.kind==='pcm'?'原始 PCM':'兼容录音'} · 最长 ${MAX} 秒`);set('takeQuality','');await playAt('record',start,t0);busy=false;render();
 }catch(e){micMeter?.stop('unavailable');clearTimeout(recording?.timeout);if(recording?.capture)void recording.capture.stop().catch(()=>{});stream?.getTracks().forEach(t=>t.stop());requestingMic=false;micGranted=false;recording=null;busy=false;set('recInfo',e.name==='NotAllowedError'?'未允许麦克风，伴奏没有开始。可在浏览器地址栏允许后重试，或点下方「用示例继续」。':e.message,true);render()}};
async function stopRecord(reason='manual'){const rec=recording;if(!rec||rec.stopping)return;const last=current();markFinish(last);rec.stopping=true;micMeter?.stop();render();const desired=clamp(audio().currentTime-rec.clock,0,rec.limit-rec.start);clearTimeout(rec.timeout);halt(false);
 try{const result=await rec.capture.stop(rec.clock+desired);let original,missing=0,cut=0;
 if(rec.capture.kind==='pcm'){const rate=rec.capture.rate,startFrame=Math.round(rec.clock*rate),end=startFrame+Math.round(desired*rate),built=buildPcm(result,startFrame,end,rate);original=built.out;missing=built.missing/rate;cut=built.cut/rate}
 else{const raw=await audio().decodeAudioData(await result.arrayBuffer()),lead=Math.max(0,rec.clock-rec.capture.started),len=Math.min(desired,raw.duration-lead);if(len<.45)throw Error('这一段太短或录音没有成功，请重试。');const off=new OfflineAudioContext(1,Math.floor(len*raw.sampleRate),raw.sampleRate),s=off.createBufferSource();s.buffer=raw;s.connect(off.destination);s.start(0,lead,len);original=await off.startRendering();cut=desired-len;}
 rec.stream.getTracks().forEach(t=>t.stop());
 setTake(await resampleVoice(original),rec.start,undefined,original);
 void Promise.resolve().then(()=>window.HarmonyDiary?.record({id:rec.id,title:songName,duration:original.duration,at:rec.startedAt,blob:packWav(original),demo:false})).catch(err=>console.warn('Recording journal unavailable:',err.name));ranges=ranges.map(([a,b])=>[Math.min(a,original.duration),Math.min(b,original.duration)]).filter(([a,b])=>b-a>=.045);
 const q=levelCheck(original),max=rec.limit-rec.start,why=reason==='device'?'麦克风断开，已保留收到的部分。':reason==='limit'?(max>=MAX-.04?`达到 ${MAX} 秒录音上限。`:'伴奏已播到结尾。'):'';
 const note=missing>.08||cut>.08?'检测到麦克风数据有缺口或提前结束。':q.clip>=8?'检测到输入音量过高；请调低麦克风输入。':q.rms<.0025?'录音电平很低，请检查麦克风。':q.tail<.001?'最后一秒的输入很轻，可独听确认尾句。':'';
 const text=`录音 ${time(rec.start)}–${time(rec.start+original.duration)}。${why}${note}`;set('recInfo',text,!!note);set('takeQuality',text,!!note);
 recording=null;compileMask();navigate(2)
 }catch(e){set('recInfo',e.message,true)}finally{micMeter?.stop();rec.stream.getTracks().forEach(t=>t.stop());recording=null;render()}}

function asciiWord(t){return !/\p{Script=Han}/u.test(t)}
function setTake(b,start,demo,original=b){
 resetMixExport();resetVoiceEngine();rawVoice=original;session++;ref=b;recordedAt=takeStart=start;pitchCache=null;arranged=[];activeStems=[];harm=null;usedModel=false;selectAllClip=true;
 if(demo){const at=[.25,3.5,6.75];lyricRef=demo.map((text,i)=>({at:start+at[i],text,tokens:[text]}));lyricRef.push({at:start+9.68,text:'',tokens:[]});lyricName='示例 LRC';buildRecordLyrics()}
 rebuildHarmonyLyrics(false,true);
}
function rebuildHarmonyLyrics(preserve=true,applyMarks=false){
 if(!ref)return;
 const previous=preserve?phrases:[];
 phrases=window.StudioHarmonyLyrics.forTakeTokens(lyricRef,takeStart,ref.duration,bed?.duration);
 for(const p of phrases){const old=previous.find(old=>old.at===p.at&&old.text===p.text);for(const [i,w] of p.words.entries()){const prior=old?.words[i];if(prior?.t===w.t&&prior.timing==='manual'){w.a=prior.a;w.b=prior.b;w.timing='manual';w.available=prior.available}w.on=w.available&&(!!prior?.on||applyMarks&&ranges.some(([a,b])=>Math.min(b,w.b)>Math.max(a,w.a)))}}
 if(applyMarks&&words().some(w=>w.on))selectAllClip=false;
 renderPhrases();compileMask();
}
async function generate(){
 if(!ref||generating||(!selectAllClip&&!words().some(w=>w.on)))return;
 const ver=session;generating=true;engineJob=new AbortController();halt(false);render();set('genInfo','正在准备你的声音…');
 try{
  const model=$('mode').value==='model';let result;
  if(model){
   const clean=await window.StudioAudioEngine.run(ref.getChannelData(0),{...engineOptions(),operation:'denoise',signal:engineJob.signal,onProgress:engineProgress});
   set('genInfo','外部模型正在配唱…');result=await modelShift(clean.voice);result.voice=clean.voice;
  }else result=await localTracks(ref.getChannelData(0));
  if(ver!==session||engineJob.signal.aborted)return false;
  processedVoice=buffer(result.voice);arranged=result.tracks;usedModel=model;
  const summary=`${arranged.length} 条和声 · ${model?'外部模型':result.keyLabel||'按调性配唱'}${$('gentleNoise').checked?' · 轻度降噪':''}${!model&&$('preserveFormants').checked?' · 共振峰保护':''}`;
  set('genInfo',summary);set('engineSummary',summary+(result.warnings?.length?'。'+result.warnings.join(' '):''));compileMask();return true;
 }catch(e){set('genInfo',e.name==='AbortError'?'已取消，原声和选段都还在。':e.message,e.name!=='AbortError');return false}
 finally{generating=false;engineJob=null;render()}
}
$('generate').onclick=async()=>{if(await generate())navigate(3)};
let focusedHarmonyWord=null,wordAnchor=null,wordRangeMode=false;
function syncHarmonySelection(locked=false){
 const chosen=words().filter(w=>w.on).length;
 $('wholeHarmony').setAttribute('aria-pressed',String(selectAllClip));$('partialHarmony').setAttribute('aria-pressed',String(!selectAllClip));
 $('partialHarmonyPanel').hidden=selectAllClip;$('wholeHarmonySummary').hidden=!selectAllClip;
 set('wholeHarmonySummary',ref?`小满会陪你唱完这次录下的 ${time(ref.duration)}。只处理已录下的部分。`:'录好一段，就能听见我们的和声。');
 set('selectedLineCount',`已选 ${chosen} 个字 / 词`);$('noWords').disabled=locked||!chosen;
 for(const b of $('phrases').querySelectorAll('[data-word-index]')){const w=words()[+b.dataset.wordIndex];b.disabled=locked||!w.available;b.setAttribute('aria-pressed',String(w.on));b.classList.toggle('word-focused',w===focusedHarmonyWord)}
 for(const b of $('phrases').querySelectorAll('[data-line-index]')){const p=phrases[+b.dataset.lineIndex],all=p.words.filter(w=>w.available);b.disabled=locked||!all.length;b.setAttribute('aria-pressed',String(all.length>0&&all.every(w=>w.on)))}
 $('rangeWords').disabled=locked;$('rangeWords').setAttribute('aria-pressed',String(wordRangeMode));
 for(const id of ['wordStart','wordEnd','applyWordTiming','previewWord','resetWordTiming'])$(id).disabled=locked||!focusedHarmonyWord;
 const hasChoice=selectAllClip||chosen>0;$('generate').disabled=!ref||locked||!hasChoice;
 const next=generating?'小满正在准备和声…':selectAllClip?'用你的原声，陪你唱这一段。':chosen?'点亮的字词，让小满轻轻加入。':phrases.length?'点一个字、一个词，也可以连选一段。':'导入带时间戳的 LRC，就能选字词。';
 if($('selectionNext').textContent!==next)set('selectionNext',next);
}
function focusHarmonyWord(w){
 focusedHarmonyWord=w;$('wordTimingEditor').hidden=!w;if(!w)return;
 set('focusedWord',`「${w.t}」 · ${w.timing==='manual'?'已校准':w.timing==='lrc'?'逐字时间':'时间估算'}`);
 $('wordStart').value=w.a.toFixed(2);$('wordEnd').value=w.b.toFixed(2);$('wordStart').max=$('wordEnd').max=ref.duration.toFixed(2);
 set('wordTimingStatus',`录音内的秒数 · 对应歌曲 ${time(takeStart+w.a)}–${time(takeStart+w.b)}`);
}
function chooseHarmonyWord(index,event){
 if(busy||recording||generating)return;quietPhrase();const all=words(),w=all[index];if(!w?.available)return;
 if((wordRangeMode||event.shiftKey)&&wordAnchor!==null){window.StudioHarmonyLyrics.selectTokens(phrases,wordAnchor,index,true);wordAnchor=null;wordRangeMode=false;set('wordRangeHint','已连选。再点一次可以取消某个字词。')}
 else if(wordRangeMode){wordAnchor=index;w.on=true;set('wordRangeHint','再点最后一个字 / 词，选中中间这一段。')}
 else{w.on=!w.on;wordAnchor=index;set('wordRangeHint','点字词可多选；Shift + 点击可连选。')}
 focusHarmonyWord(w);compileMask();
}
function renderPhrases(){
 const root=$('phrases');root.replaceChildren();focusedHarmonyWord=null;wordAnchor=null;wordRangeMode=false;$('wordTimingEditor').hidden=true;
 set('harmonyLyricSource',phrases.length?`${lyricName||'LRC 原词'} · ${time(takeStart)}–${time(takeStart+ref.duration)}`:'这次录音对应的原词');
 set('wordRangeHint','点字词可多选；Shift + 点击可连选。');
 const estimated=words().some(w=>w.timing==='estimated');
 set('wordTimingNotice',estimated?'这份 LRC 只有整句时间，字词先按句内均分估算。拖长音或有停顿时，请试听并微调。':'按逐字 LRC 时间选择；也可以试听后微调。');
 if(!phrases.length){
  const empty=document.createElement('div');empty.className='lyrics-empty';const title=document.createElement('p'),hint=document.createElement('small');
  title.textContent='这段录音还没有对应的原词。';hint.textContent='导入匹配的 LRC，或选择整首和声。';
  const action=document.createElement('button');action.type='button';action.className='secondary';action.textContent='导入 LRC';action.onclick=()=>{const details=$('step2').querySelector('.lyric-import');details.open=true;$('lyricsFileEdit').focus({preventScroll:true});details.scrollIntoView({block:'nearest',behavior:reduceMotion()?'instant':'smooth'})};empty.append(title,hint,action);root.append(empty);
 }
 let index=0;
 for(const [i,p] of phrases.entries()){
  const line=document.createElement('div');line.className='harmony-lyric-line';
  const stamp=document.createElement('span');stamp.className='lyric-time';stamp.textContent=time(takeStart+p.a);stamp.setAttribute('aria-hidden','true');
  const text=document.createElement('span');text.className='lyric-text';
  for(const w of p.words){const n=index++;text.append(w.prefix||'');const b=document.createElement('button');b.type='button';b.className='harmony-word';b.dataset.wordIndex=n;b.textContent=w.t;b.setAttribute('aria-label',`${w.t}，第 ${i+1} 句，${w.available?'选择和声':'未录到'}`);b.onclick=e=>chooseHarmonyWord(n,e);text.append(b,w.suffix||'')}
  const all=document.createElement('button');all.type='button';all.className='line-select';all.dataset.lineIndex=i;all.textContent='全句';all.setAttribute('aria-label',`选择第 ${i+1} 句全部字词`);all.onclick=()=>{if(busy||recording||generating)return;quietPhrase();const available=p.words.filter(w=>w.available),on=!available.every(w=>w.on);available.forEach(w=>w.on=on);wordAnchor=null;compileMask()};
  line.append(stamp,text,all);root.append(line);
 }
 render();
}
$('rangeWords').onclick=()=>{wordRangeMode=!wordRangeMode;wordAnchor=null;set('wordRangeHint',wordRangeMode?'先点第一个字 / 词，再点最后一个。':'点字词可多选；Shift + 点击可连选。');render()};
$('applyWordTiming').onclick=()=>{
 if(busy||recording||generating||!focusedHarmonyWord)return;const p=phrases.find(p=>p.words.includes(focusedHarmonyWord));
 const a=$('wordStart').value.trim(),b=$('wordEnd').value.trim();
 if(!a||!b||!window.StudioHarmonyLyrics.retime(focusedHarmonyWord,+a,+b,p.a,p.b)){set('wordTimingStatus',`请填写 ${p.a.toFixed(2)}–${p.b.toFixed(2)} 秒内的范围，结束至少晚于开始 0.02 秒。`,true);return}
 quietPhrase();focusHarmonyWord(focusedHarmonyWord);compileMask();
};
$('resetWordTiming').onclick=()=>{if(!focusedHarmonyWord||busy||generating)return;const w=focusedHarmonyWord;w.a=w.originalA;w.b=w.originalB;w.timing=w.originalTiming;quietPhrase();focusHarmonyWord(w);compileMask()};
$('previewWord').onclick=async()=>{if(!ref||busy||generating||!focusedHarmonyWord)return;halt(false);quietPhrase();const w=focusedHarmonyWord,ver=session,a=w.a,b=w.b;try{await audio().resume();if(ver!==session||step!==2||focusedHarmonyWord!==w)return;const nodes=[];phraseNode=source(rawVoice||ref,ac.currentTime+.03,a,b-a,1,nodes);set('wordTimingStatus',`正在试听「${w.t}」的原声范围。`)}catch{set('wordTimingStatus','暂时无法播放，请再试一次。',true)}};
$('wholeHarmony').onclick=()=>{if(!ref||busy||generating)return;selectAllClip=true;compileMask()};
$('partialHarmony').onclick=()=>{if(!ref||busy||generating)return;selectAllClip=false;compileMask()};
$('noWords').onclick=()=>{words().forEach(w=>w.on=false);compileMask()};
function compileMask(){if(!ref)return;resetMixExport();const span=new Float32Array(ref.length);const windows=(selectAllClip?[[0,ref.duration]]:words().filter(w=>w.on).map(w=>[w.a,w.b])).sort((a,b)=>a[0]-b[0]);const merged=[];for(const pair of windows){const p=merged.at(-1);if(p&&pair[0]<=p[1]+.002)p[1]=Math.max(p[1],pair[1]);else merged.push(pair.slice())}hearingWindows=merged;for(const [a,z] of merged){const i0=Math.max(0,Math.round(a*sampleRate)),i1=Math.min(span.length,Math.round(z*sampleRate));for(let i=i0;i<i1;i++)span[i]=Math.min(1,(i-i0)/Math.min(sampleRate*.0225,(i1-i0)*.32),(i1-i)/Math.min(sampleRate*.03875,(i1-i0)*.42));}activeStems=arranged;for(const t of activeStems){const out=new Float32Array(ref.length);for(let i=0;i<out.length;i++)if(span[i])out[i]=(t.data[i]||0)*span[i];t.masked=buffer(out)}render();}
function drawScore(){const box=$(step===4?'liveScore':'previewScore');box.replaceChildren();const title=document.createElement('div');title.className='score-title';title.textContent=phrases.length?'随伴奏滚动 · 点亮的字词有和声':'跟着伴奏，听听我们的合唱';const ls=document.createElement('div');ls.className='lyrics-window';for(const [i,p] of phrases.entries()){const row=document.createElement('div');row.className='score-line';if(!p.words.length)row.textContent=p.text||`第 ${i+1} 句 · ${time(p.a+takeStart)}`;for(const [j,w] of p.words.entries()){row.append(w.prefix||'');const x=document.createElement('span');x.className='score-word'+(w.on||selectAllClip?' word-on':'');x.textContent=w.t;row.append(x);if(w.suffix)row.append(w.suffix)}ls.append(row)}box.append(title,ls);scoreIndex=-1;}
function score(t){const ls=$(step===4?'liveScore':'previewScore').querySelector('.lyrics-window');if(!ls)return;const r=t-takeStart,index=phrases.findIndex(p=>r>=p.a&&r<p.b);if(index!==scoreIndex){const prev=ls.children[scoreIndex],next=ls.children[index];prev?.classList.remove('active');prev?.querySelectorAll('.word-now').forEach(x=>x.classList.remove('word-now'));next?.classList.add('active');scoreIndex=index;if(next){const y=next.offsetTop-ls.clientHeight/2+next.offsetHeight/2;ls.scrollTo({top:y,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}}if(index>=0){const p=phrases[index];[...ls.children[index].children].forEach((x,j)=>x.classList.toggle('word-now',r>=p.words[j].a&&r<p.words[j].b))}}
$('getLrc').onclick=()=>{const fmt=n=>{const m=Math.round(n*100);return `${String(Math.floor(m/6000)).padStart(2,'0')}:${String(Math.floor(m/100)%60).padStart(2,'0')}.${String(m%100).padStart(2,'0')}`};download(new Blob([phrases.map(p=>`[${fmt(takeStart+p.a)}]${p.text}`).join('\n')],{type:'text/plain;charset=utf-8'}),'duet-lyrics.lrc')};
let mixExportURL=null,mixExportRevision=0;
function resetMixExport(){mixExportRevision++;if(mixExportURL){URL.revokeObjectURL(mixExportURL);mixExportURL=null;}const link=$('mixDownload');if(link){link.hidden=true;link.removeAttribute('href');link.removeAttribute('data-bytes');}if($('exportInfo'))set('exportInfo','');}
$('getMix').onclick=async()=>{
 const button=$('getMix');if(button.disabled||!ref)return;const revision=mixExportRevision;button.disabled=true;set('exportInfo','正在整理合唱…');
 try{await audio().resume();if(revision!==mixExportRevision)return;const rate=rawVoice?.sampleRate||audio().sampleRate,duration=(rawVoice||ref).duration,off=new OfflineAudioContext(2,Math.floor(duration*rate),rate),bus=safetyBus(off);
 for(const [b,start,id] of [[bed,takeStart,'bed'],[leadVoice(),0,'voice'],...activeStems.map(t=>[t.masked,0,t.id])]){const vol=volume(id)*.68;if(!b||!vol)continue;const src=off.createBufferSource(),gain=off.createGain();src.buffer=b;gain.gain.value=vol;src.connect(gain).connect(bus);src.start(0,start)}
 const rendered=await off.startRendering();if(revision!==mixExportRevision)return;const blob=packWav(rendered);if(mixExportURL)URL.revokeObjectURL(mixExportURL);mixExportURL=URL.createObjectURL(blob);const link=$('mixDownload');link.href=mixExportURL;link.download='duet-mix.wav';link.hidden=false;link.dataset.bytes=blob.size;set('exportInfo',`合唱已备好 · ${duration.toFixed(1)} 秒 · 双声道 WAV`);link.click();
 }catch(error){if(revision===mixExportRevision)set('exportInfo','暂时没能导出，请再试一次。',true);console.warn('Mix export:',error.name)}finally{button.disabled=false}
};
$('getRaw').onclick=()=>{if(rawVoice)download(packWav(rawVoice),'duet-dry-vocal.wav')};


if(location.protocol!=='file:')fetch('/api/status',{signal:AbortSignal.timeout(1600)}).then(r=>r.json()).then(s=>{canDecode=!!s.decode;if(s.harmonizer){const o=document.createElement('option');o.value='model';o.textContent='外部模型 · 按服务规则';$('mode').append(o)}render()}).catch(()=>{});

const baseLevels={bed:.75,voice:.85,'lower-third':.30,'upper-third':.32,'upper-sixth':.22}; const faders=new Map(); let ranges=[],held=null,liveMix=false,example=false,selectAllClip=true,activeStems=[];
function level(id){if(!faders.has(id))faders.set(id,{value:baseLevels[id]??.36,muted:false,zoom:1});return faders.get(id)}
function volume(id){const l=level(id);return l.muted?0:l.value}
function applyVolume(id){resetMixExport();const g=player?.gains.get(id);if(g)g.gain.setTargetAtTime(volume(id)*player.headroom,ac.currentTime,.025)}
function markStart(){if(!recording||recording.stopping||held!==null)return;held=clamp(current()-recording.start,0,recording.limit-recording.start);$('holdMark').setAttribute('aria-pressed','true');set('markStatus','正在标记 · 松开结束');paintMarks(current());portrait()}
function markFinish(t=current()){if(held===null||!recording)return;const end=clamp(t-recording.start,held,recording.limit-recording.start);if(end-held>=.045)ranges.push([held,end]);held=null;$('holdMark').setAttribute('aria-pressed','false');set('markStatus',ranges.length?`已标记 ${ranges.length} 段和声`:'按住标记，松开结束');paintMarks(t);portrait(t)}
const markBtn=$('holdMark');markBtn.onpointerdown=e=>{if(e.button!==0||!recording)return;e.preventDefault();markBtn.setPointerCapture(e.pointerId);markStart()};markBtn.onpointerup=()=>markFinish();markBtn.onlostpointercapture=()=>markFinish();markBtn.onpointercancel=()=>markFinish();markBtn.onkeydown=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)markStart()}};markBtn.onkeyup=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();markFinish()}};markBtn.onblur=()=>markFinish();markBtn.onclick=e=>{if(e.detail===0&&!e.pointerType){if(held===null)markStart();else markFinish()}};window.addEventListener('blur',()=>markFinish());
let markLayer=document.createElement('div');markLayer.setAttribute('aria-hidden','true');$('takeBand').after(markLayer);
function paintMarks(t){if(!bed||(!recording&&!ref)){markLayer.replaceChildren();return}const start=recording?.start??takeStart,all=held===null?ranges:[...ranges,[held,Math.max(held,t-start)]];while(markLayer.childNodes.length>all.length)markLayer.lastChild.remove();all.forEach(([a,b],i)=>{let d=markLayer.children[i];if(!d){d=document.createElement('div');d.className='markband';markLayer.append(d)}d.style.left=`${100*(start+a)/bed.duration}%`;d.style.width=`${100*(b-a)/bed.duration}%`})}

function withTrack(id,handle,gains){if(handle)gains.set(id,handle.mixGain)}
function drawMixer(){const root=$('mixer');root.replaceChildren();const tracks=[{id:'bed',label:'伴奏',audio:bed,color:'#745286'},{id:'voice',label:processedVoice&&$('gentleNoise').checked?'我的人声 · 轻度降噪':'我的人声',audio:leadVoice(),color:'#a73563'},...arranged.map((t,i)=>({id:t.id,label:t.label,audio:t.masked,color:i%2?'#347566':'#395896'}))];for(const t of tracks){const l=level(t.id),row=document.createElement('div');row.className='track';row.style.setProperty('--track',t.color);row.dataset.track=t.id;const name=document.createElement('div');name.className='trackname';name.append(document.createElement('i'),t.label);const v=document.createElement('div');v.className='vol';const inp=document.createElement('input');inp.type='range';inp.min=0;inp.max=200;inp.value=Math.round(l.value*100);inp.setAttribute('aria-label',`${t.label}音量`);const out=document.createElement('output');const mute=document.createElement('button');mute.className='mute';const waveBox=document.createElement('div');waveBox.className='trackwave';waveBox.setAttribute('aria-hidden','true');const z=document.createElement('div');z.className='zoom';const minus=document.createElement('button'),plus=document.createElement('button'),mag=document.createElement('span');minus.textContent='−';plus.textContent='+';minus.setAttribute('aria-label',`缩小${t.label}波形`);plus.setAttribute('aria-label',`放大${t.label}波形`);function zoom(){mag.textContent=l.zoom+'×';minus.disabled=l.zoom===1;plus.disabled=l.zoom===8;if(!t.audio)return;const center=t.id==='bed'?Math.min(t.audio.duration,takeStart+ref.duration/2):t.audio.duration/2;const span=t.audio.duration/l.zoom,start=clamp(center-span/2,0,t.audio.duration-span),a=Math.round(start*t.audio.sampleRate),b=Math.ceil((start+span)*t.audio.sampleRate);heightBars(waveBox,{getChannelData:()=>t.audio.getChannelData(0).subarray(a,b)},70)}minus.onclick=()=>{l.zoom/=2;zoom()};plus.onclick=()=>{l.zoom*=2;zoom()};function update(){out.textContent=`${Math.round(l.value*100)}%`;mute.textContent=l.muted?'取消静音':'静音';mute.setAttribute('aria-label',`${t.label}${l.muted?'取消静音':'静音'}`);mute.setAttribute('aria-pressed',String(l.muted));row.dataset.muted=l.muted;applyVolume(t.id)}inp.oninput=()=>{l.value=+inp.value/100;update()};mute.onclick=()=>{l.muted=!l.muted;update()};v.append(inp,out);z.append(minus,mag,plus);row.append(name,v,mute,waveBox,z);root.append(row);update();zoom()}}
function turnMix(live){const playing=!!player,at=current();liveMix=live;$('mixLive').setAttribute('aria-pressed',String(live));$('mixListen').setAttribute('aria-pressed',String(!live));if(playing)playAt(activeMode(),at);else render()}
$('mixListen').onclick=()=>turnMix(false);$('mixLive').onclick=()=>turnMix(true);
let lastPortrait='';
function portrait(t=current()){const rel=t-takeStart,playing=!!player,enters=playing&&['mix','live','harmony'].includes(player.mode)&&activeStems.some(x=>volume(x.id)>.001)&&hearingWindows.some(([a,b])=>rel>=a&&rel<b);const marking=step===1&&held!==null;const state=generating?'think':marking?'mark':enters?'sing':recording?'listen':playing?'play':'idle';const n=marking?['记下这一句','“这里，我会陪你一起唱。”']:enters?['和声加入','“这一拍，我来和你一起唱。”']:recording?[step===1?'认真听你唱':'扶耳机聆听','“你唱，我听着。”']:playing?['跟着节拍','“我在听。”']:generating?['正在织和声','“借你的音色，试着唱另一条旋律。”']:step<=0?['等你选歌','“第一句你先唱。”']:step===4?['准备好了','“音量调好了，就再唱一次吧。”']:step===1?['陪你开唱','“先听听伴奏，准备好就开唱。”']:step===3?['合唱时刻','“这一遍，我们一起听。”']:['等你邀请','“点亮字词，我就在这里加入。”'];const key=state+n[0];if(key===lastPortrait)return;lastPortrait=key;$('companion').dataset.state=state;set('portraitState',n[0]);set('companionCopy',n[1]);}
let hearingWindows=[];
async function loadBuiltInSong(index,cloudPreset=null){
 const preset=cloudPreset||builtInSongs[index];
 if(!preset||busy||recording||generating)return;
 if(ref&&!confirm('换歌会替换当前录音，继续吗？'))return;
 busy=true;render();set('backInfo',`正在准备《${preset.title}》…`);set('homeStatus',`正在准备《${preset.title}》，稍等就好…`);
 try{
  await audio().resume();
  const [audioResponse,lyrics]=await Promise.all([
   fetch(preset.audioUrl||$(preset.audioElement).textContent.trim()),
   preset.lyricsUrl?fetch(preset.lyricsUrl).then(async r=>{if(!r.ok)throw Error('歌词加载失败');return r.text()}):Promise.resolve($(preset.lyricsElement).textContent)
  ]);
  if(!audioResponse.ok)throw Error('伴奏加载失败');
  if(!parseLyrics(lyrics).some(row=>row.text&&Number.isFinite(row.at)))throw Error('没有读到内置歌词');
  const b=await audio().decodeAudioData(await audioResponse.arrayBuffer());
  newBed(b,preset.title,preset,lyrics);example=false;navigate(1);
 }catch(e){set('backInfo','歌曲加载失败。请重试，或导入自己的伴奏。',true);set('homeStatus','歌曲加载失败。请重试，或上传自己的伴奏。',true)}
 finally{busy=false;render()}
}
$('featured').onclick=()=>builtInSongs[albumIndex]?loadBuiltInSong(albumIndex):startAcapella(albumIndex);

let micGranted=false,requestingMic=false;
const covers=Array.from({length:8},(_,i)=>{const song=builtInSongs[i]||acapellaSongs[i];return [song.title,`${song.artist} · ${song.acapella?'可清唱 · 暂无伴奏':'已内置伴奏与歌词'}`,song.cover]});
const shelf=$('shelf'),rack=$('albumRack');let albumIndex=1,albumDrag=null,ignoreSpineUntil=0,wheelUntil=0;const songButton=$('featured');
const coversNodes=covers.map(([name,meta,art],i)=>{const b=document.createElement('button');b.className='album';b.tabIndex=-1;b.type='button';b.setAttribute('aria-label',`${name}，${meta}`);const img=document.createElement('img');img.alt='';img.draggable=false;img.src=art;const t=document.createElement('span');t.textContent=name;b.append(img,t);b.onclick=()=>{if(performance.now()<ignoreSpineUntil)return;if(i===albumIndex&&(builtInSongs[i]||acapellaSongs[i]))songButton.click();else if(i!==albumIndex)chooseAlbum(i)};rack.append(b);return b});
function paintShelf(at=albumIndex){coversNodes.forEach((el,i)=>{const d=i-at,m=Math.abs(d),sign=Math.sign(d);el.style.setProperty('--x',`calc(var(--spacing) * ${d+(m>0?sign*Math.min(m,1)*.83:0)})`);el.style.setProperty('--y',`${-d*13}px`);el.style.setProperty('--rot',`${-sign*Math.min(64,m*60)}deg`);el.style.setProperty('--sizeFactor',`${1-Math.min(.31,m*.102)}`);el.style.setProperty('--lum',`${1-Math.min(.48,m*.17)}`);el.style.zIndex=20-Math.round(m*4);el.setAttribute('aria-current',String(i===albumIndex))})}
function chooseAlbum(i){albumIndex=clamp(Math.round(i),0,covers.length-1);paintShelf();set('albumName',covers[albumIndex][0]);set('albumMeta',covers[albumIndex][1]);set('albumCount',`${String(albumIndex+1).padStart(2,'0')} / 0${covers.length}`);songButton.textContent=builtInSongs[albumIndex]?'就唱这首 →':'清唱这首 →';$('jumpFeatured').hidden=true;$('shelfPrev').disabled=albumIndex===0;$('shelfNext').disabled=albumIndex===covers.length-1;render()}
$('jumpFeatured').onclick=()=>{chooseAlbum(featuredAlbum);songButton.focus()};
$('shelfPrev').onclick=()=>chooseAlbum(albumIndex-1);$('shelfNext').onclick=()=>chooseAlbum(albumIndex+1);
shelf.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();chooseAlbum(albumIndex+(e.key==='ArrowRight'?1:-1))}else if(e.key==='Enter'&&(builtInSongs[albumIndex]||acapellaSongs[albumIndex])){e.preventDefault();songButton.click()}};
shelf.addEventListener('wheel',e=>{e.preventDefault();const d=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;if(Math.abs(d)<3||performance.now()<wheelUntil)return;wheelUntil=performance.now()+220;chooseAlbum(albumIndex+Math.sign(d))},{passive:false});
shelf.onpointerdown=e=>{if(e.button!==0)return;albumDrag={x:e.clientX,id:e.pointerId,at:albumIndex,moved:false,dx:0}};
shelf.onpointermove=e=>{if(!albumDrag||e.pointerId!==albumDrag.id)return;const dx=e.clientX-albumDrag.x;albumDrag.dx=dx;if(Math.abs(dx)>8&&!albumDrag.moved){albumDrag.moved=true;shelf.setPointerCapture(e.pointerId);shelf.classList.add('dragging')}if(albumDrag.moved)paintShelf(clamp(albumDrag.at-dx/(shelf.clientWidth<550?104:150),-.25,covers.length-.75))};
function finishShelf(cancel=false){if(!albumDrag)return;const d=albumDrag;albumDrag=null;shelf.classList.remove('dragging');if(d.moved)ignoreSpineUntil=performance.now()+240;chooseAlbum(!cancel&&Math.abs(d.dx)>30?d.at-Math.sign(d.dx)*Math.max(1,Math.round(Math.abs(d.dx)/(shelf.clientWidth<550?104:150))):d.at)}
shelf.onpointerup=()=>finishShelf();shelf.onpointercancel=()=>finishShelf(true);shelf.onpointerleave=()=>{if(albumDrag&&!albumDrag.moved)finishShelf(true)};
let lyricRef=[],lyricName='';
function parseLyrics(content){return window.StudioHarmonyLyrics.parse(content)}
function loadLyrics(content,name){
 const rows=parseLyrics(content);
 if(!rows.some(r=>r.text)){for(const id of ['lyricsStatus','lyricsStatusEdit'])set(id,'没读到歌词，请检查文件或粘贴内容。',true);return}
 lyricRef=rows;lyricName=name;
 const timed=rows.some(r=>r.text&&Number.isFinite(r.at)),count=rows.filter(r=>r.text).length;
 for(const id of ['lyricsStatus','lyricsStatusEdit'])set(id,`已载入 ${name} · ${count} 句。${timed?'可按字词选择和声；普通 LRC 的字词时间需试听校准。':'纯文本可跟唱；选字词和声需要 LRC 时间戳。'}`);
 if(ref)rebuildHarmonyLyrics();buildRecordLyrics();updateRecordLyrics(current());
}
for(const [fid,paste,apply,status] of [['lyricsFile','lyricsText','lyricsApply','lyricsStatus'],['lyricsFileEdit','lyricsTextEdit','lyricsApplyEdit','lyricsStatusEdit']]){
 $(fid).onchange=async e=>{const f=e.target.files[0];if(!f||busy||recording||generating)return;const version=session;if(f.size>500000){set(status,'歌词文件请控制在 500 KB 内。',true);return}try{const text=await f.text();if(version===session&&!recording&&!generating)loadLyrics(text,f.name)}catch(err){set(status,'无法读取这个歌词文件。',true)}finally{e.target.value=''}};
 $(apply).onclick=()=>{if(!busy&&!recording&&!generating)loadLyrics($(paste).value,'粘贴的歌词')};
}


// Step 02: live lyrics are source-timed LRC, never fabricated ASR timestamps.
let recordLyricRows=[],recordLyricIndex=-1,manualLyricIndex=0,flowEnvelope=[];
const reduceMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
function syncRecordRoom(){
 document.body.dataset.recording=String(!!recording);document.body.dataset.playing=String(!!player);
 const listening=!!player&&player.mode==='bed';$('previewBed').disabled=acapellaMode||!bed||busy||!!recording||generating;
 $('previewBed').setAttribute('aria-pressed',String(listening));set('previewBedText',acapellaMode?'清唱，无需伴奏':listening?'暂停伴奏':'试听伴奏');$('previewBed').querySelector('.control-icon').textContent=listening?'Ⅱ':'▷';
 set('roomState',recording?.stopping?'正在保存…':requestingMic?'等待麦克风授权':recording?'录音中':listening?'试听伴奏中':'准备开唱');
 $('flowWave').hidden=step!==1;for(const el of $('recordLyricsWindow').querySelectorAll('button'))el.disabled=!!recording||busy;
 if(step===1)drawFlowWave(current());
}
$('previewBed').onclick=async()=>{try{if(player)halt();else await playAt('bed')}catch(e){set('recInfo','伴奏未能播放，请再试一次。',true);halt()}};
$('openRecordLyrics').onclick=()=>{const d=$('step1').querySelector('.lyric-import');d.open=true;d.scrollIntoView({behavior:reduceMotion()?'instant':'smooth',block:'nearest'});$('lyricsFile').focus({preventScroll:true})};
function buildRecordLyrics(){
 recordLyricRows=lyricRef.slice();recordLyricIndex=-1;manualLyricIndex=0;const box=$('recordLyricsWindow');
 if(!recordLyricRows.length){box.innerHTML='<div class="lyrics-empty"><span aria-hidden="true">♪</span><p>让歌词，跟上你的声音。</p><small>导入 LRC 后随伴奏自动滚动；纯文本歌词可手动切换。</small></div>';set('liveLyricMode','等待导入歌词');$('manualLyricControls').hidden=true;return}
 const timed=recordLyricRows.every(r=>r.at!==null);set('liveLyricMode',timed?'随伴奏自动滚动':'纯文本 · 手动跟唱');$('manualLyricControls').hidden=timed;box.replaceChildren();
 recordLyricRows.forEach((r,i)=>{const b=document.createElement('button');b.type='button';b.className='record-lyric-line';b.textContent=r.text;b.setAttribute('aria-label',timed?`从 ${time(Math.max(0,r.at))} ${r.text} 开始`:`跟唱第 ${i+1} 句：${r.text}`);b.onclick=()=>{if(recording||busy)return;if(timed)seekTo(r.at);else{manualLyricIndex=i;updateRecordLyrics(current())}};box.append(b)});updateRecordLyrics(current());syncRecordRoom();
}
function updateRecordLyrics(t){if(!recordLyricRows.length)return;const timed=recordLyricRows.every(r=>r.at!==null);let i=manualLyricIndex;if(timed){i=-1;for(let j=0;j<recordLyricRows.length;j++){if(recordLyricRows[j].at<=t)i=j;else break}}if(i===recordLyricIndex)return;recordLyricIndex=i;const box=$('recordLyricsWindow');[...box.children].forEach((el,j)=>{el.classList.toggle('active',j===i);if(j===i)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current')});const el=box.children[Math.max(0,i)];if(el)box.scrollTo({top:el.offsetTop-box.clientHeight/2+el.offsetHeight/2,behavior:reduceMotion()?'instant':'smooth'});$('prevRecordLyric').disabled=i<=0;$('nextRecordLyric').disabled=i>=recordLyricRows.length-1}
$('prevRecordLyric').onclick=()=>{manualLyricIndex=Math.max(0,manualLyricIndex-1);updateRecordLyrics(current())};$('nextRecordLyric').onclick=()=>{manualLyricIndex=Math.min(recordLyricRows.length-1,manualLyricIndex+1);updateRecordLyrics(current())};
function buildFlowEnvelope(){flowEnvelope=[];if(!bed)return;const data=bed.getChannelData(0);for(let i=0;i<160;i++){const a=Math.floor(i*data.length/160),b=Math.floor((i+1)*data.length/160);let energy=0,n=0;for(let j=a;j<b;j+=Math.max(1,Math.floor((b-a)/200))){energy+=data[j]*data[j];n++}flowEnvelope.push(Math.sqrt(energy/Math.max(1,n)))}}
function drawFlowWave(t){if(step!==1)return;const c=$('flowWave'),w=c.clientWidth,h=58;if(!w)return;const d=Math.min(2,devicePixelRatio||1);if(c.width!==Math.round(w*d)||c.height!==h*d){c.width=Math.round(w*d);c.height=h*d}const ctx=c.getContext('2d');ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);const phase=reduceMotion()?0:t*1.8;const grad=ctx.createLinearGradient(0,0,w,0);grad.addColorStop(0,'#657c99');grad.addColorStop(.4,'#9dafc5');grad.addColorStop(.75,'#bdcbd9');grad.addColorStop(1,'#75889f');ctx.strokeStyle=grad;ctx.lineWidth=1.15;for(let k=0;k<3;k++){ctx.globalAlpha=k===0?.95:.26;ctx.beginPath();for(let x=0;x<=w;x+=2){const v=x/w,e=flowEnvelope[Math.min(159,Math.floor(v*160))]||.02;const amp=3+Math.min(15,e*80);const y=h/2+Math.sin(v*25+phase+k*.6)*Math.sin(v*Math.PI)*amp+Math.sin(v*63-phase*.7+k)*2; x?ctx.lineTo(x,y):ctx.moveTo(x,y)}ctx.stroke()}if(player&&!reduceMotion()){const head=((t*.17)%1)*w,tail=Math.max(0,head-75);const shine=ctx.createLinearGradient(tail,0,Math.max(tail+1,head),0);shine.addColorStop(0,'#d9e7ff00');shine.addColorStop(1,'#afc4df');ctx.strokeStyle=shine;ctx.globalAlpha=.95;ctx.lineWidth=1.65;ctx.shadowColor='#a6bad1';ctx.shadowBlur=7;ctx.beginPath();for(let x=tail;x<=head;x+=1){const v=x/w,e=flowEnvelope[Math.min(159,Math.floor(v*160))]||.02,amp=3+Math.min(15,e*80),y=h/2+Math.sin(v*25+phase)*Math.sin(v*Math.PI)*amp+Math.sin(v*63-phase*.7)*2;x===tail?ctx.moveTo(x,y):ctx.lineTo(x,y)}ctx.stroke();ctx.shadowBlur=0}ctx.globalAlpha=1}
window.addEventListener('resize',()=>{if(step===1){recordLyricIndex=-1;drawFlowWave(current());updateRecordLyrics(current())}});

chooseAlbum(featuredAlbum);navigate(0);
