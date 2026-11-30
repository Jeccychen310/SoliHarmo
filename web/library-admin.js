'use strict';
(()=>{
 const $=id=>document.getElementById(id),core=window.SoliLibrary;
 let songs=[],current=null,filter='all',dirty=false,working=false,uploading=false,selected=-1,activeLine=-1,rows=[],toastTimer,renderedAudio=null;
 const player=$('calibrationAudio');
 function notify(message,error=false){$('libraryToast').textContent=message;$('libraryToast').classList.toggle('error',error);$('libraryToast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('libraryToast').classList.remove('visible'),error?8000:4200);}
 async function api(path,options={}){const response=await fetch('/api/library/'+path,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers},signal:AbortSignal.timeout(path.endsWith('/enrich')?75000:45000)});let data;try{data=await response.json();}catch{throw Error('服务器暂时没有回应，请稍后重试。');}if(!response.ok)throw Error(data.error||'操作没有完成，请重试。');return data;}
 function post(path,data){return api(path,{method:'POST',body:JSON.stringify(data)});}
 async function session(){
  $('retrySession').hidden=true;
  try{const state=await api('session');if(!state.admin){$('authTitle').textContent=state.authenticated?'这个账号还不是曲库管理员':'为你的曲库，留一把钥匙。';$('authMessage').textContent=state.authenticated?'请使用这个网站所有者的 ChatGPT 账号登录。':'登录后就可以上传素材、校准歌词和发布歌曲。';$('signIn').hidden=false;return;}
   if(!state.storage)throw Error('云端存储正在准备，请稍后重新连接。');$('authGate').hidden=true;$('workbench').hidden=false;await refresh();
  }catch(error){$('authTitle').textContent='曲库还没连接上';$('authMessage').textContent=error.message;$('retrySession').hidden=false;}
 }
 async function refresh(keep=true){const result=await api('songs');songs=result.songs;renderList();if(keep&&current&&!dirty){const next=songs.find(song=>song.id===current.id);if(next)setEditor(next);}return songs;}
 function upsert(song){const index=songs.findIndex(x=>x.id===song.id);if(index<0)songs.unshift(song);else songs[index]=song;renderList();}
 function renderList(){
  const query=core.normalize($('songSearch').value),visible=songs.filter(song=>(filter==='all'||filter==='published'&&song.published||filter==='draft'&&(!song.published||song.published.revision!==song.revision))&&(!query||core.normalize(song.title+song.artist).includes(query)));
  $('songCount').textContent=songs.length;$('listEmpty').hidden=visible.length>0;$('listEmpty').textContent=songs.length?'这里还没有符合条件的歌。':'曲库在等第一首歌。从上方放入素材开始吧。';
  $('songList').replaceChildren(...visible.map(song=>{
   const button=document.createElement('button');button.type='button';button.setAttribute('aria-current',String(current?.id===song.id));
   const img=document.createElement('img');img.src=song.coverUrl;img.alt='';img.loading='lazy';
   const info=document.createElement('span'),title=document.createElement('strong'),artist=document.createElement('small');title.textContent=song.title;artist.textContent=song.artist||'待补充歌手';info.append(title,artist);
   const badge=document.createElement('span');badge.className='song-status'+(song.published?' live':'');badge.textContent=song.published?(song.published.revision===song.revision?'已发布':'有新草稿'):'草稿';button.append(img,info,badge);
   button.onclick=()=>run(async()=>{if(dirty)await save();setEditor(await api('songs/'+song.id));});return button;
  }));
  document.querySelectorAll('[data-filter]').forEach(button=>button.setAttribute('aria-pressed',String(filter===button.dataset.filter)));
 }
 function setEditor(song){
  const changed=current?.id!==song.id;current=song;dirty=false;if(changed){player.pause();selected=-1;}
  $('emptyEditor').hidden=true;$('songEditor').hidden=false;$('editorTitle').textContent=song.title;$('saveState').textContent='已保存到云端';
  for(const [id,key] of [['titleInput','title'],['artistInput','artist'],['albumInput','album'],['editionInput','edition'],['sourceInput','source_note'],['lrcInput','lrc']])$(id).value=song[key]||'';
  $('offsetInput').value=(song.offset_ms||0)/1000;$('songCover').src=song.coverUrl;
  $('coverSource').textContent=song.cover_source==='手动上传'?'你的封面':song.cover_source?'自动匹配 · Apple Music':'SoliHarmo 默认封面';
  $('lyricsSource').textContent=song.lyrics_source?.startsWith('https://lrclib.net')?'来源：LRCLIB':song.lyrics_source||'';
  if(renderedAudio!==song.audioUrl){renderedAudio=song.audioUrl;if(song.audioUrl){player.src=song.audioUrl;player.load();}else{player.removeAttribute('src');player.load();}}
  $('reviewed').checked=false;$('unpublishSong').hidden=!song.published;$('publishSong').textContent=song.published?'更新到网站 ↗':'发布到曲库 ↗';
  $('publishNote').textContent=song.published?'网站仍使用上次发布的版本。校准后点击更新，才会替换线上内容。':'发布后，歌曲会出现在首页推荐和网站曲库。';
  $('audioReady').textContent=song.audio_id?'✓ 伴奏已上传':'伴奏待上传';$('audioReady').classList.toggle('missing',!song.audio_id);
  $('lyricsReady').textContent=song.lrc?'✓ LRC 已备好':'歌词待补齐';$('lyricsReady').classList.toggle('missing',!song.lrc);
  $('durationLabel').textContent=song.duration?'伴奏 '+core.formatTime(song.duration).slice(0,-4):'';
  if(changed){$('matchResults').hidden=true;$('lyricCandidates').replaceChildren();$('coverCandidates').replaceChildren();}
  renderLyrics();renderList();sync();
 }
 function formData(){return {revision:current.revision,title:$('titleInput').value,artist:$('artistInput').value,album:$('albumInput').value,edition:$('editionInput').value,source_note:$('sourceInput').value,lrc:$('lrcInput').value,offset_ms:Math.round(Number($('offsetInput').value||0)*1000),duration:current.duration,lyrics_source:current.lyrics_source};}
 async function save(){if(!current||!dirty)return current;if(!$('titleInput').value.trim())throw Error('先填写歌名，再保存这一首。');const saved=await api('songs/'+current.id,{method:'PUT',body:JSON.stringify(formData())});current=saved;dirty=false;upsert(saved);$('saveState').textContent='已保存到云端';return saved;}
 function changed(){if(!current)return;dirty=true;$('saveState').textContent='有未保存的修改';$('reviewed').checked=false;sync();}
 function sync(){
  const locked=working||uploading;
  for(const button of document.querySelectorAll('#songEditor button,#refreshList,#songList button'))button.disabled=locked;
  for(const input of document.querySelectorAll('#songEditor input,#songEditor textarea'))input.disabled=locked;
  const valid=current&&current.audio_id&&current.duration>0&&!core.inspectLyrics($('lrcInput').value,current.duration,Number($('offsetInput').value||0)).errors.length;
  $('publishSong').disabled=locked||!valid||!$('reviewed').checked;$('seekLine').disabled=locked||selected<0||!current?.audio_id;$('alignLine').disabled=locked||selected<0||!current?.audio_id;
  $('saveSong').disabled=locked||!dirty;$('batchFiles').disabled=locked;$('emptyUpload').disabled=locked;$('batchDrop').setAttribute('aria-disabled',String(locked));
 }
 async function run(fn,button){if(working||uploading)return;working=true;sync();button?.setAttribute('aria-busy','true');try{await fn();}catch(error){notify(error.message,true);}finally{working=false;button?.removeAttribute('aria-busy');sync();}}
 function renderLyrics(){
  const check=core.inspectLyrics($('lrcInput').value,current?.duration||0,Number($('offsetInput').value||0));rows=check.rows;activeLine=-1;if(selected>=rows.length)selected=-1;
  $('lyricPreview').replaceChildren(...rows.map((row,index)=>{const button=document.createElement('button');button.type='button';button.className=index===selected?'selected':'';const stamp=document.createElement('time');stamp.textContent=core.formatTime(row.at).slice(0,-1);const words=document.createElement('span');words.textContent=row.text||'♪';button.append(stamp,words);button.onclick=()=>{selected=index;for(const [i,node] of [...$('lyricPreview').children].entries())node.classList.toggle('selected',i===index);$('selectedLine').textContent=row.text||'已选择这一处';sync();};return button;}));
  if(!rows.length){const empty=document.createElement('p');empty.className='empty-copy';empty.textContent='补齐歌词后，就能在这里跟着伴奏校准。';$('lyricPreview').append(empty);}
  $('validationNotes').replaceChildren(...[...check.errors,...check.warnings].map(message=>{const p=document.createElement('p');p.textContent=message;return p;}));tick();sync();
 }
 function tick(){let index=-1;for(let i=0;i<rows.length;i++)if(rows[i].at<=player.currentTime)index=i;if(index===activeLine)return;activeLine=index;[...$('lyricPreview').children].forEach((node,i)=>node.classList.toggle('current',i===index));if(index>=0&&!player.paused){const node=$('lyricPreview').children[index];$('lyricPreview').scrollTo({top:node.offsetTop-$('lyricPreview').offsetTop-$('lyricPreview').clientHeight/2+node.clientHeight/2,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}}
 function uploadFile(song,file,kind,onProgress){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST',`/api/library/songs/${song.id}/assets?kind=${kind}`);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.setRequestHeader('X-File-Name',encodeURIComponent(file.name));xhr.setRequestHeader('X-Song-Revision',String(song.revision));xhr.timeout=180000;xhr.upload.onprogress=event=>{if(event.lengthComputable)onProgress?.(Math.round(event.loaded/event.total*100));};xhr.onerror=()=>reject(Error('网络中断，素材未上传完成。'));xhr.ontimeout=()=>reject(Error('上传超时，请重试。'));xhr.onload=()=>{let data;try{data=JSON.parse(xhr.responseText);}catch{return reject(Error('上传没有完成，请重试。'));}xhr.status>=200&&xhr.status<300?resolve(data):reject(Error(data.error||'上传失败'));};xhr.send(file);});}
 async function getDuration(file){return new Promise((resolve,reject)=>{const audio=new Audio(),url=URL.createObjectURL(file);let timer;const done=(error,value)=>{clearTimeout(timer);audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url);error?reject(error):resolve(value);};audio.onloadedmetadata=()=>Number.isFinite(audio.duration)&&audio.duration>0&&audio.duration<=1800?done(null,audio.duration):done(Error('伴奏时长无效或超过 30 分钟。'));audio.onerror=()=>done(Error('浏览器无法播放这个音频，请转换为 MP3 或 M4A。'));timer=setTimeout(()=>done(Error('无法读取音频时长，请检查文件。')),12000);audio.preload='metadata';audio.src=url;});}
 function limitFile(file,kind){const limits={audio:32,cover:8,lyrics:.5};if(file.size>limits[kind]*1024*1024)throw Error(`${file.name} 超过${limits[kind]} MB，请压缩后上传。`);}
 async function persistMetadata(song,fields={}){return api('songs/'+song.id,{method:'PUT',body:JSON.stringify({...song,...fields,revision:song.revision})});}
 async function batch(files){
  if(working||uploading||!files.length)return;if(files.length>150){notify('一次最多放入 150 个素材文件。',true);return;}
  working=true;sync();try{await save();}catch(error){working=false;sync();notify(error.message,true);return;}working=false;uploading=true;sync();
  const {groups,rejected}=core.groupFiles(files);$('batchDetails').hidden=false;$('batchDetails').open=true;$('batchQueue').replaceChildren();let completed=0,failed=0;
  if(rejected.length){const li=document.createElement('li');li.className='error';li.textContent='未导入的文件格式：'+rejected.join('、');$('batchQueue').append(li);}
  const entries=groups.map(group=>{const li=document.createElement('li'),name=document.createElement('strong'),status=document.createElement('span');name.textContent=group.title;status.textContent='等待入库';li.append(name,status);$('batchQueue').append(li);return {group,li,status,song:null};});
  for(const item of entries){const {group,li,status}=item;
   try{
    if(group.conflicts.length)throw Error(group.conflicts.join(' '));for(const [kind,file] of Object.entries(group.files))limitFile(file,kind);
    if(group.files.lyrics){const raw=await group.files.lyrics.text();group.title=raw.match(/\[ti:([^\]]+)\]/i)?.[1]||group.title;group.artist=raw.match(/\[ar:([^\]]+)\]/i)?.[1]||group.artist;}
    status.textContent='正在建立草稿…';let song=await post('songs',{title:group.title,artist:group.artist});item.song=song;
    const duration=group.files.audio?await getDuration(group.files.audio):0;
    for(const kind of ['audio','lyrics','cover'])if(group.files[kind]){song=await uploadFile(song,group.files[kind],kind,percent=>status.textContent=`上传${{audio:'伴奏',lyrics:'歌词',cover:'封面'}[kind]} ${percent}%`);item.song=song;}
    song=await persistMetadata(song,{duration});item.song=song;
    if(!song.lrc||!song.cover_id){status.textContent='正在补齐歌词与封面…';try{const match=await post(`songs/${song.id}/enrich`,{revision:song.revision});song=match.song;item.match=match;}catch{}}
    item.song=song;upsert(song);completed++;status.textContent=(!song.lrc?'待补歌词 · ':'')+'已存云端，待校准';const open=document.createElement('button');open.type='button';open.textContent='校准 ↗';open.onclick=()=>run(async()=>{await save();setEditor(await api('songs/'+item.song.id));if(item.match)showMatches(item.match);$('editor').scrollIntoView({behavior:'smooth',block:'start'});});li.append(open);
   }catch(error){failed++;li.classList.add('error');status.textContent=error.message;if(item.song){upsert(item.song);const open=document.createElement('button');open.type='button';open.textContent='继续补齐';open.onclick=()=>run(async()=>{await save();setEditor(await api('songs/'+item.song.id));});li.append(open);}}
   $('batchSummary').textContent=`${completed+failed} / ${groups.length} 首 · 已入库 ${completed} · 待处理 ${failed}`;
  }
  uploading=false;sync();try{await refresh(false);if(!current&&entries.find(item=>item.song))setEditor(await api('songs/'+entries.find(item=>item.song).song.id));}catch(error){notify(error.message,true);}
  notify(`已入库 ${completed} 首${failed?`，${failed} 首需要补齐`:''}。试听校准后就能发布。`,failed>0);$('batchFiles').value='';
 }
 function showMatches(result){
  $('matchResults').hidden=!result.lyrics.length&&!result.covers.length;
  $('lyricCandidates').replaceChildren(...result.lyrics.map(candidate=>{const row=document.createElement('div');row.className='candidate-row';const info=document.createElement('span');info.textContent=`${candidate.title} · ${candidate.artist} · ${core.formatTime(candidate.duration).slice(0,-4)}${candidate.match.exact?' · 版本匹配':' · 请核对版本'}`;const button=document.createElement('button');button.type='button';button.textContent='使用歌词';button.onclick=()=>run(async()=>{await save();current=await persistMetadata(current,{lrc:candidate.lrc,lyrics_source:candidate.source,offset_ms:0});upsert(current);setEditor(current);notify('歌词已填入，请试听校准。');},button);row.append(info,button);return row;}));
  $('coverCandidates').replaceChildren(...result.covers.map(candidate=>{const button=document.createElement('button');button.type='button';const img=document.createElement('img');img.src=candidate.url;img.alt=candidate.album;img.loading='lazy';img.referrerPolicy='no-referrer';const text=document.createElement('span');text.textContent=candidate.album;const artist=document.createElement('small');artist.textContent=candidate.artist;button.append(img,text,artist);button.onclick=()=>run(async()=>{await save();const updated=await post(`songs/${current.id}/cover`,{revision:current.revision,url:candidate.url,source:candidate.source});upsert(updated);setEditor(updated);notify('封面已保存到云端。');},button);return button;}));
  if(result.messages.length)notify(result.messages.join(' '));
 }
 async function replace(kind,file){if(!file)return;limitFile(file,kind);await save();let duration=0;if(kind==='audio')duration=await getDuration(file);const updated=await uploadFile(current,file,kind,percent=>$('saveState').textContent=`上传 ${percent}%`);current=updated;if(kind==='audio')current=await persistMetadata(current,{duration});upsert(current);setEditor(current);notify('素材已保存，校准后再发布到网站。');}
 $('retrySession').onclick=session;$('refreshList').onclick=()=>run(async()=>{await save();await refresh();notify('曲库已刷新。');});
 $('batchFiles').onchange=event=>batch([...event.target.files]);$('emptyUpload').onclick=()=>$('batchFiles').click();
 const drop=$('batchDrop');drop.onkeydown=event=>{if(['Enter',' '].includes(event.key)&&!working&&!uploading){event.preventDefault();$('batchFiles').click();}};
 drop.ondragover=event=>{event.preventDefault();if(!working&&!uploading)drop.classList.add('dragging');};drop.ondragleave=()=>drop.classList.remove('dragging');drop.ondrop=event=>{event.preventDefault();drop.classList.remove('dragging');batch([...event.dataTransfer.files]);};
 $('songSearch').oninput=renderList;document.querySelectorAll('[data-filter]').forEach(button=>button.onclick=()=>{filter=button.dataset.filter;renderList();});
 for(const id of ['titleInput','artistInput','albumInput','editionInput','sourceInput'])$(id).oninput=changed;
 $('lrcInput').oninput=()=>{changed();renderLyrics();};$('offsetInput').oninput=()=>{changed();renderLyrics();};
 $('earlier').onclick=()=>{if(Number($('offsetInput').value)>-120){$('offsetInput').value=Math.max(-120,Math.round((Number($('offsetInput').value)-.25)*1000)/1000);changed();renderLyrics();}};
 $('later').onclick=()=>{if(Number($('offsetInput').value)<120){$('offsetInput').value=Math.min(120,Math.round((Number($('offsetInput').value)+.25)*1000)/1000);changed();renderLyrics();}};
 $('seekLine').onclick=()=>{if(selected>=0){player.currentTime=Math.max(0,rows[selected].at-1);player.play().catch(()=>notify('请点播放按钮开始试听。'));}};
 $('alignLine').onclick=()=>{if(selected<0)return;const offset=Number($('offsetInput').value)+player.currentTime-rows[selected].at;if(Math.abs(offset)>120){notify('偏移超过两分钟，请检查是否为同一个伴奏版本。',true);return;}$('offsetInput').value=Math.round(offset*1000)/1000;changed();renderLyrics();notify('已对齐这一句，其他歌词一起平移。');};
 player.ontimeupdate=tick;player.onseeked=tick;player.onerror=()=>{if(current?.audio_id)notify('伴奏未能播放，请刷新或更换音频。',true);};
 $('saveSong').onclick=()=>run(async()=>{await save();notify('草稿已保存，网站仍保留上次发布的版本。');},$('saveSong'));
 $('enrichSong').onclick=()=>run(async()=>{await save();const result=await post(`songs/${current.id}/enrich`,{revision:current.revision,searchAll:true});upsert(result.song);setEditor(result.song);showMatches(result);if(!result.messages.length)notify('已完成匹配，请试听并核对版本。');},$('enrichSong'));
 $('reviewed').onchange=sync;
 $('songEditor').onsubmit=event=>{event.preventDefault();run(async()=>{const confirmed=$('reviewed').checked;if(!confirmed)return;await save();const published=await post(`songs/${current.id}/publish`,{revision:current.revision,confirmed});upsert(published);setEditor(published);notify('已发布！现在可以到网站里唱这首歌了。');},$('publishSong'));};
 $('unpublishSong').onclick=()=>run(async()=>{await save();const updated=await post(`songs/${current.id}/unpublish`,{revision:current.revision});upsert(updated);setEditor(updated);notify('已从网站下架，素材和草稿仍保留。');},$('unpublishSong'));
 for(const [id,kind] of [['replaceAudio','audio'],['replaceCover','cover'],['replaceLyrics','lyrics']])$(id).onchange=event=>{const file=event.target.files[0];event.target.value='';run(()=>replace(kind,file));};
 window.addEventListener('beforeunload',event=>{if(dirty||uploading){event.preventDefault();event.returnValue='';}});
 session();
})();
