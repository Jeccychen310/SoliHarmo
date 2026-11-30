/* Harmony Diary: local recording metadata and optional local WAV archive. */
(function (scope) {
  'use strict';
  const KEY = 'harmony-diary-v1';
  const DB_NAME = 'harmony-diary-audio-v1';
  const DAY = 86400000;
  const pad = n => String(n).padStart(2, '0');
  const dateKey = value => { const d = new Date(value); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const parseDay = key => { const [y,m,d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
  const dayIndex = key => { const [y,m,d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
  const previousDay = key => { const d = parseDay(key); d.setDate(d.getDate() - 1); return dateKey(d); };
  const validDay = key => /^\d{4}-\d{2}-\d{2}$/.test(key) && dateKey(parseDay(key)) === key;
  const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function splitDays(at, duration) {
    const pieces = []; let cursor = +new Date(at); const finish = cursor + duration * 1000;
    while (cursor < finish) {
      const d = new Date(cursor), next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const end = Math.min(next, finish);
      pieces.push({day: dateKey(cursor), seconds: (end - cursor) / 1000}); cursor = end;
    }
    return pieces;
  }

  function normalize(input) {
    if (!input || input.demo === true || input.source === 'demo') return null;
    const duration = Number(input.duration), at = input.at == null ? Date.now() : +new Date(input.at);
    if (!Number.isFinite(duration) || duration < 0.45 || duration > 86400 || !Number.isFinite(at) || at < 0) return null;
    const id = String(input.id || `take-${at}-${Math.random().toString(36).slice(2, 10)}`).slice(0, 160);
    // Preserve local day allocation if the user later changes their system timezone.
    const parts = Array.isArray(input.days) && input.days.length && input.days.every(x => validDay(x.day) && Number.isFinite(x.seconds) && x.seconds > 0) && Math.abs(input.days.reduce((s,x) => s + x.seconds, 0) - duration) < 0.02 ? input.days.map(x => ({day:x.day,seconds:x.seconds})) : splitDays(at, duration);
    return {id, title: String(input.title || '随便唱唱').trim().slice(0, 200) || '随便唱唱', duration, at, days:parts, hasAudio:input.hasAudio === true};
  }

  function uniqueRecords(inputs) {
    const unique = new Map();
    for (const input of inputs || []) { const r = normalize(input); if (r && !unique.has(r.id)) unique.set(r.id, r); }
    return Array.from(unique.values()).sort((a,b) => a.at - b.at || a.id.localeCompare(b.id));
  }

  function mergeRecords(...groups) {
    const merged = new Map();
    for (const group of groups) for (const r of uniqueRecords(group)) {
      const previous = merged.get(r.id);
      if (previous) previous.hasAudio = previous.hasAudio || r.hasAudio;
      else merged.set(r.id, r);
    }
    return Array.from(merged.values()).sort((a,b) => a.at - b.at || a.id.localeCompare(b.id));
  }

  function summarize(inputs, now = Date.now()) {
    const records = uniqueRecords(inputs), days = Object.create(null);
    for (const r of records) for (const part of r.days) {
      if (!days[part.day]) days[part.day] = {seconds:0, recordings:0};
      days[part.day].seconds += part.seconds; days[part.day].recordings++;
    }
    const keys = Object.keys(days).sort();
    let longestStreak = 0, run = 0, last = -Infinity;
    for (const key of keys) { const index = dayIndex(key); run = index === last + 1 ? run + 1 : 1; longestStreak = Math.max(longestStreak, run); last = index; }
    const today = dateKey(now); let cursor = days[today] ? today : previousDay(today), currentStreak = 0;
    while (days[cursor]) { currentStreak++; cursor = previousDay(cursor); }
    const totalSeconds = records.reduce((s, r) => s + r.duration, 0);
    return {songCount:records.length, totalSeconds, totalMinutes:totalSeconds / 60, activeDays:keys.length, currentStreak, longestStreak, days};
  }

  function calendar(now = Date.now(), weeks = 13) {
    const today = dateKey(now), start = parseDay(today);
    start.setDate(start.getDate() - (start.getDay() + 6) % 7 - (weeks - 1) * 7);
    return Array.from({length:weeks * 7}, (_, i) => { const date = new Date(start); date.setDate(start.getDate() + i); const day = dateKey(date); return {day, date, future:day > today, today:day === today}; });
  }

  // This export keeps date, deduplication and streak tests independent of the DOM.
  if (typeof module === 'object' && module.exports) { module.exports = {dateKey, splitDays, normalize, uniqueRecords, mergeRecords, summarize, calendar}; return; }
  if (!scope.document) return;
  const document = scope.document;
  let metadataPersistent = true, audioAvailable = true, mounted = new Set(), records = [], selectedDate = null, databasePromise;
  let library, activeURLs = new Set();
  try { const parsed = JSON.parse(scope.localStorage.getItem(KEY) || '{"records":[]}'); records = uniqueRecords(Array.isArray(parsed) ? parsed : parsed.records); }
  catch (_) { metadataPersistent = false; }

  function persist() {
    try {
      // This is an append-only journal: merge before writing so a stale tab cannot
      // overwrite another tab's recording or downgrade its saved-audio flag.
      const raw = scope.localStorage.getItem(KEY); let stored = [];
      try { const parsed = JSON.parse(raw || '{"records":[]}'); stored = uniqueRecords(Array.isArray(parsed) ? parsed : parsed.records); } catch (_) {}
      records = mergeRecords(stored, records);
      scope.localStorage.setItem(KEY, JSON.stringify({version:1, records})); metadataPersistent = true;
    }
    catch (_) { metadataPersistent = false; }
  }
  function notify() {
    mounted.forEach(node => { if (node.isConnected) render(node); else mounted.delete(node); });
    scope.dispatchEvent(new CustomEvent('harmony-diary-change', {detail:getSummary()}));
  }
  function openDB() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      if (!scope.indexedDB) { reject(new Error('此浏览器无法保存录音文件')); return; }
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('录音库暂时无法打开')); } }, 4000);
      const request = scope.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('takes')) request.result.createObjectStore('takes', {keyPath:'id'}); };
      request.onsuccess = () => { if (done) { request.result.close(); return; } done = true; clearTimeout(timer); const db = request.result; db.onversionchange = () => { db.close(); databasePromise = null; }; resolve(db); };
      request.onerror = () => { if (done) return; done = true; clearTimeout(timer); reject(request.error || new Error('无法打开录音库')); };
      request.onblocked = () => { /* The bounded timer handles another tab holding an old connection. */ };
    });
    databasePromise.catch(() => { databasePromise = null; audioAvailable = false; });
    return databasePromise;
  }
  async function storeBlob(id, blob) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('takes', 'readwrite'); tx.objectStore('takes').put({id, blob});
      tx.oncomplete = () => resolve(true); tx.onerror = tx.onabort = () => reject(tx.error || new Error('录音文件未保存'));
    });
  }
  async function getBlob(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('takes', 'readonly'), request = tx.objectStore('takes').get(id);
      request.onsuccess = () => resolve(request.result?.blob || null); request.onerror = () => reject(request.error);
    });
  }
  async function record(input) {
    const item = normalize(input);
    if (!item) return {saved:false, reason:input?.demo || input?.source === 'demo' ? 'demo' : 'invalid'};
    if (records.some(r => r.id === item.id)) return {saved:false, reason:'duplicate', summary:getSummary()};
    records.push(item); persist(); notify();
    if (input.blob instanceof Blob && input.blob.size > 0) {
      try { await storeBlob(item.id, input.blob); item.hasAudio = true; const saved = records.find(r => r.id === item.id); if (saved) saved.hasAudio = true; audioAvailable = true; persist(); }
      catch (_) { audioAvailable = false; }
    }
    notify();
    return {saved:true, id:item.id, metadataPersistent, audioSaved:item.hasAudio, summary:getSummary()};
  }
  function getSummary(now = Date.now()) { return {...summarize(records, now), metadataPersistent, audioAvailable}; }
  function minutes(seconds) { return new Intl.NumberFormat('zh-CN', {maximumFractionDigits:seconds > 0 && seconds < 60 ? 2 : 1}).format(seconds / 60); }
  function durationLabel(seconds) { const rounded = Math.round(seconds); return rounded < 60 ? `${rounded} 秒` : `${Math.floor(rounded / 60)} 分 ${rounded % 60} 秒`; }
  function dateLabel(at) { return new Date(at).toLocaleString('zh-CN', {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}); }

  function render(node) {
    const summary = getSummary(), weeks = Number(node.dataset.diaryWeeks) || 13, cells = calendar(Date.now(), weeks);
    const peak = Math.max(1, ...Object.values(summary.days).map(x => x.seconds));
    const selected = selectedDate && summary.days[selectedDate];
    const stat = (value, unit, label, tint) => `<div class="diary-stat ${tint}"><div><strong>${value}</strong><span>${unit}</span></div><span class="diary-stat-label">${label}</span></div>`;
    const months = [];
    for (let col = 0; col < weeks; col++) { const date = cells[col * 7].date, month = date.getMonth(); if (!col || month !== cells[(col - 1) * 7].date.getMonth()) months.push(`<span style="grid-column:${col+1}">${month + 1}月</span>`); }
    node.innerHTML = `<div class="diary-stats">${stat(summary.songCount,'首','录下的歌','diary-cream')}${stat(minutes(summary.totalSeconds),'分钟','唱过的时光','diary-blue')}${stat(summary.activeDays,'天','开口的日子','diary-sage')}${stat(summary.currentStreak,'天','连续在唱','diary-rose')}</div>
      <div class="diary-calendar-head"><h3>唱歌的日子</h3><span class="diary-period">近三个月</span></div>
      <div class="diary-chart-scroll"><div class="diary-chart" style="--diary-weeks:${weeks}"><div class="diary-weekdays" aria-hidden="true">${['一','二','三','四','五','六','日'].map(x=>`<span>${x}</span>`).join('')}</div><div class="diary-grid-and-months"><div class="diary-heat-grid" role="group" aria-label="近三个月唱歌日期，按周排列">${cells.map(({day,future,today})=>{ const entry = summary.days[day]; const level = entry ? Math.max(1, Math.min(4, Math.ceil(entry.seconds / peak * 4))) : 0; const label = future ? `${day}，还没到这一天` : `${day}，${entry ? `${entry.recordings}段录音，唱了${durationLabel(entry.seconds)}` : '还没有录音'}`; return `<button type="button" class="diary-heat-cell diary-level-${level}${today?' diary-today':''}${selectedDate===day?' diary-selected':''}" data-diary-date="${day}" title="${label}" aria-label="${label}" aria-pressed="${selectedDate===day}" ${future?'disabled':''}></button>`;}).join('')}</div><div class="diary-months" aria-hidden="true">${months.join('')}</div></div></div></div>
      <div class="diary-bottom"><p class="diary-day-detail" aria-live="polite">${selectedDate ? `${escape(selectedDate)} · ${selected ? `${selected.recordings} 段，${durationLabel(selected.seconds)}` : '这天还没开口，下一首等你。'}` : summary.songCount ? '每一格，都藏着你的声音。' : '第一首，从今天开始。'}</p><div class="diary-legend" aria-label="颜色由浅到深表示唱歌时长由少到多"><span>少</span>${[0,1,2,3,4].map(n=>`<i class="diary-level-${n}"></i>`).join('')}<span>多</span></div></div>
      <p class="diary-storage-note">${metadataPersistent ? '记录留在这个浏览器里。' : '浏览器未能保存记录，请先下载录音；刷新后本次统计可能丢失。'}${audioAvailable ? '' : ' 录音文件未能存入曲库，可在录音页下载。'}</p>`;
    node.querySelectorAll('[data-diary-date]').forEach(button => button.addEventListener('click', () => { selectedDate = button.dataset.diaryDate; render(node); node.querySelector(`[data-diary-date="${selectedDate}"]`)?.focus({preventScroll:true}); }));
  }
  function mount(container) {
    const node = typeof container === 'string' ? document.querySelector(container) : container;
    if (!node) return null;
    installStyles(); mounted.add(node); node.classList.add('diary-content'); render(node); return () => mounted.delete(node);
  }
  function releaseURLs() { activeURLs.forEach(url=>URL.revokeObjectURL(url)); activeURLs.clear(); }
  async function openLibrary() {
    installStyles();
    if (!library) {
      library = document.createElement('dialog'); library.className = 'diary-library'; library.setAttribute('aria-labelledby','diaryLibraryTitle');
      library.addEventListener('close', () => { library.querySelectorAll('audio').forEach(a=>{a.pause();a.removeAttribute('src');a.load();}); releaseURLs(); });
      document.body.append(library);
    }
    library.querySelectorAll('audio').forEach(a => a.pause());
    releaseURLs();
    library.innerHTML = `<div class="diary-library-head"><h2 id="diaryLibraryTitle">我的录音</h2><button type="button" class="diary-library-close" aria-label="关闭我的录音">×</button></div><div class="diary-library-body"><p class="diary-library-intro">每一首，都是你的声音。录音保存在这个浏览器里。</p><div class="diary-library-list"></div><p class="diary-library-message" role="status"></p></div>`;
    library.querySelector('.diary-library-close').onclick = () => library.close();
    const list = library.querySelector('.diary-library-list');
    const entries = records.slice().sort((a,b)=>b.at-a.at);
    if (!entries.length) list.innerHTML = '<p class="diary-library-empty">这里还很安静。唱完第一首，就会留下来。</p>';
    for (const entry of entries) {
      const row = document.createElement('article'); row.className = 'diary-library-row';
      row.innerHTML = `<div class="diary-library-info"><h3>${escape(entry.title)}</h3><p>${escape(dateLabel(entry.at))} · ${durationLabel(entry.duration)}</p></div><div class="diary-library-actions"><button type="button" data-listen ${entry.hasAudio?'':'disabled'}>听一听</button><button type="button" data-download ${entry.hasAudio?'':'disabled'}>下载</button></div><audio controls preload="none" hidden></audio>${entry.hasAudio?'':'<small>这段音频未保存在曲库</small>'}`;
      const audio = row.querySelector('audio');
      row.querySelector('[data-listen]').onclick = async () => {
        try {
          if (!audio.src) { const blob = await getBlob(entry.id); if (!blob) throw new Error('未找到录音文件'); const url = URL.createObjectURL(blob); activeURLs.add(url); audio.src = url; }
          library.querySelectorAll('audio').forEach(other=>{if(other!==audio)other.pause();}); audio.hidden = false; await audio.play();
        } catch (_) { library.querySelector('.diary-library-message').textContent = '这段录音暂时无法播放。'; }
      };
      row.querySelector('[data-download]').onclick = async () => {
        try {
          const blob = await getBlob(entry.id); if (!blob) throw new Error('未找到录音文件');
          const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `${entry.title.replace(/[\\/:*?"<>|]/g,'-')}-${dateKey(entry.at)}.wav`; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000);
        } catch (_) { library.querySelector('.diary-library-message').textContent = '未能读取这段录音，请保留你已下载的文件。'; }
      };
      list.append(row);
    }
    if (!library.open) library.showModal();
  }
  function installStyles() {
    if (document.getElementById('harmonyDiaryStyles')) return;
    const style = document.createElement('style'); style.id = 'harmonyDiaryStyles';
    style.textContent = `
.diary-content{color:var(--ink,#34425d);font-size:14px;--diary-cell:clamp(13px,2.25vw,28px);--diary-gap:7px}.diary-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:4px 0 20px}.diary-stat{padding:13px 10px;text-align:center;border:1px solid #c5c5bf;box-shadow:inset 1px 1px #ffffffba;min-width:0}.diary-stat strong{font-size:clamp(23px,2.5vw,34px);line-height:1.2;letter-spacing:-1px}.diary-stat div>span{font-size:13px;margin-left:5px}.diary-stat-label{display:block;color:#626775;font-size:13px;margin-top:4px}.diary-cream{background:#eee6d9}.diary-blue{background:#e0e6ed}.diary-sage{background:#e3e7dc}.diary-rose{background:#efe1df}.diary-calendar-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.diary-calendar-head h3{font-size:15px;margin:0}.diary-period{font-size:12px;color:#717886}.diary-chart-scroll{overflow:auto;padding:3px 2px 5px}.diary-chart{display:flex;gap:12px;width:fit-content;max-width:100%;margin:auto}.diary-weekdays{display:grid;grid-template-rows:repeat(7,var(--diary-cell));gap:var(--diary-gap);font-size:11px;color:#7b7e85;text-align:center;padding-top:0}.diary-weekdays span{display:grid;place-items:center}.diary-grid-and-months{min-width:0}.diary-heat-grid{display:grid;grid-auto-flow:column;grid-template-columns:repeat(var(--diary-weeks,13),var(--diary-cell));grid-template-rows:repeat(7,var(--diary-cell));gap:var(--diary-gap)}.diary-heat-cell{width:var(--diary-cell);height:var(--diary-cell);min-height:0;min-width:0;padding:0;border:1px solid transparent;border-radius:2px;box-shadow:none;transform:none;cursor:pointer;position:relative}.diary-heat-cell:disabled{opacity:.35;cursor:default}.diary-heat-cell:not(:disabled):hover,.diary-heat-cell.diary-selected{border-color:#596d89;box-shadow:0 0 0 2px #8da7c34d;transform:none}.diary-heat-cell.diary-today{outline:1px solid #6d7b91;outline-offset:2px}.diary-heat-cell:focus-visible{outline:2px solid #495f82;outline-offset:2px}.diary-level-0{background:#e6e4df!important}.diary-level-1{background:#d4dee6!important}.diary-level-2{background:#b8cbdc!important}.diary-level-3{background:#91abc5!important}.diary-level-4{background:#6487aa!important}.diary-months{display:grid;grid-template-columns:repeat(var(--diary-weeks,13),var(--diary-cell));column-gap:var(--diary-gap);height:20px;margin-top:6px;color:#737985;font-size:11px;white-space:nowrap}.diary-bottom{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-top:10px}.diary-day-detail{font-size:12px;color:#717886;margin:0}.diary-legend{display:flex;gap:4px;align-items:center;font-size:11px;color:#737985;white-space:nowrap}.diary-legend i{height:11px;width:11px;border-radius:1px}.diary-storage-note{font-size:10px!important;color:#80858c;margin:9px 0 0!important}.diary-library{width:min(720px,calc(100% - 32px));max-height:85vh;padding:0;background:#f3efe8;border:2px solid #707a88;box-shadow:3px 3px #aeb7c5;border-radius:2px;color:#34425d}.diary-library::backdrop{background:#27334b70;backdrop-filter:blur(3px)}.diary-library-head{display:flex;justify-content:space-between;align-items:center;padding:8px 13px;background:#384d73;color:white}.diary-library-head h2{font-size:18px;margin:0}.diary-library-close{min-height:30px;width:30px;padding:0;border:1px solid #aeb7c5;background:#eee8df;color:#34425d;box-shadow:inset 1px 1px white;border-radius:0;font-size:22px}.diary-library-body{padding:20px}.diary-library-intro{font-size:13px;color:#747b87;margin:0 0 14px}.diary-library-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;padding:15px 0;border-top:1px solid #d6d2cd;align-items:center}.diary-library-info{min-width:0}.diary-library-info h3{font-size:16px;overflow-wrap:anywhere;margin:0}.diary-library-info p{font-size:12px;color:#727985;margin:5px 0 0}.diary-library-actions{display:flex;gap:8px}.diary-library-actions button{padding:5px 10px;min-height:34px;font-size:13px}.diary-library-row audio{width:100%;grid-column:1/-1;height:40px}.diary-library-row small{grid-column:1/-1;font-size:11px;color:#85858a}.diary-library-message{font-size:13px;color:#905965}.diary-library-empty{padding:25px 0;color:#747b87;font-size:14px}@media(max-width:650px){.diary-content{--diary-cell:clamp(12px,3.3vw,22px);--diary-gap:5px}.diary-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.diary-chart{gap:8px}.diary-bottom{align-items:flex-start;flex-direction:column}.diary-library-row{grid-template-columns:1fr}.diary-library-actions{justify-content:flex-start}}@media(prefers-reduced-motion:reduce){.diary-heat-cell{transition:none}}`;
    document.head.append(style);
  }
  scope.addEventListener('storage', event => {
    if (event.key !== KEY && event.key !== null) return;
    if (event.newValue === null) { records = []; selectedDate = null; notify(); return; }
    try {
      const parsed = JSON.parse(event.newValue);
      const incoming = uniqueRecords(Array.isArray(parsed) ? parsed : parsed.records || []);
      records = mergeRecords(records, incoming);
      const known = new Map(incoming.map(r => [r.id, r]));
      // Repair genuinely missing additions only. This avoids storage-event loops.
      if (records.some(r => !known.has(r.id) || r.hasAudio && !known.get(r.id).hasAudio)) persist();
      notify();
    } catch (_) {}
  });
  scope.HarmonyDiary = {record, getSummary, mount, openLibrary, getBlob, list:()=>records.map(r=>({...r,days:r.days.map(d=>({...d}))})), refresh:notify};
})(typeof window !== 'undefined' ? window : globalThis);
