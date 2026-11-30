/* Editorial discovery is separate from streaming popularity or listening counts. */
'use strict';
(() => {
 const $=id=>document.getElementById(id);
 const recommendations=[7,6,0,1],classics=[0,1,4,3,5];
 let filter='all',loading=null;
 const meta=index=>builtInSongs[index]||acapellaSongs[index];
 function buttonFor(index,kind){
  const song=meta(index),button=document.createElement('button');
  button.type='button';button.dataset.singSong=String(index);
  button.className=kind==='chart'?'chart-song':'song-start';
  button.setAttribute('aria-label',`${song.acapella?'清唱':'录唱'}《${song.title}》 · ${song.artist}`);
  button.innerHTML=kind==='chart'?'<span class="chart-action">清唱 <span aria-hidden="true">↗</span></span>':`<span class="song-play-icon" aria-hidden="true">${song.acapella?'♪':'▷'}</span><span>${song.acapella?'清唱这首':'就唱这首'}</span><span class="song-start-arrow" aria-hidden="true">↗</span>`;
  button.addEventListener('click',()=>start(index,button));return button;
 }
 async function start(index,button){
  if(busy||recording||generating||loading!==null)return;
  const song=meta(index);loading=index;
  button.classList.add('is-loading');button.setAttribute('aria-busy','true');
  $('discoveryStatus').textContent=song.acapella?`正在打开《${song.title}》的清唱房…`:`正在准备《${song.title}》的伴奏与歌词…`;
  sync();
  try{
   if(song.acapella){if(!startAcapella(index))$('discoveryStatus').textContent='这一遍还在，准备好再换歌。';}
   else{await loadBuiltInSong(index);if(document.body.dataset.page==='0')$('discoveryStatus').textContent=$('homeStatus').textContent||'仍保留当前片段，准备好再换歌。';}
  }catch(error){$('discoveryStatus').textContent='还没准备好这首歌，请再试一次。';}
  finally{loading=null;button.classList.remove('is-loading');button.removeAttribute('aria-busy');sync();}
 }
 function renderCards(){
  const indices=filter==='backing'?[7,6]:filter==='acapella'?classics:recommendations;
  $('discoveryCards').replaceChildren(...indices.map((index,order)=>{
   const song=meta(index),card=document.createElement('article');card.className='song-card';card.dataset.song=String(index);card.style.setProperty('--song-order',order);
   const artwork=document.createElement('div');artwork.className='song-art';
   const vinyl=document.createElement('span');vinyl.className='song-vinyl';vinyl.setAttribute('aria-hidden','true');
   const sleeve=document.createElement('div');sleeve.className='song-sleeve';
   const image=document.createElement('img');image.src=song.cover;image.alt=`《${song.title}》歌曲意象插画`;image.width=240;image.height=240;image.decoding='async';
   sleeve.append(image);artwork.append(vinyl,sleeve);
   const tag=document.createElement('span');tag.className='song-cover-tag';tag.textContent=song.acapella?'经典重唱':'伴奏已备好';artwork.append(tag);
   const info=document.createElement('div');info.className='song-info';
   const title=document.createElement('h3');title.textContent=song.title;
   const artist=document.createElement('p');artist.textContent=song.artist;
   const note=document.createElement('span');note.className='song-mode';note.textContent=song.acapella?'清唱模式 · 暂无伴奏':'内置伴奏 + LRC 歌词';
   info.append(title,artist,note);card.append(artwork,info,buttonFor(index,'card'));return card;
  }));
  for(const button of document.querySelectorAll('[data-song-filter]'))button.setAttribute('aria-pressed',String(button.dataset.songFilter===filter));
  sync();
 }
 function renderChart(){
  $('discoveryChart').replaceChildren(...classics.map((index,order)=>{
   const song=meta(index),item=document.createElement('li'),button=buttonFor(index,'chart');
   const rank=document.createElement('span');rank.className='chart-rank';rank.textContent=String(order+1).padStart(2,'0');rank.setAttribute('aria-hidden','true');
   const img=document.createElement('img');img.src=song.cover;img.alt='';img.width=48;img.height=48;img.loading='lazy';
   const info=document.createElement('span');info.className='chart-info';
   const title=document.createElement('strong');title.textContent=song.title;
   const artist=document.createElement('small');artist.textContent=song.artist;
   const heat=document.createElement('span');heat.className='chart-heat';heat.textContent='✦ '+song.tag;
   info.append(title,artist,heat);button.prepend(rank,img,info);item.append(button);return item;
  }));
 }
 function sync(){
  const locked=busy||!!recording||generating||loading!==null;
  for(const button of document.querySelectorAll('[data-sing-song],[data-song-filter],#discoveryLibrary'))button.disabled=locked;
 }
 for(const button of document.querySelectorAll('[data-song-filter]'))button.addEventListener('click',()=>{
  filter=button.dataset.songFilter;renderCards();
  $('discoveryStatus').textContent=filter==='backing'?'这两首已备好伴奏和歌词，选中就能录唱。':filter==='acapella'?'这些经典可以直接清唱，暂未内置伴奏和歌词。':'从一首歌开始，给自己一点回应。';
 });
 $('discoveryLibrary').addEventListener('click',openSongLibrary);
 window.addEventListener('studio:state',sync);
 window.addEventListener('studio:navigate',event=>{if(event.detail.step===0&&loading===null)$('discoveryStatus').textContent='从一首歌开始，给自己一点回应。';});
 renderCards();renderChart();sync();
})();
