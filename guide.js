/* A self-contained, silent motion tutorial. It never opens a microphone. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  $('navUpload').addEventListener('click',()=>$('homeImport').click());
  $('navPopular').addEventListener('click',()=>$('welcomeDemo').click());
  $('navMine').addEventListener('click',()=>$('openRecordings').click());
  $('navFreeSing').addEventListener('click',()=>$('freeSing').click());
  $('navLearn').addEventListener('click',()=>$('learnHarmony').click());
  $('navDiary').addEventListener('click',()=>{const el=$('diaryTitle');el.tabIndex=-1;el.focus();el.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})});
  const map=$('featureMap');map.addEventListener('toggle',()=>{map.querySelector('.feature-toggle').textContent=map.open?'收起全景 −':'展开全景 ＋'});
  const scenes=[
    {label:'选伴奏',title:'先选一首，今天想唱的歌',copy:'上传自己的伴奏，或从热门曲库里选一首。',art:'<div class="tour-song"><img src="assets/cover-dou-quan.svg" alt=""><div><small>热门曲库</small><strong>兜圈</strong><span>林宥嘉 · 内置伴奏与歌词</span></div><b>＋</b></div><div class="tour-pill">也可以上传 MP3 / WAV</div>'},
    {label:'录一段',title:'戴上耳机，留下一段声音',copy:'允许麦克风后开始录音，每次最多 90 秒。',art:'<div class="tour-record"><span class="tour-rec-dot"></span>正在录音 <b>00:12</b></div><div class="tour-bars">'+Array.from({length:24},(_,i)=>`<i style="--height:${18+(i*37)%65}%;--delay:${i*.045}s"></i>`).join('')+'</div><div class="tour-pill">你的声音，是和声的起点</div>'},
    {label:'挑字词',title:'点亮你想让和声加入的地方',copy:'选整段，或点选字词、连选一段；需要时微调起止时间。',art:'<div class="tour-lyrics"><small>部分和声 · 字词可选</small><div>让 <span>你</span> <span class="tour-word">的</span> <span class="tour-word">声</span> <span class="tour-word">音</span></div><p>轻轻，陪着自己唱</p></div><div class="tour-pill">选中的字词，才有和声</div>'},
    {label:'配和声',title:'选一种，属于你的层次',copy:'低三度、高三度、高六度可以自由搭配，再点「生成和声」。',art:'<div class="tour-voices"><span>✓ 低三度<small>温柔托住</small></span><span>✓ 高三度<small>明亮一点</small></span><span class="tour-sixth">✓ 高六度<small>轻轻飞起来</small></span></div><div class="tour-pill">轻度降噪 · 保留音色</div>'},
    {label:'听合唱',title:'听一听，把喜欢的这一遍留下',copy:'分别调节伴奏、原声与和声，满意后导出合唱 WAV。',art:'<div class="tour-mix"><div><span>你的声音</span><i style="--fill:83%"></i></div><div><span>和声</span><i style="--fill:36%"></i></div><div><span>伴奏</span><i style="--fill:65%"></i></div></div><div class="tour-pill">↓ 下载合唱 WAV</div>'}
  ];
  const dialog=document.createElement('dialog');dialog.id='quickTour';dialog.setAttribute('aria-labelledby','tourTitle');
  dialog.innerHTML='<div class="dialog-bar"><h2 id="tourTitle">小满的 20 秒入门</h2><button class="dialog-close" id="closeTour" aria-label="关闭入门教程">×</button></div><div class="tour-body"><div class="tour-intro"><img src="assets/companion-listen.png" alt="小满"><p>你先唱，我陪你把声音变丰富。<small>无声动效教程 · 不会开始录音</small></p></div><div class="tour-stage" id="tourStage"></div><div class="tour-caption" aria-live="polite"><h3 id="tourSceneTitle"></h3><p id="tourSceneCopy"></p></div><div class="tour-progress" aria-hidden="true"><i id="tourProgress"></i></div><nav class="tour-steps" aria-label="教程章节">'+scenes.map((s,i)=>`<button data-scene="${i}" aria-label="第 ${i+1} 步：${s.label}"><b>0${i+1}</b>${s.label}</button>`).join('')+'</nav><div class="tour-controls"><div><button id="tourPlay">暂停</button><button id="tourReplay">重播 ↺</button><span id="tourClock">00:00 / 00:20</span></div><button id="tourStart" class="primary">我也来唱 →</button></div></div>';
  document.body.append(dialog);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let elapsed=0,playing=false,frame=0,last=0,scene=-1,opener=null;
  function draw(){
    const current=Math.min(4,Math.floor(elapsed/4000));
    if(current!==scene){scene=current;const s=scenes[scene];$('tourStage').innerHTML=s.art;dialog.dataset.scene=String(scene);$('tourSceneTitle').textContent=s.title;$('tourSceneCopy').textContent=s.copy;dialog.querySelectorAll('[data-scene]').forEach((b,i)=>{if(i===scene)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current')})}
    $('tourProgress').style.width=`${elapsed/200}%`;
    $('tourClock').textContent=`00:${String(Math.floor(elapsed/1000)).padStart(2,'0')} / 00:20`;
    $('tourPlay').textContent=playing?'暂停':elapsed>=20000?'再看一遍':'播放';dialog.dataset.playing=String(playing);
  }
  function pause(){playing=false;cancelAnimationFrame(frame);frame=0;draw()}
  function tick(now){if(!playing||!dialog.open)return;elapsed=Math.min(20000,elapsed+Math.max(0,Math.min(200,now-last)));last=now;if(elapsed>=20000){pause();return}draw();frame=requestAnimationFrame(tick)}
  function play(){if(playing)return;if(elapsed>=20000)elapsed=0;playing=true;last=performance.now();draw();frame=requestAnimationFrame(tick)}
  function open(index=0){opener=document.activeElement;pause();elapsed=index*4000;scene=-1;dialog.showModal();draw();if(!reduced.matches)play()}
  $('openQuickTour').addEventListener('click',()=>open());
  document.querySelectorAll('[data-tour-scene]').forEach(b=>b.addEventListener('click',()=>open(Number(b.dataset.tourScene))));
  dialog.querySelectorAll('[data-scene]').forEach(b=>b.addEventListener('click',()=>{pause();elapsed=Number(b.dataset.scene)*4000;draw()}));
  $('tourPlay').addEventListener('click',()=>playing?pause():play());
  $('tourReplay').addEventListener('click',()=>{pause();elapsed=0;scene=-1;draw();if(!reduced.matches)play()});
  $('closeTour').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{pause();opener?.focus()});
  $('tourStart').addEventListener('click',()=>{dialog.close();$('navPopular').click()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)pause()});
  reduced.addEventListener('change',()=>{if(reduced.matches&&dialog.open)pause()});
})();
