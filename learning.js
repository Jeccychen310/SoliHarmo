/* Local theory notebook and state-driven guidance; no audio processing here. */
(function(root){
'use strict';
const topics=[
 {id:'intervals',label:'音程',title:'三度、六度，究竟在数什么？',explain:'音程描述两个音之间的距离。先按音名字母或级数数跨度，再用半音数区分大、小等性质。三度与六度都可能是大音程，也可能是小音程。',example:'从 C 到 E：C–D–E，数到三，是大三度（4 个半音）。C 到 E♭ 同样是三度，却是小三度（3 个半音）。',try:'用在 SoliHarmo：选「高三度」时，和声音高会随调性变化，并不是每个音都固定升 4 个半音。'},
 {id:'thirds',label:'三度和声',title:'同一条旋律，也可以多一层温柔',explain:'三度和声在主旋律上方或下方，沿选定音阶隔一个音级配唱。它常用于流行歌曲，但是否合适仍要听伴奏与和弦。',example:'以 C 大调为例，主旋律 C–D–E，上方三度可为 E–F–G。三个音对应的半音距离分别是 4、3、3。',try:'试着先选一小句，只加一个三度声部。调轻和声，听主旋律有没有更饱满。'},
 {id:'sixths',label:'六度和声',title:'高六度，让两条旋律拉开一点',explain:'六度比三度跨度更宽。大六度是 9 个半音，小六度是 8 个半音；按调性生成的高六度会在两者间变化。高音区太高时，听感也可能变薄。',example:'C 大调里，C 上方的六度是 A（大六度），E 上方的六度是 C（小六度）。所以「高六度」不等于固定升 9 个半音。',try:'用在 SoliHarmo：先单独听高六度，再轻轻叠入混音。如果太亮，可以调低音量或减少选中的片段。'},
 {id:'key',label:'调性',title:'让音高走在同一条路上',explain:'调性给旋律和和声提供音高的中心与常用音阶。大调、小调的音阶排列不同；相同主音下，配出的三度、六度也可能不同。',example:'C 大调常用 C、D、E、F、G、A、B；C 自然小调常用 C、D、E♭、F、G、A♭、B♭。',try:'用在 SoliHarmo：「自动听调」只是一个起点。听起来不合适时，在「调性与和弦」里手动选主音和大小调。'},
 {id:'chords',label:'和弦',title:'和声也要听懂伴奏的变化',explain:'和弦是多个音组成的结构，流行伴奏会随着时间切换和弦。和声落在当前和弦的音上，往往更稳定；经过音也能带来色彩。',example:'C 和弦包含 C–E–G，Am 包含 A–C–E。它们共有 C、E；沿用共同音，有时能让声部连接更平顺。',try:'用在 SoliHarmo：知道歌曲的和弦时，可按伴奏时间填写 C、Am 等标记。启用后和弦音优先，三度、六度会适当调整。'},
 {id:'arrangement',label:'留白与层次',title:'不是每一个字，都需要和声',explain:'编配不仅决定唱什么音，也决定什么时候加入。主歌少一点、副歌多一点，或只强调句尾，能让层次随情绪变化。音量平衡同样影响主次。',example:'前半句让主唱独唱，最后几个字加入三度；下一句再留白。相同的和声，因为进入位置不同，会有不同的叙事感。',try:'用在 SoliHarmo：先选句尾两个字。普通 LRC 的字词时间是估算，试听后微调，再生成并比较效果。'}
];
const KEY='shengyu.theory-notes.v1';
function createNotebook(storage){
 let notes=Object.create(null),readFailed=false;
 try{const data=JSON.parse(storage.getItem(KEY)||'{}');if(!data||typeof data!=='object'||Array.isArray(data))throw Error('invalid');for(const t of topics){if(typeof data[t.id]==='string')notes[t.id]=data[t.id].slice(0,5000)}}catch{readFailed=true}
 return {get:id=>notes[id]||'',all:()=>({...notes}),get readFailed(){return readFailed},set(id,text){if(!topics.some(t=>t.id===id)||typeof text!=='string'||text.length>5000)throw new Error('Invalid note');notes[id]=text;try{storage.setItem(KEY,JSON.stringify(notes));readFailed=false;return true}catch{return false}}};
}
if(typeof module==='object'&&module.exports){module.exports={createNotebook,topics};return}
const $=id=>document.getElementById(id),lesson=$('harmonyLesson');
let storage;try{storage=localStorage}catch{storage={getItem(){throw Error('unavailable')},setItem(){throw Error('unavailable')}}}
const notebook=createNotebook(storage);let topicIndex=0,saveTimer=0,dirty=false,noteSaved=!notebook.readFailed;
const topicNav=$('theoryTopics');
for(const [i,t] of topics.entries()){const b=document.createElement('button');b.textContent=t.label;b.type='button';b.addEventListener('click',()=>showLesson(i));topicNav.append(b)}
function saveNote(){clearTimeout(saveTimer);if(!dirty)return;noteSaved=notebook.set(topics[topicIndex].id,$('theoryNote').value);dirty=false;$('noteStatus').textContent=noteSaved?'已保存到此浏览器':'暂未保存，请先导出笔记';$('noteStatus').classList.toggle('note-error',!noteSaved)}
function showLesson(index){
 saveNote();topicIndex=(index+topics.length)%topics.length;const t=topics[topicIndex];
 for(const [id,value] of Object.entries({theoryCount:'乐理小课 / '+String(topicIndex+1).padStart(2,'0'),theoryTitle:t.title,theoryExplanation:t.explain,theoryExample:t.example,theoryTry:t.try,theoryPosition:`${topicIndex+1} / ${topics.length}`}))$(id).textContent=value;
 $('theoryNote').value=notebook.get(t.id);$('theoryNote').setAttribute('aria-label',t.label+'：我的理解');
 $('noteStatus').textContent=!noteSaved?'暂未保存，请先导出笔记':notebook.get(t.id)?'已保存到此浏览器':'写下后自动保存';
 [...topicNav.children].forEach((b,i)=>{if(i===topicIndex)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current')});
 $('theoryArticle').getAnimations().forEach(a=>a.cancel());if(!matchMedia('(prefers-reduced-motion: reduce)').matches)$('theoryArticle').animate([{opacity:.5,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],{duration:180});
}
function openTheory(index=topicIndex){showLesson(index);lesson.showModal()}
$('learnHarmony').addEventListener('click',()=>openTheory());
$('closeTheory').addEventListener('click',()=>lesson.close());$('doneTheory').addEventListener('click',()=>lesson.close());
$('theoryPrev').addEventListener('click',()=>showLesson(topicIndex-1));$('theoryNext').addEventListener('click',()=>showLesson(topicIndex+1));
$('theoryNote').addEventListener('input',()=>{dirty=true;$('noteStatus').textContent='正在保存…';clearTimeout(saveTimer);saveTimer=setTimeout(saveNote,450)});
$('theoryNote').addEventListener('blur',saveNote);lesson.addEventListener('close',saveNote);
window.addEventListener('pagehide',saveNote);document.addEventListener('visibilitychange',()=>{if(document.hidden)saveNote()});
$('exportTheoryNotes').addEventListener('click',()=>{saveNote();const notes=notebook.all(),body='# SoliHarmo · 我的乐理笔记\n\n'+topics.map(t=>'## '+t.label+'\n\n'+(notes[t.id]||'（还没有笔记）')).join('\n\n');const a=document.createElement('a'),url=URL.createObjectURL(new Blob([body],{type:'text/markdown;charset=utf-8'}));a.href=url;a.download='SoliHarmo-乐理笔记.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);$('noteStatus').textContent='已准备笔记下载';});
// In-place coaches keep the operation as the primary action. Explanations change
// only when actual application state changes; tutorial replay never resets work.
const steps={
 '-1':{title:'先选伴奏，给旋律一个起点',body:'选中一首可唱歌曲，点「就唱这首」。伴奏和歌词备好后，会进入录音室。',result:'接下来：录下你的主旋律',scene:0},
 '1':{title:'先试听，再唱一小段',body:'戴上耳机，找到想唱的位置，再点「开始录音」。这一遍会成为和声的声音素材。',result:'录完后：选择和声加入的字词 · 每次最多 90 秒',scene:1},
 '2':{title:'先定位置，再选声部',body:'选整段或点亮字词，再挑低三度、高三度或高六度。点「生成和声」，用你的声音配出另一条旋律。',result:'生成后：进入试听，可比较原声与和声',scene:2},
 '3':{title:'先听合在一起，再单独比较',body:'点「播放混音」，听听主唱是否清楚。可以切换原声或和声独听，不喜欢的地方回上一步调整。',result:'听满意后：去调音量，让每一轨各就其位',scene:4},
 '4':{title:'让主唱站在前面',body:'播放时调节各轨音量。「自己唱」会静音录好的主唱，让你跟着已排好的和声再唱一次。',result:'最后：下载合唱 WAV，把这一遍留下',scene:4}
};
const coaches=new Map();
for(const [step,info] of Object.entries(steps)){
 const panel=$('step'+step),coach=document.createElement('aside');coach.className='step-coach';coach.setAttribute('aria-label','这一步怎么做');
 coach.innerHTML='<div class="coach-heading"><strong></strong><button type="button" class="coach-watch">▷ 看这一步</button></div><p class="coach-body"></p><small class="coach-result"></small>';
 coach.querySelector('button').addEventListener('click',()=>window.dispatchEvent(new CustomEvent('studio:guide',{detail:{scene:info.scene}})));
 (panel.querySelector('.rec-song')||panel.querySelector('h1')).after(coach);coaches.set(Number(step),coach);
}
const knowledge=document.createElement('button');knowledge.type='button';knowledge.className='voice-theory-link';knowledge.textContent='三度、六度是什么？';knowledge.addEventListener('click',()=>openTheory(0));$('voiceSettingsTitle').parentElement.append(knowledge);
function updateCoach(state){
 const info=steps[state.step],coach=coaches.get(state.step),locked=state.busy||state.recording||state.generating;
 for(const id of ['navUpload','navPopular','navMine','openQuickTour'])$(id).disabled=!!locked;
 $('homeDrop').classList.toggle('is-loading',!!state.busy);$('homeDrop').setAttribute('aria-busy',String(!!state.busy));
 if(!coach)return;
 let title=info.title,body=info.body,result=info.result;
 if(state.step===1&&state.acapella){title='唱你记得的旋律';body='这首是清唱模式，没有伴奏与内置歌词。点「开始录音」，留下自己的声音。';result='录完后：给整段加和声，或导入 LRC 选择字词';}
 if(state.step===1){
  if(state.requestingMic){title='请允许麦克风，准备听见你';body='在浏览器的权限提示里选择允许。授权前不会开始录音。';result='还没准备好也没关系，可以用示例继续。'}
  else if(state.stopping||state.busy){title='正在整理这一遍';body='保留你的原声，准备下一步的和声选择。';result='处理完成后继续，原声不会被移调覆盖。'}
  else if(state.recording){title='正在听你唱';body='唱到想加入和声的地方，可以按住「标记和声」；松开结束。不标记也可以录完再选。';result='唱好后点「停止录音」，再继续加和声。'}
  else if(state.hasTake){title='这一遍收好了，下一步选和声';body='点「继续加和声」，选择整段或喜欢的字词。不满意也可以重新录。';result='和声会使用这次录音的声音。'}
 }
 if(state.step===2){if(state.generating){title='正在为你的声音配和声';body='下方会显示处理阶段和进度。完成后自动进入试听，也可以取消并保留原声与选择。';result='这一步需要一点时间，无需重复点击。'}else if(state.partial&&!state.canGenerate){title='先点亮想合唱的字词';body='选至少一个字词和一个声部；没有匹配歌词时，可以导入 LRC 或改选整段。';result='普通 LRC 的字词时间可试听、微调。'}}
 if(state.step===-1&&state.busy){title='正在备好伴奏与歌词';body='加载完成后会自动进入录音室，请稍等。';result='如果加载失败，可以重试或换一首。'}
 coach.classList.toggle('is-working',!!(state.busy||state.generating||state.stopping));
 for(const [selector,text] of [['strong',title],['.coach-body',body],['.coach-result',result]]){const el=coach.querySelector(selector);if(el.textContent!==text)el.textContent=text}
 coach.querySelector('button').disabled=!!locked;knowledge.disabled=!!locked;
}
window.addEventListener('studio:state',e=>updateCoach(e.detail));
const exportStatus=$('exportInfo');new MutationObserver(()=>{const coach=coaches.get(4),busy=$('getMix').disabled&&/正在/.test(exportStatus.textContent);coach.classList.toggle('is-working',busy);$('getMix').setAttribute('aria-busy',String(busy));}).observe(exportStatus,{childList:true,subtree:true,characterData:true});
if(typeof render==='function')render();
})(typeof globalThis==='object'?globalThis:this);
