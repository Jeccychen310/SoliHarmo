import { createServer } from 'node:http';
import { readFile,stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import worker from '../worker/index.js';
import { localBindings } from './local-library-adapter.mjs';
import { publicFiles,projectRoot } from './build-cloud.mjs';
const state=resolve(projectRoot,'../library-preview-state');
const env={...await localBindings(state),LIBRARY_ADMIN_IDS:'local-preview-owner'};
const allowed=new Set(await publicFiles());
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.m4a':'audio/mp4','.mp3':'audio/mpeg','.wav':'audio/wav','.lrc':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8'};
const server=createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://127.0.0.1:8792'),path=decodeURIComponent(url.pathname),name=path==='/'?'index.html':path.slice(1);
 if(allowed.has(name)&&['GET','HEAD'].includes(req.method)){
  const bytes=await readFile(resolve(projectRoot,'web',name)),type=mime[name.slice(name.lastIndexOf('.'))]||'application/octet-stream';res.writeHead(200,{'Content-Type':type,'Content-Length':bytes.length,'Cache-Control':'no-store'});res.end(req.method==='HEAD'?null:bytes);return;
 }
 const headers=new Headers();for(const [key,value] of Object.entries(req.headers))if(value)headers.set(key,Array.isArray(value)?value.join(','):value);
 // Only this loopback preview supplies the local test identity. Production trusts Sites identity.
 headers.set('oai-authenticated-user-id','local-preview-owner');headers.set('oai-authenticated-user-email','preview@localhost');
 const request=new Request(url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:req,duplex:'half'}:{})});
 const response=await worker.fetch(request,env);res.writeHead(response.status,Object.fromEntries(response.headers));if(response.body)for await(const chunk of response.body)res.write(chunk);res.end();
 }catch(error){res.writeHead(500);res.end(error.message);}
});server.listen(8792,'127.0.0.1',()=>console.log('Local: http://127.0.0.1:8792/library-admin.html (isolated local preview)'));
process.on('SIGINT',()=>server.close(()=>{env.close();process.exit();}));
