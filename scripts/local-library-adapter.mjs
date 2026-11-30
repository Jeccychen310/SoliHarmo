/* Local-only D1/R2 adapters. Not in the public or Worker build allowlists. */
import { DatabaseSync } from 'node:sqlite';
import { mkdir,readFile,writeFile,rm } from 'node:fs/promises';
import { resolve,dirname } from 'node:path';
import { createHash } from 'node:crypto';
export async function localBindings(root){
 await mkdir(root,{recursive:true});const sqlite=new DatabaseSync(resolve(root,'library.sqlite'));
 const exists=sqlite.prepare("SELECT name FROM sqlite_master WHERE name='library_songs'").get();
 if(!exists)sqlite.exec(await readFile(new URL('../drizzle/0000_library.sql',import.meta.url),'utf8'));
 const DB={prepare(sql){const statement=sqlite.prepare(sql);const wrap=(values=[])=>({bind(...args){return wrap(args);},async first(){return statement.get(...values)||null;},async all(){return {results:statement.all(...values)};},async run(){const info=statement.run(...values);return {success:true,meta:{changes:Number(info.changes)}};}});return wrap();}};
 const file=key=>{if(!/^library\/[\w-]+\/(audio|cover)\/[\w-]+$/.test(key))throw Error('Invalid local key');return resolve(root,'objects',key);};
 const BUCKET={async put(key,bytes){await mkdir(dirname(file(key)),{recursive:true});await writeFile(file(key),bytes);},async delete(key){await rm(file(key),{force:true});},async head(key){try{const bytes=await readFile(file(key));return {size:bytes.length,httpEtag:'"'+createHash('sha256').update(bytes).digest('hex')+'"'};}catch(e){if(e.code==='ENOENT')return null;throw e;}},async get(key,options){try{const bytes=await readFile(file(key)),part=options?.range?bytes.subarray(options.range.offset,options.range.offset+options.range.length):bytes;return {body:part};}catch(e){if(e.code==='ENOENT')return null;throw e;}}};
 return {DB,BUCKET,close:()=>sqlite.close()};
}
