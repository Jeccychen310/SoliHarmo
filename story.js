/* The companion responds to observable studio state; no invented conversation service. */
(() => {
 const $=id=>document.getElementById(id),card=$('companion');
 const chapters={'0':['序章 / 今天，把声音留在这里','“我是小满。你先唱，我会在你选的地方加入。”'],'-1':['01 / 选一首，今天的心情','“不着急，找到想唱的那一首。”'],'1':['02 / 留下你的旋律','“不用唱得完美。这一遍，只管唱你自己。”'],'2':['03 / 邀请另一条旋律','“点亮想合唱的句子，再选一种陪伴。”'],'3':['04 / 听见，我们的合唱','“主角还是你，我只是让声音多一点层次。”'],'4':['05 / 留住这一刻','“把我调轻一点，让你的声音站在前面。”']};
 const replies=['“我在。想从哪一句开始？”','“可以再唱一次，也可以喜欢这一遍。”','“给声音一点空间，慢慢来。”'];let greeting=0,last='';
 function sync(){
  const page=document.body.dataset.page||'0',state=card.dataset.state||'idle',key=page+state;
  const pose=state==='think'?'think':state==='sing'?'sing':['listen','mark'].includes(state)?'listen':'idle';
  for(const id of ['miniCompanion','companionPortrait']){const image=$(id),src=`assets/companion-${pose==='think'?'idle':pose}.png`;if(image.getAttribute('src')!==src)image.src=src;}
  document.body.dataset.companion=pose;
  if(last===key)return;last=key;
  const chapter=chapters[page]||chapters['0'];$('storyChapter').textContent=chapter[0];
  $('storyLine').textContent=['think','sing','listen','mark'].includes(state)?$('companionCopy').textContent:chapter[1];
 }
 new MutationObserver(sync).observe(card,{attributes:true,attributeFilter:['data-state'],subtree:true,childList:true});
 new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['data-page']});
 window.addEventListener('studio:navigate',sync);
 $('sayHello').addEventListener('click',()=>{$('storyLine').textContent=replies[greeting++%replies.length]});sync();
})();
