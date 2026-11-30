'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parse, forTake} = require('../web/harmony-lyrics.js');

test('parses multiple timestamps, global positive offset and chronological order', () => {
  const rows = parse('\uFEFF[ar:Artist]\r\n[00:20.50][00:05.025]I’m still here, 等你。\r\n[00:10:2]Another line\r\n[offset:+1250]');
  assert.deepEqual(rows.map(row => [row.at, row.text]), [
    [6.275, 'I’m still here, 等你。'], [11.45, 'Another line'], [21.75, 'I’m still here, 等你。']
  ]);
  assert.deepEqual(rows[0].tokens, ['I’m', 'still', 'here', '等', '你']);
  assert.notEqual(rows[0].tokens, rows[2].tokens);
});

test('negative offset is applied without discarding a line that begins before zero', () => {
  const rows = parse('[offset:-1500]\n[00:01.00]Still the original line\n[00:04.00]Next line');
  assert.equal(rows[0].at, -.5);
  assert.deepEqual(forTake(rows, 0, 2, 20)[0], {
    a: 0, b: 2, at: -.5, text: 'Still the original line',
    words: [{t: 'Still the original line', a: 0, b: 2, on: false}], kind: 'LRC 原词'
  });
});

test('nonzero recording starts clip time boundaries while preserving both full sentences', () => {
  const rows = parse('[00:10]第一句，原词不能改。\n[00:20]The whole second sentence!\n[00:30]Third');
  assert.deepEqual(forTake(rows, 15, 10, 60), [
    {a: 0, b: 5, at: 10, text: '第一句，原词不能改。', words: [{t: '第一句，原词不能改。', a: 0, b: 5, on: false}], kind: 'LRC 原词'},
    {a: 5, b: 10, at: 20, text: 'The whole second sentence!', words: [{t: 'The whole second sentence!', a: 5, b: 10, on: false}], kind: 'LRC 原词'}
  ]);
});

test('a recording entirely inside one line still selects that full original line once', () => {
  const text = "Don't split these words [or this aside], or the punctuation.";
  const result = forTake(parse(`[00:10]${text}\n[00:20]Next`), 12, 3, 40);
  assert.equal(result.length, 1);
  assert.equal(result[0].text, text);
  assert.deepEqual(result[0].words, [{t: text, a: 0, b: 3, on: false}]);
});

test('a boundary touch has no overlap and lines outside the recording are excluded', () => {
  const rows = parse('[00:10]First\n[00:20]Second\n[00:30]');
  assert.deepEqual(forTake(rows, 0, 10, 40), []);
  assert.deepEqual(forTake(rows, 30, 5, 40), []);
  assert.deepEqual(forTake(rows, 45, 5, 40), []);
  assert.deepEqual(forTake(rows, 20, 10, 40).map(row => row.text), ['Second']);
});

test('untimed text has tokens but never creates guessed timing, including mixed input', () => {
  const rows = parse('每行一句，照着唱。\n\nThis is plain text.');
  assert.deepEqual(rows.map(row => row.at), [null, null]);
  assert.deepEqual(rows[0].tokens, ['每', '行', '一', '句', '照', '着', '唱']);
  assert.deepEqual(forTake(rows, 0, 20, 60), []);
  const mixed = parse('No time for this\n[00:15]Timed\n[00:10]Earlier');
  assert.deepEqual(mixed.map(row => row.at), [10, 15, null]);
  assert.deepEqual(forTake(mixed, 10, 10, 30).map(row => row.text), ['Earlier', 'Timed']);
});

test('different original lines at the same timestamp share the same interval', () => {
  const rows = parse('[00:10]第一句\n[00:10]A simultaneous line\n[00:20]Next');
  const result = forTake(rows, 12, 5, 40);
  assert.deepEqual(result.map(row => [row.text, row.at, row.a, row.b]), [
    ['第一句', 10, 0, 5], ['A simultaneous line', 10, 0, 5]
  ]);
  result[0].words[0].on = true;
  assert.equal(result[1].words[0].on, false);
});

test('timestamped blank lines truncate preceding lyrics and preserve silent gaps', () => {
  const rows = parse('[00:10]Sing\n[00:14]   \n[00:20]Sing again\n[00:25]');
  assert.deepEqual(rows[1], {at: 14, text: '', tokens: []});
  assert.deepEqual(forTake(rows, 12, 10, 40).map(row => [row.text, row.a, row.b]), [
    ['Sing', 0, 2], ['Sing again', 8, 10]
  ]);
  assert.deepEqual(forTake(rows, 15, 4, 40), []);
});

