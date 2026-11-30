'use strict';
process.env.TZ = 'Asia/Shanghai';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const diary = require('../web/diary.js');
const stamp = (y,m,d,h=12,minute=0,second=0) => new Date(y,m-1,d,h,minute,second).getTime();
const take = (id, day, duration=60) => ({id, title:'test', at:stamp(2026,11,day), duration});

test('records count only valid real takes and de-duplicate IDs', () => {
  const result = diary.summarize([take('a',29,90), take('a',29,90), {...take('demo',29), demo:true}, {...take('sample',29), source:'demo'}, take('b',30,30), {...take('bad',30),duration:NaN}], stamp(2026,11,30));
  assert.equal(result.songCount,2);
  assert.equal(result.totalSeconds,120);
  assert.equal(result.totalMinutes,2);
  assert.equal(result.activeDays,2);
  assert.equal(result.currentStreak,2);
});

test('a recording crossing local midnight splits time without inflating the song count', () => {
  const at=stamp(2026,11,29,23,59,40);
  const normalized=diary.normalize({id:'midnight',at,duration:50});
  assert.deepEqual(normalized.days,[{day:'2026-11-29',seconds:20},{day:'2026-11-30',seconds:30}]);
  const result=diary.summarize([normalized],stamp(2026,11,30));
  assert.equal(result.songCount,1);
  assert.equal(result.totalSeconds,50);
  assert.equal(result.activeDays,2);
  assert.equal(result.currentStreak,2);
});

test('saved local-day buckets stay stable when timezone changes', () => {
  const item=diary.normalize({id:'local',at:stamp(2026,11,30,0,15),duration:40});
  process.env.TZ='America/Los_Angeles';
  assert.equal(diary.normalize(item).days[0].day,'2026-11-30');
  process.env.TZ='Asia/Shanghai';
});

test('current streak survives an unfinished today but resets after a missed day', () => {
  const records=[take('a',26),take('b',27),take('c',28)];
  assert.equal(diary.summarize(records,stamp(2026,11,29)).currentStreak,3);
  assert.equal(diary.summarize(records,stamp(2026,11,30)).currentStreak,0);
  assert.equal(diary.summarize(records,stamp(2026,11,30)).longestStreak,3);
});

test('multiple takes on one day count once for activity', () => {
  const result=diary.summarize([take('a',30,4.2),take('b',30,17.8)],stamp(2026,11,30));
  assert.equal(result.songCount,2);assert.equal(result.activeDays,1);assert.equal(result.totalSeconds,22);
});

test('13-week calendar starts Monday, has 91 daily cells and separates future days', () => {
  const cells=diary.calendar(stamp(2026,11,30));
  assert.equal(cells.length,91);
  assert.equal(cells[0].date.getDay(),1);
  assert.equal(cells.at(-1).date.getDay(),0);
  assert.equal(cells.filter(c=>c.today).length,1);
  assert.equal(cells.filter(c=>c.future).length,6);
  assert.equal(new Set(cells.map(c=>c.day)).size,91);
});

test('calendar and streak work across a year boundary', () => {
  const records=[{id:'year1',at:stamp(2025,12,31),duration:60},{id:'year2',at:stamp(2026,1,1),duration:60}];
  assert.equal(diary.summarize(records,stamp(2026,1,1)).currentStreak,2);
});

test('local midnight split respects a 23-hour DST day', () => {
  const source=`const d=require(${JSON.stringify(path.resolve(__dirname,'../web/diary.js'))});console.log(JSON.stringify(d.splitDays(new Date(2026,2,8).getTime(),26*3600)))`;
  const parts=JSON.parse(execFileSync(process.execPath,['-e',source],{env:{...process.env,TZ:'America/New_York'},encoding:'utf8'}));
  assert.deepEqual(parts,[{day:'2026-03-08',seconds:23*3600},{day:'2026-03-09',seconds:3*3600}]);
});

test('empty state has zero data and malformed saved buckets are repaired', () => {
  const empty=diary.summarize([],stamp(2026,11,30));
  assert.equal(empty.songCount,0);assert.equal(empty.totalSeconds,0);assert.equal(empty.currentStreak,0);
  const fixed=diary.normalize({...take('wrong',30,60),days:[{day:'2026-99-30',seconds:60}]});
  assert.deepEqual(fixed.days,[{day:'2026-11-30',seconds:60}]);
});

function browserAPI(storageFails = false) {
  const vm=require('node:vm'),fs=require('node:fs');
  const values=new Map();
  const win={document:{},localStorage:{getItem:key=>{if(storageFails)throw Error('denied');return values.get(key)||null;},setItem:(key,value)=>{if(storageFails)throw Error('quota');values.set(key,value);}},addEventListener(){},dispatchEvent(){}};
  const context={window:win,globalThis:win,CustomEvent:class{constructor(name,options){this.type=name;this.detail=options.detail;}},Blob,setTimeout,clearTimeout,Date,Intl,URL,console};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../web/diary.js'),'utf8'),context);
  return {api:win.HarmonyDiary,values};
}

test('browser API stores a real take once, rejects demos, and survives unavailable IndexedDB', async () => {
  const {api,values}=browserAPI();
  const entry={...take('actual',30,62.5),blob:new Blob(['wave'])};
  const [saved,duplicate]=await Promise.all([api.record(entry),api.record(entry)]);
  assert.equal(saved.saved,true);assert.equal(saved.metadataPersistent,true);assert.equal(saved.audioSaved,false);
  assert.equal(duplicate.reason,'duplicate');
  assert.equal((await api.record({...take('demo-only',30),demo:true})).reason,'demo');
  const summary=api.getSummary(stamp(2026,11,30));
  assert.equal(summary.songCount,1);assert.equal(summary.totalSeconds,62.5);
  assert.equal(JSON.parse(values.get('harmony-diary-v1')).records.length,1);
});

test('storage denial keeps truthful session data without crashing the recording flow', async () => {
  const {api}=browserAPI(true);
  const saved=await api.record(take('session',30,5));
  assert.equal(saved.saved,true);assert.equal(saved.metadataPersistent,false);
  assert.equal(api.getSummary().songCount,1);
});
