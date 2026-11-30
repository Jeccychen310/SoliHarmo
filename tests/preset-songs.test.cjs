'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lyrics = require('../web/harmony-lyrics.js');

// Exercise the shipped loaders and session reset; replace only browser/audio I/O.
const root = path.join(__dirname, '../web');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const by2Lyrics = fs.readFileSync(path.join(root, 'assets/wo-zhidao.lrc'), 'utf8');
const douQuanLyrics = fs.readFileSync(path.join(root, 'assets/dou-quan.lrc'), 'utf8');
const externalLyrics = {'assets/wo-zhidao.lrc': by2Lyrics, 'assets/dou-quan.lrc': douQuanLyrics};
function section(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`Missing application section: ${start}`);
  return source.slice(from, to);
}
function embedded(id) {
  const start = html.indexOf(`<script id="${id}" type="text/plain">`);
  if (start < 0) throw new Error(`Missing embedded preset: ${id}`);
  return html.slice(html.indexOf('>', start) + 1, html.indexOf('</script>', start));
}
const embeddedAudio = embedded('builtInSong');
const embeddedLyrics = embedded('builtInLyrics');
const applicationCode = [
  section('const builtInSongs=', '\nconst noteNames='),
  section('function newBed(', '\nasync function loadBackingFile('),
  section('async function loadBackingFile(', "\n$('backFile').onchange="),
  section('async function loadBuiltInSong(', "\n$('featured').onclick="),
  section('function parseLyrics(', '\nfor(const [fid,paste,apply,status]'),
  section('function rebuildHarmonyLyrics(', '\nasync function generate('),
].join('\n');
const plain = value => JSON.parse(JSON.stringify(value));

