/* Shared, deterministic catalog parsing. Runs in browsers and the library Worker. */
(function(root){
 'use strict';
 function normalize(value){return String(value||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');}
 function parseLrc(text,offset=0){
  const rows=[];let embedded=0;
  const match=String(text).match(/\[offset:([+-]?\d+)\]/i);if(match)embedded=Number(match[1])/1000;
  for(const line of String(text).replace(/\\\s*$/gm,'').split(/\r?\n/)){
   const stamps=[...line.matchAll(/\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g)];
   const words=line.replace(/\[[^\]]*\]/g,'').replace(/^\*\*|\*\*$/g,'').trim();
   for(const stamp of stamps){const at=Number(stamp[1])*60+Number(stamp[2])+Number('0.'+(stamp[3]||'0'))+embedded+offset;rows.push({at:Math.round(at*1000)/1000,text:words.replace(/<\d{1,3}:[\d.:]+>/g,''),rawText:words});}
  }
  return rows.sort((a,b)=>a.at-b.at);
 }
 function formatTime(seconds){const ms=Math.max(0,Math.round(seconds*1000));return `${String(Math.floor(ms/60000)).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}.${String(ms%1000).padStart(3,'0')}`;}
 function calibratedLrc(text,offset){const embedded=Number(String(text).match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)/1000;return parseLrc(text,offset).map(row=>`[${formatTime(row.at)}]${row.rawText.replace(/<(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?>/g,(_,m,s,f)=>`<${formatTime(Number(m)*60+Number(s)+Number('0.'+(f||'0'))+embedded+offset)}>` )}`).join('\n');}
 function inspectLyrics(text,duration,offset=0){
  const rows=parseLrc(text,offset),words=rows.filter(row=>row.text),errors=[],warnings=[];
  if(!words.length)errors.push('需要带时间戳的 LRC 歌词。');
  if(rows.some(row=>row.at<0))errors.push('有歌词被提前到歌曲开始之前，请调整偏移。');
  if(duration&&rows.some(row=>row.at>duration+2))errors.push('有歌词时间超过伴奏时长，请确认歌曲版本。');
  if(duration&&words.length&&words.at(-1).at<duration*.65)warnings.push('歌词可能只覆盖前半段，请试听确认或补充。');
  return {rows,errors,warnings};
 }
 function fileInfo(name){
  let base=String(name).replace(/\.[^.]+$/,'').normalize('NFKC').replace(/\s*[（(](伴奏|纯伴奏|instrumental|伴唱|歌词|封面)[)）]\s*/gi,'').trim();
  let title=base,artist='';const quoted=base.match(/《(.+?)》\s*(.*)/);
  if(quoted){title=quoted[1];artist=quoted[2].trim();}
  else {const pieces=base.split(/\s+-\s+/);if(pieces.length===2){title=pieces[0];artist=pieces[1];}}
  const ext=String(name).split('.').at(-1).toLowerCase();const kind=/^(mp3|m4a|wav|ogg|flac|aac)$/.test(ext)?'audio':ext==='lrc'?'lyrics':/^(png|jpe?g|webp)$/.test(ext)?'cover':null;
  return {title:title.trim(),artist,kind,key:normalize(title)};
 }
 function groupFiles(files){
  const groups=new Map(),rejected=[];
  for(const file of files){const info=fileInfo(file.name);if(!info.kind){rejected.push(file.name);continue;}
   let group=groups.get(info.key);if(!group){group={title:info.title,artist:info.artist,files:{},conflicts:[]};groups.set(info.key,group);}
   if(!group.artist)group.artist=info.artist;
   if(group.files[info.kind])group.conflicts.push(`${file.name}：同名${info.kind==='audio'?'伴奏':info.kind==='lyrics'?'歌词':'封面'}重复，请分开导入不同版本。`);
   else group.files[info.kind]=file;
  }
  return {groups:[...groups.values()],rejected};
 }
 function matchScore(candidate,song){
  const title=normalize(candidate.trackName)===normalize(song.title),artist=normalize(candidate.artistName)===normalize(song.artist);
  const delta=Math.abs(Number(candidate.duration||0)-Number(song.duration||0));
  return {exact:title&&artist&&!!song.artist&&!!song.duration&&delta<=2,title,artist,delta};
 }
 const api={normalize,parseLrc,formatTime,calibratedLrc,inspectLyrics,fileInfo,groupFiles,matchScore};
 root.SoliLibrary=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
