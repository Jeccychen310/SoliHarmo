/* Xiaoman reacts to real studio state. Replies are local, preset microcopy. */
(() => {
 const $=id=>document.getElementById(id),card=$('companion'),body=document.body;
 const chapters={'0':['序章 / 今天，把声音留在这里','“我是小满。你先唱，我会在你选的地方加入。”'],'-1':['01 / 选一首，今天的心情','“不着急，找到想唱的那一首。”'],'1':['02 / 留下你的旋律','“不用唱得完美。这一遍，只管唱你自己。”'],'2':['03 / 邀请另一条旋律','“点亮想合唱的字词，再选一种陪伴。”'],'3':['04 / 听见，我们的合唱','“主角还是你，我只是让声音多一点层次。”'],'4':['05 / 留住这一刻','“把我调轻一点，让你的声音站在前面。”']};
 const replies=['“嗯，我在听。今天想唱哪首？”','“第一句交给你，我在这里。”','“不用一次唱好，慢慢来。”'];
 let greeting=0,last='',emoteTimer=null,reply='',quiet=false;
 try{quiet=localStorage.getItem('studio.companion.quiet')==='true'}catch{}
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const frames=[];
 function makePortrait(image,host){
  const button=document.createElement('button');button.type='button';button.className='companion-touch';button.setAttribute('aria-label','轻轻叫醒小满');button.title='点一下，和小满打招呼';
  image.before(button);button.append(image);button.addEventListener('click',()=>greet());
  const fx=document.createElement('span');fx.className='companion-effects';fx.setAttribute('aria-hidden','true');
  for(const [className,text] of [['companion-aura',''],['companion-note note-one','♪'],['companion-note note-two','♫'],['companion-note note-three','♪'],['companion-heart heart-one','♡'],['companion-heart heart-two','♡'],['companion-heart heart-three','✧'],['companion-thought','···']]){const el=document.createElement('span');el.className=className;el.textContent=text;fx.append(el)}
  button.append(fx);host.classList.add('companion-stage');frames.push(button);
 }
 const hero=document.querySelector('.player-decoration');hero.removeAttribute('aria-hidden');makePortrait(hero.querySelector('img'),hero);
 makePortrait($('companionPortrait'),card.querySelector('.art'));
 const bubble=document.createElement('p');bubble.className='companion-reply';bubble.hidden=true;hero.append(bubble);
 const actions=document.createElement('div');actions.className='companion-actions';
 const heart=document.createElement('button');heart.type='button';heart.className='companion-kind';heart.textContent='♡ 给小满一颗心';heart.addEventListener('click',()=>greet('heart'));actions.append(heart);card.append(actions);
 const motion=document.createElement('button');motion.type='button';motion.id='companionMotion';motion.className='companion-motion';motion.setAttribute('aria-label','静静陪伴：减少小满的动效');$('sayHello').after(motion);
 function syncMotion(){body.dataset.companionQuiet=String(quiet||reduced.matches);motion.setAttribute('aria-pressed',String(quiet));motion.textContent=quiet?'静静陪伴 · 开':'静静陪伴';motion.title=reduced.matches?'已跟随系统减少动态效果':'开启动效或静静陪伴'}
 motion.addEventListener('click',()=>{quiet=!quiet;try{localStorage.setItem('studio.companion.quiet',String(quiet))}catch{}syncMotion()});reduced.addEventListener('change',syncMotion);syncMotion();
 // Warm the existing transparent portraits to avoid a blank first reaction.
 for(const pose of ['listen','sing']){const image=new Image();image.src=`assets/companion-${pose}.png`}
 function clearGreeting(){clearTimeout(emoteTimer);emoteTimer=null;reply='';delete body.dataset.companionEmote;bubble.hidden=true}
 function greet(kind='hello'){
  const state=card.dataset.state||'idle';
  if(['listen','mark','think','sing'].includes(state)){
   $('storyLine').textContent=state==='think'?'“正在把和声织好，再等我一下。”':state==='sing'?'“这一句，我们一起唱。”':'“我在认真听，你继续唱。”';return;
  }
  clearGreeting();body.dataset.companionEmote=kind;
  reply=kind==='heart'?'“收到啦。把这份暖意，留在下一句里。”':replies[greeting++%replies.length];
  bubble.textContent=reply;bubble.hidden=false;$('storyLine').textContent=reply;
  paintPose(state);
  emoteTimer=setTimeout(()=>{clearGreeting();last='';sync()},3800);
 }
 function paintPose(state){
  const pose=state==='think'?'think':state==='sing'?'sing':['listen','mark'].includes(state)?'listen':'idle';
  const visual=body.dataset.companionEmote?'listen':pose==='think'?'idle':pose;
  for(const image of [$('miniCompanion'),$('companionPortrait'),hero.querySelector('img')]){const src=`assets/companion-${visual}.png`;if(image.getAttribute('src')!==src)image.src=src}
  body.dataset.companion=pose;body.dataset.companionActivity=state;
  for(const button of frames)button.setAttribute('aria-label',['listen','mark'].includes(state)?'小满正在聆听':state==='think'?'小满正在准备和声':state==='sing'?'小满正在合唱':'轻轻叫醒小满');
 }
 function sync(){
  const page=body.dataset.page||'0',state=card.dataset.state||'idle',key=page+state;
  if(last!==key)clearGreeting();
  paintPose(state);syncLevel();
  if(last===key)return;last=key;
  const chapter=chapters[page]||chapters['0'];$('storyChapter').textContent=chapter[0];
  $('storyLine').textContent=['think','sing','listen','mark'].includes(state)?$('companionCopy').textContent:chapter[1];
 }
 // Read the same real microphone level as the visible meter. No microphone is
 // opened here; idle, permission errors and stopped recording always clear it.
 function syncLevel(){
  const listening=['listen','mark'].includes(card.dataset.state),meter=$('micInputMeter').dataset.state;
  const value=listening&&['active','quiet','hot'].includes(meter)?Number($('micLevelGauge').getAttribute('aria-valuenow')):0;
  body.style.setProperty('--companion-level',String(Number.isFinite(value)?Math.max(0,Math.min(1,value/100)):0));
 }
 new MutationObserver(sync).observe(card,{attributes:true,attributeFilter:['data-state'],subtree:true,childList:true});
 new MutationObserver(sync).observe(body,{attributes:true,attributeFilter:['data-page']});
 new MutationObserver(syncLevel).observe($('micLevelGauge'),{attributes:true,attributeFilter:['aria-valuenow']});
 new MutationObserver(syncLevel).observe($('micInputMeter'),{attributes:true,attributeFilter:['data-state']});
 window.addEventListener('studio:navigate',()=>{clearGreeting();last='';sync()});
 $('sayHello').addEventListener('click',()=>greet());
 document.addEventListener('visibilitychange',()=>{if(document.hidden){clearGreeting();last='';sync()}body.dataset.companionHidden=String(document.hidden)});
 sync();
})();
