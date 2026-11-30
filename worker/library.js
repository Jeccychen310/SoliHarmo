import '../web/library-core.js';
const core=globalThis.SoliLibrary;
export const LIMITS={audio:32*1024*1024,cover:8*1024*1024,lyrics:512*1024,json:768*1024};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function fail(message,status=400){const error=new Error(message);error.status=status;throw error;}
export function adminIdentity(request,env){
 const id=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email')?.toLowerCase();
 const ids=String(env.LIBRARY_ADMIN_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
 const emails=String(env.LIBRARY_ADMIN_EMAILS||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
 return id&&(ids.includes(id)||email&&emails.includes(email))?{id,email}:null;
}
function requireAdmin(request,env){const user=adminIdentity(request,env);if(!user)fail(request.headers.get('oai-authenticated-user-id')?'此账号没有曲库管理权限。':'请先登录曲库管理员账号。',request.headers.get('oai-authenticated-user-id')?403:401);return user;}
function mutationGuard(request){if(request.headers.get('Origin')!==new URL(request.url).origin)fail('请从本站工作台提交操作。',403);}
async function boundedBody(request,limit){
 const declared=Number(request.headers.get('Content-Length'));if(declared>limit)fail('文件太大，请压缩后重试。',413);
 if(!request.body)return new Uint8Array();const reader=request.body.getReader(),chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();fail('文件太大，请压缩后重试。',413);}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return bytes;
}
async function readJSON(request){if(!request.headers.get('Content-Type')?.includes('application/json'))fail('需要 JSON 数据。',415);try{return JSON.parse(new TextDecoder().decode(await boundedBody(request,LIMITS.json)));}catch(e){if(e.status)throw e;fail('数据格式不正确。');}}
const text=(value,max)=>String(value??'').trim().slice(0,max);
async function getSong(db,id){const song=await db.prepare('SELECT * FROM library_songs WHERE id = ?').bind(id).first();if(!song)fail('没有找到这首歌。',404);return song;}
function draftView(song){return {...song,published_json:undefined,published:song.published_json?JSON.parse(song.published_json):null,audioUrl:song.audio_id?`/api/library/assets/${song.audio_id}`:null,coverUrl:song.cover_id?`/api/library/assets/${song.cover_id}`:`/api/catalog/cover/${song.id}`};}
export function sniff(bytes,kind){
 const ascii=(a,b)=>String.fromCharCode(...bytes.slice(a,b));
 if(kind==='cover'){
  if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if(bytes.length>8&&ascii(1,4)==='PNG'&&bytes[0]===137)return 'image/png';
  if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')return 'image/webp';
 }else{
  if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WAVE')return 'audio/wav';
  if(ascii(4,8)==='ftyp')return 'audio/mp4';
  if(ascii(0,4)==='fLaC')return 'audio/flac';
  if(ascii(0,4)==='OggS')return 'audio/ogg';
  if(ascii(0,3)==='ID3'||bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0)return 'audio/mpeg';
 }
 fail(kind==='cover'?'请使用真实的 JPG、PNG 或 WebP 图片。':'未识别出音频格式，请使用 MP3、M4A、WAV、FLAC 或 OGG。',415);
}
async function saveAsset(env,song,bytes,kind,filename){
 const mime=sniff(bytes,kind),sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(kind==='audio'){
  const duplicate=await env.DB.prepare('SELECT a.song_id,s.title FROM library_assets a JOIN library_songs s ON s.id=a.song_id WHERE a.sha256=? AND a.kind=? AND a.song_id<>? LIMIT 1').bind(sha256,kind,song.id).first();
  if(duplicate)fail(`这份伴奏已在曲库中：《${duplicate.title}》。请打开原条目继续编辑。`,409);
 }
 const id=crypto.randomUUID(),key=`library/${song.id}/${kind}/${id}`;
 await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:mime},customMetadata:{sha256}});
 try{await env.DB.prepare('INSERT INTO library_assets (id,song_id,kind,object_key,mime,bytes,sha256,filename,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(id,song.id,kind,key,mime,bytes.byteLength,sha256,filename,new Date().toISOString()).run();}catch(e){await env.BUCKET.delete(key);throw e;}
 return id;
}
async function commit(env,song,fields,revision){
 if(Number(revision)!==song.revision)fail('这首歌已在另一个窗口更新。请刷新后再编辑。',409);
 const allowed=['title','artist','album','edition','duration','lrc','offset_ms','audio_id','cover_id','lyrics_source','cover_source','source_note','published_json','published_at'];
 const keys=Object.keys(fields);if(keys.some(key=>!allowed.includes(key)))throw Error('Invalid field');
 const result=await env.DB.prepare(`UPDATE library_songs SET ${keys.map(key=>`${key}=?`).join(',')},revision=revision+1,updated_at=? WHERE id=? AND revision=?`).bind(...keys.map(key=>fields[key]),new Date().toISOString(),song.id,song.revision).run();
 if(!result.meta.changes)fail('内容刚刚发生了变化，请刷新重试。',409);
 return draftView(await getSong(env.DB,song.id));
}
function xml(value){return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]));}
function fallbackCover(song){return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs><pattern id="g" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="#8695a2" opacity=".2"/></pattern></defs><rect width="600" height="600" fill="#dce3e4"/><rect width="600" height="600" fill="url(#g)"/><rect x="28" y="28" width="544" height="544" fill="none" stroke="#8794a1"/><circle cx="300" cy="230" r="122" fill="#39465d"/><circle cx="300" cy="230" r="87" fill="none" stroke="#647389" stroke-width="3"/><circle cx="300" cy="230" r="37" fill="#c8aeb2"/><circle cx="300" cy="230" r="8" fill="#eae6dd"/><text x="300" y="435" text-anchor="middle" font-size="${song.title.length>12?24:36}" fill="#354257" font-family="sans-serif">${xml(song.title.slice(0,24))}</text><text x="300" y="478" text-anchor="middle" font-size="22" fill="#657084" font-family="sans-serif">${xml(song.artist.slice(0,24)||'留一首歌给自己')}</text><text x="300" y="540" text-anchor="middle" font-size="15" letter-spacing="4" fill="#788699" font-family="sans-serif">SOLIHARMO</text></svg>`;}
async function serveAsset(request,env,id){
 const asset=await env.DB.prepare('SELECT a.*,s.published_json FROM library_assets a JOIN library_songs s ON s.id=a.song_id WHERE a.id=?').bind(id).first();
 if(!asset)fail('素材不存在。',404);
 const live=asset.published_json?JSON.parse(asset.published_json):null;
 if(!adminIdentity(request,env)&&live?.audioId!==id&&live?.coverId!==id)fail('素材尚未发布。',404);
 if(!['GET','HEAD'].includes(request.method))fail('不支持此操作。',405);
 const head=await env.BUCKET.head(asset.object_key);if(!head)fail('素材暂不可用。',404);
 const headers=new Headers({'Content-Type':asset.mime,'Content-Length':String(head.size),'Accept-Ranges':'bytes','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','ETag':head.httpEtag});
 let range;const raw=request.headers.get('Range');
 if(raw){const match=/^bytes=(\d*)-(\d*)$/.exec(raw);if(!match||(!match[1]&&!match[2]))return new Response(null,{status:416,headers:{'Content-Range':`bytes */${head.size}`}});
  let from=match[1]?Number(match[1]):Math.max(0,head.size-Number(match[2])),to=match[1]?(match[2]?Math.min(Number(match[2]),head.size-1):head.size-1):head.size-1;
  if(from>to||from>=head.size)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${head.size}`}});
  range={offset:from,length:to-from+1};headers.set('Content-Range',`bytes ${from}-${to}/${head.size}`);headers.set('Content-Length',String(range.length));
 }
 if(request.method==='HEAD')return new Response(null,{status:range?206:200,headers});
 const object=await env.BUCKET.get(asset.object_key,range?{range}:undefined);if(!object)fail('素材暂不可用。',404);
 return new Response(object.body,{status:range?206:200,headers});
}
async function externalJSON(url){
 const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'SoliHarmo/1.0 (song-library)'},signal:AbortSignal.timeout(12000)});
 if(response.status===404)return null;if(!response.ok)throw Error(`来源暂不可用（${response.status}）`);
 return JSON.parse(new TextDecoder().decode(await boundedBody(response,2*1024*1024)));
}
async function findLyrics(song){
 const url=new URL('https://lrclib.net/api/get');url.search=new URLSearchParams({track_name:song.title,artist_name:song.artist,album_name:song.album,duration:String(song.duration)});
 let records=[];try{const exact=await externalJSON(url);if(exact?.syncedLyrics)records.push(exact);}catch{}
 if(!records.length){const search=new URL('https://lrclib.net/api/search');search.search=new URLSearchParams({track_name:song.title,artist_name:song.artist});records=(await externalJSON(search)||[]).filter(x=>x.syncedLyrics).slice(0,8);}
 return records.map(record=>({id:String(record.id),title:record.trackName,artist:record.artistName,album:record.albumName,duration:record.duration,lrc:record.syncedLyrics,source:`https://lrclib.net/api/get/${record.id}`,match:core.matchScore(record,song)})).sort((a,b)=>Number(b.match.exact)-Number(a.match.exact)||a.match.delta-b.match.delta).slice(0,5);
}
async function findCovers(song){
 const url=new URL('https://itunes.apple.com/search');url.search=new URLSearchParams({term:`${song.title} ${song.artist}`,entity:'song',media:'music',country:'TW',limit:'12'});
 const result=await externalJSON(url);const seen=new Set();
 return (result?.results||[]).filter(row=>row.artworkUrl100&&!seen.has(row.collectionId)&&seen.add(row.collectionId)).map(row=>({title:row.trackName,artist:row.artistName,album:row.collectionName,url:row.artworkUrl100.replace('100x100bb','600x600bb'),source:row.collectionViewUrl||row.trackViewUrl,exact:core.normalize(row.trackName)===core.normalize(song.title)&&!!song.artist&&core.normalize(row.artistName)===core.normalize(song.artist)})).sort((a,b)=>Number(b.exact)-Number(a.exact)).slice(0,5);
}
export function safeCoverURL(value){try{const u=new URL(value);return u.protocol==='https:'&&/^is\d+(?:-ssl)?\.mzstatic\.com$/.test(u.hostname)&&!u.username&&!u.password&&!u.port?u:null;}catch{return null;}}
async function importCover(env,song,url){
 const safe=safeCoverURL(url);if(!safe)fail('封面来源不受支持，请直接上传图片。');
 const response=await fetch(safe,{redirect:'error',signal:AbortSignal.timeout(15000)});if(!response.ok)fail('封面下载失败，请重试或上传图片。',502);
 return saveAsset(env,song,await boundedBody(response,LIMITS.cover),'cover','自动匹配封面');
}
export async function libraryAPI(request,env){
 const path=new URL(request.url).pathname;
 if(!path.startsWith('/api/library/')&&!path.startsWith('/api/catalog'))return null;
 try{
  if(path==='/api/library/session')return json({authenticated:!!request.headers.get('oai-authenticated-user-id'),admin:!!adminIdentity(request,env),configured:!!(env.LIBRARY_ADMIN_IDS||env.LIBRARY_ADMIN_EMAILS),storage:!!env.DB&&!!env.BUCKET});
  if(!env.DB||!env.BUCKET)fail('云端曲库正在连接，请稍后重试。',503);
  if(path==='/api/catalog'&&request.method==='GET'){
   const {results}=await env.DB.prepare('SELECT published_json FROM library_songs WHERE published_json IS NOT NULL ORDER BY published_at DESC').all();
   return json({songs:results.map(row=>{const song=JSON.parse(row.published_json);delete song.lrc;return song;})});
  }
  const publicLrc=path.match(/^\/api\/catalog\/([\w-]+)\/lyrics$/);
  if(publicLrc&&request.method==='GET'){const song=await getSong(env.DB,publicLrc[1]);if(!song.published_json)fail('歌曲尚未发布。',404);return new Response(JSON.parse(song.published_json).lrc,{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});}
  const cover=path.match(/^\/api\/catalog\/cover\/([\w-]+)$/);
  if(cover&&request.method==='GET'){const song=await getSong(env.DB,cover[1]);const view=song.published_json?JSON.parse(song.published_json):adminIdentity(request,env)?song:null;if(!view)fail('歌曲尚未发布。',404);return new Response(fallbackCover(view),{headers:{'Content-Type':'image/svg+xml','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"}});}
  const asset=path.match(/^\/api\/library\/assets\/([\w-]+)$/);if(asset)return await serveAsset(request,env,asset[1]);
  const user=requireAdmin(request,env);if(!['GET','HEAD'].includes(request.method))mutationGuard(request);
  if(path==='/api/library/songs'){
   if(request.method==='GET'){const {results}=await env.DB.prepare('SELECT * FROM library_songs ORDER BY updated_at DESC LIMIT 1000').all();return json({songs:results.map(draftView)});}
   if(request.method==='POST'){const data=await readJSON(request),title=text(data.title,150);if(!title)fail('先给歌曲起个名字。');const id=crypto.randomUUID(),now=new Date().toISOString();await env.DB.prepare('INSERT INTO library_songs(id,title,artist,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?)').bind(id,title,text(data.artist,150),now,now,user.id).run();return json(draftView(await getSong(env.DB,id)),201);}
  }
  const route=path.match(/^\/api\/library\/songs\/([\w-]+)(?:\/(assets|enrich|cover|publish|unpublish))?$/);if(!route)fail('没有这个曲库接口。',404);
  const song=await getSong(env.DB,route[1]),action=route[2];
  if(!action&&request.method==='GET')return json(draftView(song));
  if(!action&&request.method==='PUT'){
   const data=await readJSON(request),duration=Number(data.duration),offset_ms=Number(data.offset_ms);
   if(!text(data.title,150))fail('请填写歌名。');if(!Number.isFinite(duration)||duration<0||duration>1800)fail('伴奏时长需在 30 分钟以内。');
   if(!Number.isInteger(offset_ms)||Math.abs(offset_ms)>120000)fail('歌词偏移需在正负 120 秒以内。');
   const lrc=String(data.lrc??'');if(new TextEncoder().encode(lrc).length>LIMITS.lyrics)fail('歌词文件太大。',413);
   return json(await commit(env,song,{title:text(data.title,150),artist:text(data.artist,150),album:text(data.album,200),edition:text(data.edition,100),duration,lrc,offset_ms,lyrics_source:text(data.lyrics_source,500),source_note:text(data.source_note,1000)},data.revision));
  }
  if(action==='assets'&&request.method==='POST'){
   const kind=new URL(request.url).searchParams.get('kind');if(!['audio','cover','lyrics'].includes(kind))fail('素材类型不正确。');
   const revision=Number(request.headers.get('X-Song-Revision'));if(revision!==song.revision)fail('内容已更新，请刷新后上传。',409);
   const bytes=await boundedBody(request,LIMITS[kind]);if(!bytes.length)fail('文件是空的。');
   let fields;
   if(kind==='lyrics'){let lrc;try{lrc=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{fail('请将 LRC 保存为 UTF-8 编码后上传。');}if(!core.parseLrc(lrc).some(row=>row.text))fail('没有找到 LRC 时间戳，请检查文件。');fields={lrc,offset_ms:0,lyrics_source:'手动上传'};}
   else{let name='上传素材';try{name=decodeURIComponent(request.headers.get('X-File-Name')||name);}catch{}const id=await saveAsset(env,song,bytes,kind,text(name,240));fields=kind==='audio'?{audio_id:id,duration:0}:{cover_id:id,cover_source:'手动上传'};}
   return json(await commit(env,song,fields,revision));
  }
  if(action==='enrich'&&request.method==='POST'){
   const data=await readJSON(request);if(Number(data.revision)!==song.revision)fail('内容已更新，请刷新。',409);
   const result={lyrics:[],covers:[],messages:[]};const fields={};
   if(!song.artist)result.messages.push('补充歌手后，自动匹配会更准确。');
   if(!song.lrc||data.searchAll){try{result.lyrics=await findLyrics(song);const match=result.lyrics.find(x=>x.match.exact);if(!song.lrc&&match){fields.lrc=match.lrc;fields.lyrics_source=match.source;}else if(!result.lyrics.length)result.messages.push('暂未找到同步歌词，可以上传自己的 LRC。');}catch{result.messages.push('歌词来源暂时未响应，可以稍后重试。');}}
   if(!song.cover_id||data.searchAll){try{result.covers=await findCovers(song);const match=result.covers.find(x=>x.exact);if(!song.cover_id&&match){fields.cover_id=await importCover(env,song,match.url);fields.cover_source=match.source;}}catch{result.messages.push('封面暂未匹配，已使用 SoliHarmo 默认封面。');}}
   result.song=Object.keys(fields).length?await commit(env,song,fields,song.revision):draftView(song);return json(result);
  }
  if(action==='cover'&&request.method==='POST'){const data=await readJSON(request);if(Number(data.revision)!==song.revision)fail('内容已更新，请刷新。',409);const id=await importCover(env,song,data.url);return json(await commit(env,song,{cover_id:id,cover_source:text(data.source,500)},data.revision));}
  if(action==='publish'&&request.method==='POST'){
   const data=await readJSON(request);if(data.confirmed!==true)fail('请先试听并确认歌词同步。');if(!song.audio_id||song.duration<=0)fail('先上传可播放的伴奏并确认时长。');
   const check=core.inspectLyrics(song.lrc,song.duration,song.offset_ms/1000);if(check.errors.length)fail(check.errors.join(' '));
   const asset=await env.DB.prepare('SELECT * FROM library_assets WHERE id=? AND song_id=? AND kind=?').bind(song.audio_id,song.id,'audio').first();if(!asset||!await env.BUCKET.head(asset.object_key))fail('伴奏文件尚未准备好。');
   const now=new Date().toISOString(),published={id:song.id,title:song.title,artist:song.artist,album:song.album,edition:song.edition,duration:song.duration,audioId:song.audio_id,coverId:song.cover_id,audioUrl:`/api/library/assets/${song.audio_id}`,lyricsUrl:`/api/catalog/${song.id}/lyrics`,cover:song.cover_id?`/api/library/assets/${song.cover_id}`:`/api/catalog/cover/${song.id}`,lrc:core.calibratedLrc(song.lrc,song.offset_ms/1000),lyricsNote:check.warnings.join(' '),revision:song.revision+1,publishedAt:now};
   return json(await commit(env,song,{published_json:JSON.stringify(published),published_at:now},data.revision));
  }
  if(action==='unpublish'&&request.method==='POST'){const data=await readJSON(request);return json(await commit(env,song,{published_json:null,published_at:null},data.revision));}
  fail('不支持此操作。',405);
 }catch(error){if(!error.status)console.error('library request failed',error.message);return json({error:error.status?error.message:'曲库暂时没有响应，请稍后重试。'},error.status||500);}
}
