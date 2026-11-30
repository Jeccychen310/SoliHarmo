import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localBindings} from '../scripts/local-library-adapter.mjs';
import {libraryAPI,safeCoverURL,sniff} from '../worker/library.js';
const core=globalThis.SoliLibrary;
const root=await mkdtemp(join(tmpdir(),'soliharmo-library-')),env={...await localBindings(root),LIBRARY_ADMIN_IDS:'owner'};
const origin='https://studio.example';
async function call(path,{method='GET',body,admin=true,headers={}}={}){const h=new Headers(headers);if(admin)h.set('oai-authenticated-user-id','owner');if(method!=='GET'){h.set('Origin',origin);if(body&&!(body instanceof Uint8Array)){h.set('Content-Type','application/json');body=JSON.stringify(body);}}return libraryAPI(new Request(origin+path,{method,headers:h,body}),env);}
async function value(path,options){const response=await call(path,options);const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
test.after(async()=>{env.close();await rm(root,{recursive:true,force:true});});
test('batch pairing understands user filename format, LRC and cover; ambiguity is surfaced',()=>{
 const files=['《兜圈》林宥嘉(伴奏).m4a','兜圈.lrc','兜圈.jpg','江南 - 林俊杰.mp3','江南 - 林俊杰.png','notes.txt'].map(name=>({name}));
 const grouped=core.groupFiles(files);assert.equal(grouped.groups.length,2);assert.equal(grouped.groups[0].artist,'林宥嘉');assert.equal(Object.keys(grouped.groups[0].files).length,3);assert.deepEqual(grouped.rejected,['notes.txt']);
 assert.equal(core.groupFiles([{name:'同歌.mp3'},{name:'同歌.wav'}]).groups[0].conflicts.length,1);
});
test('calibration preserves original words, repeated timestamps and millisecond offsets',()=>{
 const lrc='[ti:歌]\n[offset:-100]\n[00:01.50][00:04.000]这一句\n[00:08.20]下一句';assert.deepEqual(core.parseLrc(lrc,.35).map(x=>x.at),[1.75,4.25,8.45]);
 assert.equal(core.calibratedLrc(lrc,.35),'[00:01.750]这一句\n[00:04.250]这一句\n[00:08.450]下一句');
 assert.ok(core.inspectLyrics(lrc,4).errors.length);assert.ok(core.inspectLyrics(lrc,30,-2).errors.length);assert.equal(core.inspectLyrics('没有时间戳',30).errors.length,1);
 assert.equal(core.matchScore({trackName:'歌',artistName:'歌手',duration:60},{title:'歌',artist:'歌手',duration:61}).exact,true);
 assert.equal(core.matchScore({trackName:'歌',artistName:'歌手',duration:80},{title:'歌',artist:'歌手',duration:61}).exact,false);
});
test('all draft and mutation APIs enforce admin identity and same-origin writes',async()=>{
 assert.equal((await call('/api/library/songs',{admin:false})).status,401);
 assert.equal((await call('/api/library/songs',{admin:false,headers:{'oai-authenticated-user-id':'another-user'}})).status,403);
 const cross=await libraryAPI(new Request(origin+'/api/library/songs',{method:'POST',headers:{'oai-authenticated-user-id':'owner',Origin:'https://other.example','Content-Type':'application/json'},body:'{"title":"bad"}'}),env);assert.equal(cross.status,403);
 const session=await value('/api/library/session',{admin:false});assert.equal(session.admin,false);assert.equal((await value('/api/catalog',{admin:false})).songs.length,0);
});
test('draft uploads are private; publish uses an immutable calibrated snapshot; range playback works',async()=>{
 let song=await value('/api/library/songs',{method:'POST',body:{title:'测试入库',artist:'测试歌手'}});
 const audio=new Uint8Array(48);audio.set(new TextEncoder().encode('RIFF'));audio.set(new TextEncoder().encode('WAVE'),8);
 song=await value(`/api/library/songs/${song.id}/assets?kind=audio`,{method:'POST',headers:{'X-Song-Revision':String(song.revision)},body:audio});
 assert.equal((await call(song.audioUrl,{admin:false})).status,404);
 assert.equal((await call(`/api/library/songs/${song.id}/publish`,{method:'POST',body:{revision:song.revision,confirmed:true}})).status,400);
 song=await value(`/api/library/songs/${song.id}`,{method:'PUT',body:{...song,lrc:'[00:01.00]第一句\n[00:09.00]第二句',duration:10,offset_ms:250}});
 const before=song;
 song=await value(`/api/library/songs/${song.id}/publish`,{method:'POST',body:{revision:song.revision,confirmed:true}});
 const publicSongs=await value('/api/catalog',{admin:false});assert.equal(publicSongs.songs.length,1);assert.equal(publicSongs.songs[0].lrc,undefined);
 const lrc=await (await call(song.published.lyricsUrl,{admin:false})).text();assert.equal(lrc,'[00:01.250]第一句\n[00:09.250]第二句');
 const partial=await call(song.audioUrl,{admin:false,headers:{Range:'bytes=4-11'}});assert.equal(partial.status,206);assert.equal(partial.headers.get('Content-Range'),'bytes 4-11/48');assert.deepEqual(new Uint8Array(await partial.arrayBuffer()),audio.slice(4,12));
 assert.equal((await call(song.audioUrl,{admin:false,headers:{Range:'bytes=70-100'}})).status,416);
 assert.equal((await call(`/api/library/songs/${song.id}`,{method:'PUT',body:{...before,title:'stale'}})).status,409);
 song=await value(`/api/library/songs/${song.id}`,{method:'PUT',body:{...song,title:'未发布的新歌名'}});
 assert.equal((await value('/api/catalog',{admin:false})).songs[0].title,'测试入库');
 song=await value(`/api/library/songs/${song.id}/unpublish`,{method:'POST',body:{revision:song.revision}});
 assert.equal((await value('/api/catalog',{admin:false})).songs.length,0);assert.equal((await call(song.audioUrl,{admin:false})).status,404);
 assert.equal((await call(song.audioUrl)).status,200);
});
test('upload limits and actual file signatures reject disguised executable files',async()=>{
 let song=await value('/api/library/songs',{method:'POST',body:{title:'坏素材'}});
 const html=new TextEncoder().encode('<html><script>alert(1)</script></html>');
 assert.equal((await call(`/api/library/songs/${song.id}/assets?kind=cover`,{method:'POST',headers:{'X-Song-Revision':String(song.revision)},body:html})).status,415);
 assert.equal((await call(`/api/library/songs/${song.id}/assets?kind=audio`,{method:'POST',headers:{'X-Song-Revision':String(song.revision),'Content-Length':'999999999'},body:html})).status,413);
 assert.throws(()=>sniff(new TextEncoder().encode('<svg/>'),'cover'));
 for(const value of ['http://is1-ssl.mzstatic.com/a','https://localhost/a','https://169.254.169.254/x','https://is1-ssl.mzstatic.com.evil.example/a','https://user@is1-ssl.mzstatic.com/a'])assert.equal(safeCoverURL(value),null);
 assert.ok(safeCoverURL('https://is1-ssl.mzstatic.com/image/test.jpg'));
});
test('auto-fill keeps uploaded lyrics and cover; exact version matching is required for auto lyrics',async()=>{
 const original=globalThis.fetch;let song=await value('/api/library/songs',{method:'POST',body:{title:'测试歌',artist:'测试歌手'}});
 song=await value(`/api/library/songs/${song.id}`,{method:'PUT',body:{...song,duration:60,lrc:'',offset_ms:0}});
 globalThis.fetch=async input=>{const u=new URL(input);return Response.json(u.hostname==='lrclib.net'?{id:22,trackName:'测试歌',artistName:'测试歌手',duration:60,syncedLyrics:'[00:10.00]找到了歌词'}:{results:[]});};
 try{
  let result=await value(`/api/library/songs/${song.id}/enrich`,{method:'POST',body:{revision:song.revision}});assert.equal(result.song.lrc,'[00:10.00]找到了歌词');
  song=await value(`/api/library/songs/${song.id}`,{method:'PUT',body:{...result.song,lrc:'[00:12.00]保留自己的原词'}});
  result=await value(`/api/library/songs/${song.id}/enrich`,{method:'POST',body:{revision:song.revision,searchAll:true}});assert.equal(result.song.lrc,'[00:12.00]保留自己的原词');
 }finally{globalThis.fetch=original;}
});

test('enhanced LRC word times move together with line times',()=>{
 const lrc='[offset:100]\n[00:01.00]<00:01.00>你<00:01.50>好';
 assert.equal(core.calibratedLrc(lrc,.25),'[00:01.350]<00:01.350>你<00:01.850>好');
 assert.equal(core.parseLrc(lrc)[0].text,'你好');
});