function fixture({failure, confirm = true} = {}) {
  const elements = new Map(), messages = new Map();
  const calls = {fetch: [], navigation: [], decoded: [], confirmation: 0, reset: 0, render: 0};
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      tagName: id.startsWith('lyricsText') ? 'TEXTAREA' : 'DIV',
      value: '', textContent: id === 'builtInSong' ? embeddedAudio : id === 'builtInLyrics' ? embeddedLyrics : '',
      setAttribute() {},
    });
    return elements.get(id);
  }
  const old = {bed: {duration: 200}, ref: {duration: 9}, rawVoice: {duration: 9}, lyrics: [{at: 7, text: 'Existing lyrics'}]};
  const decoded = {duration: 237};
  const context = {
    sampleRate:48000, MAX:90, busy: false, recording: null, generating: false, ref: old.ref, rawVoice: old.rawVoice,
    bed: old.bed, songName: 'Existing song', session: 10, lyricRef: old.lyrics, lyricName: 'Existing LRC',
    ranges: [[1, 3]], held: 1, selectAllClip: false, hearingWindows: [[1, 3]], activeStems: [],
    faders: new Map([['voice', {value: .8}]]), example: true, position: 7, harm: {}, arranged: [],
    phrases: [], pitchCache: {}, scrubbing: true, wave: [], takeStart: 0, canDecode: false,
    window: {StudioHarmonyLyrics: lyrics},
    $: element,
    set: (id, text, error = false) => { element(id).textContent = text; messages.set(id, {text, error}); },
    time: seconds => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`,
    confirm: () => { calls.confirmation++; return confirm; },
    resetMixExport: () => calls.reset++, resetVoiceEngine() {}, halt() {}, quietPhrase() {},
    heightBars: () => [], buildFlowEnvelope() {}, buildRecordLyrics() {}, updateRecordLyrics() {},
    current: () => context.position, clock() {}, render: () => calls.render++,
    renderPhrases() {}, compileMask() {},
    navigate: step => calls.navigation.push(step),
    audio: () => ({
      resume: async () => {},
      createBuffer: (channels,length,rate) => ({numberOfChannels:channels,length,sampleRate:rate,duration:length/rate}),
      decodeAudioData: async bytes => {
        calls.decoded.push(bytes);
        if (failure === 'decode') throw new Error('Unsupported audio');
        return decoded;
      },
    }),
    fetch: async url => {
      calls.fetch.push(url);
      if (Object.hasOwn(externalLyrics, url)) return {
        ok: failure !== 'lyrics-http',
        text: async () => failure === 'lyrics-untimed' ? 'Words without timestamps' : externalLyrics[url],
      };
      assert.ok(['assets/wo-zhidao.m4a', 'assets/dou-quan.m4a', embeddedAudio.trim()].includes(url), 'Only the selected audio should be fetched.');
      return {ok: failure !== 'audio-http', arrayBuffer: async () => Uint8Array.from([1, 3, 5, 7]).buffer};
    },
  };
  vm.createContext(context);
  vm.runInContext(applicationCode, context, {filename: 'app.js:preset-loaders'});
  return {context, calls, elements, messages, old, decoded};
}

test('BY2 preset loads external audio and original LRC into a fresh recording session', async () => {
  const {context, calls, elements, decoded} = fixture();
  await context.loadBuiltInSong(6);
  assert.deepEqual(calls.fetch, ['assets/wo-zhidao.m4a', 'assets/wo-zhidao.lrc']);
  assert.equal(context.bed, decoded);
  assert.equal(context.songName, '我知道');
  assert.equal(elements.get('recordArtist').textContent, 'BY2 · 内置伴奏');
  assert.equal(elements.get('recordCover').src, 'assets/cover-wo-zhidao-album.jpg');
  assert.equal(context.lyricName, '内置歌词 · 我知道');
  assert.deepEqual(plain(context.lyricRef), lyrics.parse(by2Lyrics));
  assert.equal(context.ref, null);
  assert.equal(context.rawVoice, null);
  assert.deepEqual(plain(context.ranges), []);
  assert.equal(context.faders.size, 0);
  assert.deepEqual(calls.navigation, [1]);
  assert.equal(context.busy, false);
});

test('Back to December still uses its embedded audio and embedded original LRC', async () => {
  const {context, calls, elements} = fixture();
  await context.loadBuiltInSong(2);
  assert.deepEqual(calls.fetch, [embeddedAudio.trim()]);
  assert.equal(context.songName, 'Back to December');
  assert.equal(elements.get('recordArtist').textContent, 'Taylor Swift · 内置伴奏');
  assert.equal(elements.get('recordCover').src, 'assets/cover-winter.svg');
  assert.deepEqual(plain(context.lyricRef), lyrics.parse(embeddedLyrics));
  assert.deepEqual(calls.navigation, [1]);
});

test('failed audio, lyrics or decode leaves the current recording and lyrics intact', async () => {
  for (const failure of ['audio-http', 'lyrics-http', 'lyrics-untimed', 'decode']) {
    const {context, calls, old, messages} = fixture({failure});
    await context.loadBuiltInSong(6);
    assert.equal(context.bed, old.bed, failure);
    assert.equal(context.ref, old.ref, failure);
    assert.equal(context.rawVoice, old.rawVoice, failure);
    assert.equal(context.lyricRef, old.lyrics, failure);
    assert.equal(context.songName, 'Existing song', failure);
    assert.equal(context.session, 10, failure);
    assert.equal(calls.reset, 0, failure);
    assert.deepEqual(calls.navigation, [], failure);
    assert.equal(messages.get('backInfo').error, true, failure);
    assert.equal(context.busy, false, failure);
  }
});

test('busy, recording, generating, unavailable selections and cancelled replacement do not load a song', async () => {
  for (const locked of ['busy', 'recording', 'generating']) {
    const {context, calls} = fixture();
    context[locked] = true;
    await context.loadBuiltInSong(6);
    assert.deepEqual(calls.fetch, [], locked);
    assert.equal(calls.confirmation, 0, locked);
    assert.equal(calls.reset, 0, locked);
  }
  const unavailable = fixture();
  await unavailable.context.loadBuiltInSong(0);
  assert.deepEqual(unavailable.calls.fetch, []);
  const cancelled = fixture({confirm: false});
  await cancelled.context.loadBuiltInSong(6);
  assert.deepEqual(cancelled.calls.fetch, []);
  assert.equal(cancelled.context.ref, cancelled.old.ref);
});

test('a custom upload named Back to December never inherits built-in lyrics or artwork', async () => {
  const {context, calls, elements, decoded} = fixture();
  await context.loadBackingFile({name: 'Back to December', size: 4, arrayBuffer: async () => new ArrayBuffer(4)});
  assert.equal(context.bed, decoded);
  assert.deepEqual(calls.fetch, []);
  assert.deepEqual(plain(context.lyricRef), []);
  assert.equal(context.lyricName, '');
  assert.equal(elements.get('recordCover').src, 'assets/music-file.svg');
  assert.equal(elements.get('recordArtist').textContent, '当前歌曲 · 已载入伴奏');
  assert.deepEqual(calls.navigation, [1]);
});

test('BY2 selection maps a later recording to complete original sentences and relative bounds', async () => {
  const {context} = fixture();
  await context.loadBuiltInSong(6);
  context.ref = {duration: 8};
  context.takeStart = 52;
  context.rebuildHarmonyLyrics(false, false);
  const rows = plain(context.phrases.map(({at, a, b, text, words}) => ({
    at, a: Math.round(a * 1000) / 1000, b: Math.round(b * 1000) / 1000, text,
    words: words.map(word => word.t),
  })));
  assert.deepEqual(rows, [
    {at: 51.6, a: 0, b: 3.05, text: '我知道你还是爱着我', words: Array.from('我知道你还是爱着我')},
    {at: 55.05, a: 3.05, b: 5.45, text: '虽然分开的理由', words: Array.from('虽然分开的理由')},
    {at: 57.45, a: 5.45, b: 8, text: '我们都已接受', words: Array.from('我们都已接受')},
  ]);
});

test('Dou Quan preset loads its audio, artist, artwork and complete supplied LRC', async () => {
  const {context, calls, elements, decoded} = fixture();
  await context.loadBuiltInSong(7);
  assert.deepEqual(calls.fetch, ['assets/dou-quan.m4a', 'assets/dou-quan.lrc']);
  assert.equal(context.bed, decoded);
  assert.equal(context.songName, '兜圈');
  assert.equal(elements.get('recordArtist').textContent, '林宥嘉 · 内置伴奏');
  assert.equal(elements.get('recordCover').src, 'assets/cover-dou-quan-album.jpg');
  assert.equal(context.lyricName, '内置歌词 · 兜圈');
  assert.deepEqual(plain(context.lyricRef), lyrics.parse(douQuanLyrics));
  assert.deepEqual(calls.navigation, [1]);
});

test('Dou Quan later chorus keeps original LRC sentences within recording-relative bounds', async () => {
  const {context} = fixture();
  await context.loadBuiltInSong(7);
  context.ref = {duration: 9};
  context.takeStart = 182.3;
  context.rebuildHarmonyLyrics(false, false);
  const rows = plain(context.phrases.map(({at, a, b, text, words}) => ({
    at, a: Math.round(a * 1000) / 1000, b: Math.round(b * 1000) / 1000, text,
    words: words.map(word => word.t),
  })));
  assert.deepEqual(rows, [
    {at: 182.3, a: 0, b: 2.85, text: '路过了学校花店', words: Array.from('路过了学校花店')},
    {at: 185.15, a: 2.85, b: 5.4, text: '荒野到海边', words: Array.from('荒野到海边')},
    {at: 187.7, a: 5.4, b: 8.15, text: '有一种浪漫的爱', words: Array.from('有一种浪漫的爱')},
    {at: 190.45, a: 8.15, b: 9, text: '是浪费时间', words: Array.from('是浪费时间')},
  ]);
});

test('switching BY2 and Dou Quan clears old lyric selections, pasted text and song-specific notices', async () => {
  const {context, elements} = fixture();
  await context.loadBuiltInSong(6);
  context.ref = {duration: 8};
  context.takeStart = 52;
  context.rebuildHarmonyLyrics(false, false);
  context.phrases[0].words[0].on = true;
  elements.get('lyricsText').value = 'Old pasted lyric';
  elements.get('lyricsTextEdit').value = 'Old pasted edit';
  assert.match(elements.get('recInfo').textContent, /后半段待补充/);
  await context.loadBuiltInSong(7);
  assert.deepEqual(plain(context.lyricRef), lyrics.parse(douQuanLyrics));
  assert.deepEqual(plain(context.phrases), []);
  assert.equal(context.ref, null);
  assert.equal(elements.get('lyricsText').value, '');
  assert.equal(elements.get('lyricsTextEdit').value, '');
  assert.equal(elements.get('recInfo').textContent, '');
  await context.loadBuiltInSong(6);
  assert.deepEqual(plain(context.lyricRef), lyrics.parse(by2Lyrics));
  assert.equal(context.lyricName, '内置歌词 · 我知道');
  assert.equal(elements.get('recordArtist').textContent, 'BY2 · 内置伴奏');
  assert.match(elements.get('recInfo').textContent, /后半段待补充/);
});


test('named classic starts a silent recording room without fetching an invented backing or lyrics', () => {
  const {context,calls,elements}=fixture();
  assert.equal(context.startAcapella(0),true);
  assert.equal(context.songName,'后来');
  assert.equal(context.bed.duration,90);
  assert.equal(context.ref,null);
  assert.equal(context.rawVoice,null);
  assert.deepEqual(plain(context.lyricRef),[]);
  assert.deepEqual(calls.fetch,[]);
  assert.deepEqual(calls.navigation,[1]);
  assert.equal(elements.get('recordArtist').textContent,'刘若英 · 清唱模式 · 无伴奏');
  assert.equal(elements.get('recordTimelineTitle').textContent,'清唱时间轴');
});
test('classic selection preserves existing take when cancelled, busy or invalid', () => {
  for (const kind of ['cancel','busy','recording','generating','invalid']) {
    const {context,calls,old}=fixture({confirm:kind!=='cancel'});
    if(['busy','recording','generating'].includes(kind))context[kind]=true;
    assert.equal(context.startAcapella(kind==='invalid'?999:1),false);
    assert.equal(context.ref,old.ref);
    assert.equal(context.bed,old.bed);
    assert.deepEqual(calls.navigation,[]);
  }
});
test('switching from a cappella back to supplied accompaniment restores mode and original LRC', async () => {
  const {context,calls,elements}=fixture();
  context.startAcapella(1);
  await context.loadBuiltInSong(7);
  assert.equal(context.songName,'兜圈');
  assert.equal(elements.get('recordArtist').textContent,'林宥嘉 · 内置伴奏');
  assert.equal(elements.get('recordTimelineTitle').textContent,'伴奏时间轴');
  assert.deepEqual(plain(context.lyricRef),lyrics.parse(douQuanLyrics));
  assert.deepEqual(calls.fetch,['assets/dou-quan.m4a','assets/dou-quan.lrc']);
});