test('last line ends at song duration, or recording end when duration is unknown', () => {
  const rows = parse('[00:10]Final line');
  assert.deepEqual(forTake(rows, 15, 10, 22).map(row => [row.a, row.b]), [[0, 7]]);
  assert.deepEqual(forTake(rows, 15, 10).map(row => [row.a, row.b]), [[0, 10]]);
  assert.deepEqual(forTake(rows, 15, 10, 100).map(row => [row.a, row.b]), [[0, 10]]);
});

test('mapping does not mutate source order or content and rejects invalid take ranges', () => {
  const rows = [{at: 20, text: 'Later'}, {at: 10, text: 'Earlier'}, {at: null, text: 'Untimed'}];
  const original = JSON.stringify(rows);
  assert.deepEqual(forTake(rows, 10, 20, 40).map(row => row.text), ['Earlier', 'Later']);
  assert.equal(JSON.stringify(rows), original);
  for (const duration of [0, -1, NaN, Infinity]) assert.deepEqual(forTake(rows, 10, duration, 40), []);
  assert.deepEqual(forTake(rows, NaN, 10, 40), []);
  assert.deepEqual(forTake(null, 0, 10, 40), []);
});

const {forTakeTokens,selectTokens,retime}=require('../web/harmony-lyrics.js');
test('word selection preserves original punctuation, apostrophes and spacing',()=>{
 const text="我知道， don't leave me!";
 const [p]=forTakeTokens(parse('[00:10]'+text+'\n[00:16]'),10,6,30);
 assert.deepEqual(p.words.map(w=>w.t),['我','知','道',"don't",'leave','me']);
 assert.equal(p.words.map(w=>w.prefix+w.t+w.suffix).join(''),text);
 assert.deepEqual(p.words.map(w=>[w.a,w.b]),[[0,1],[1,2],[2,3],[3,4],[4,5],[5,6]]);
 assert.ok(p.words.every(w=>w.timing==='estimated'));
});
test('clipped takes keep unavailable words visible without stretching the other word times',()=>{
 const [p]=forTakeTokens(parse('[00:10]一二三四五\n[00:20]'),14,3,30);
 assert.deepEqual(p.words.map(w=>[w.a,w.b,w.available]),[[0,0,false],[0,0,false],[0,2,true],[2,3,true],[3,3,false]]);
 selectTokens([p],0,4,true);
 assert.deepEqual(p.words.map(w=>w.on),[false,false,true,true,false]);
});
test('enhanced LRC word timestamps and offset take precedence over estimates',()=>{
 const rows=parse('[offset:500]\n[00:10]<00:10>我<00:11.25>知<00:13>道<00:15>\n[00:17]');
 const [p]=forTakeTokens(rows,10.5,8,30);
 assert.deepEqual(p.words.map(w=>[w.t,w.a,w.b,w.timing]),[['我',0,1.25,'lrc'],['知',1.25,3,'lrc'],['道',3,5,'lrc']]);
});
test('invalid enhanced timestamps fall back to explicitly estimated times',()=>{
 const [p]=forTakeTokens(parse('[00:10]<00:12>你<00:11>好\n[00:14]'),10,4,30);
 assert.ok(p.words.every(w=>w.timing==='estimated'));
});
test('manual correction rejects empty, reversed and out-of-line ranges without mutation',()=>{
 const [p]=forTakeTokens(parse('[00:10]我知道\n[00:16]'),10,6,30),w=p.words[1],before={...p.words[1]};
 for(const [a,b] of [[NaN,2],[2,1],[-1,2],[1,7],[2,2.001]])assert.equal(retime(w,a,b,p.a,p.b),false);
 assert.deepEqual(w,before);
 assert.equal(retime(w,1.8,3.9,p.a,p.b),true);assert.equal(w.timing,'manual');
});
test('range selection is reversible, supports backwards ranges and does not alter timestamps',()=>{
 const list=forTakeTokens(parse('[00:10]一二三四\n[00:14]'),10,4,30);
 selectTokens(list,3,1,true);assert.deepEqual(list[0].words.map(w=>w.on),[false,true,true,true]);
 selectTokens(list,2,3,false);assert.deepEqual(list[0].words.map(w=>w.on),[false,true,false,false]);
 assert.deepEqual(list[0].words.map(w=>[w.a,w.b]),[[0,1],[1,2],[2,3],[3,4]]);
});
