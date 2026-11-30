/* Original lyrics with line mapping, explicit word times and labelled estimates. */
(function (scope) {
  'use strict';

  // Preserve lexical display tokens separately from timestamp metadata.
  function tokenTexts(text) {
    return text.normalize('NFC').replace(/\p{Script=Han}/gu, value => ` ${value} `)
      .match(/\p{Script=Han}|[\p{L}\p{M}\p{N}]+(?:[’'][\p{L}\p{M}\p{N}]+)*/gu) || [];
  }

  function parse(content) {
    const source = String(content ?? '').replace(/^\uFEFF/, '');
    const offset = Number(source.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/mi)?.[1] || 0) / 1000;
    const rows = [];
    for (const line of source.split(/\r\n?|\n/)) {
      const stamps = [...line.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
      if (!stamps.length && /^\s*(?:\[[^\]]*:[^\]]*\]\s*)+$/.test(line)) continue;
      const text = line.replace(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]|<\d+:\d+(?:[.:]\d+)?>/g, '').trim();
      const tokens = tokenTexts(text);
      if (stamps.length) {
        const inline = [...line.matchAll(/<(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?>/g)];
        const inlineTimes = inline.map(m => Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(`0.${m[3]}`) : 0) + offset);
        const tagged = inline.map((m, i) => ({tokens: tokenTexts(line.slice(m.index + m[0].length, inline[i + 1]?.index)), a: inlineTimes[i], b: inlineTimes[i + 1] ?? null})).filter(w => w.tokens.length);
        const exact = tagged.length === tokens.length && tagged.every((w, i) => w.tokens.length === 1 && w.tokens[0] === tokens[i] && (w.b === null || w.b > w.a));
        const firstAt = Number(stamps[0][1]) * 60 + Number(stamps[0][2]) + (stamps[0][3] ? Number(`0.${stamps[0][3]}`) : 0) + offset;
        for (const [, minute, second, fraction] of stamps) {
          const at = Number(minute) * 60 + Number(second) + (fraction ? Number(`0.${fraction}`) : 0) + offset;
          const row = {at, text, tokens: tokens.slice()};
          if (exact && tagged.length && tagged[0].a >= firstAt) row.wordTimes = tagged.map(w => ({a: w.a + at - firstAt, b: w.b === null ? null : w.b + at - firstAt}));
          rows.push(row);
        }
      } else if (text) rows.push({at: null, text, tokens});
    }
    // Stable ordering keeps simultaneous lines and original plain-text order.
    // Untimed text remains available for display, after the timestamped lines.
    return rows.sort((a, b) => a.at === null ? (b.at === null ? 0 : 1) : b.at === null ? -1 : a.at - b.at);
  }

  function forTake(rows, start, duration, songDuration) {
    if (!Array.isArray(rows) || !Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return [];
    const takeEnd = start + duration;
    if (!Number.isFinite(takeEnd)) return [];
    const songEnd = Number.isFinite(songDuration) && songDuration >= 0 ? songDuration : takeEnd;
    const timed = rows.filter(row => row && Number.isFinite(row.at)).slice().sort((a, b) => a.at - b.at);
    const phrases = [];
    for (let first = 0; first < timed.length;) {
      let next = first + 1;
      while (next < timed.length && timed[next].at === timed[first].at) next++;
      const at = timed[first].at;
      const end = Math.min(next < timed.length ? timed[next].at : songEnd, songEnd);
      const a = Math.max(0, at - start), b = Math.min(duration, end - start);
      if (b > a) {
        for (let index = first; index < next; index++) {
          const text = typeof timed[index].text === 'string' ? timed[index].text : '';
          if (!text.trim()) continue;
          phrases.push({a, b, at, text, words: [{t: text, a, b, on: false}], kind: 'LRC 原词'});
        }
      }
      first = next;
    }
    return phrases;
  }

  // Split display text without losing spaces or punctuation. Chinese characters
  // are individual controls; apostrophes stay inside English words.
  function units(text) {
    const matches = [...text.matchAll(/\p{Script=Han}|[\p{L}\p{M}\p{N}]+(?:[’'][\p{L}\p{M}\p{N}]+)*/gu)];
    return matches.map((m, i) => ({t: m[0], prefix: text.slice(i ? matches[i - 1].index + matches[i - 1][0].length : 0, m.index), suffix: i === matches.length - 1 ? text.slice(m.index + m[0].length) : ''}));
  }

  // Ordinary LRC contains no word timing. Estimate within the ORIGINAL line,
  // then clip to the take (never redistribute time over a clipped sentence).
  // Explicit enhanced-LRC times take precedence; inferred times remain labelled.
  function forTakeTokens(rows, start, duration, songDuration) {
    return forTake(rows, start, duration, songDuration).map(p => {
      const row = rows.find(r => r.at === p.at && r.text === p.text);
      const next = rows.filter(r => Number.isFinite(r.at) && r.at > p.at).reduce((n, r) => Math.min(n, r.at), Infinity);
      const end = Math.min(next, Number.isFinite(songDuration) ? songDuration : start + duration);
      const parts = units(p.text);
      p.words = parts.map((part, i) => {
        const explicit = row?.wordTimes?.[i];
        const a = Math.max(0, Math.min(duration, (explicit?.a ?? (p.at + (end - p.at) * i / parts.length)) - start));
        const b = Math.max(0, Math.min(duration, Math.min(end, explicit ? (explicit.b ?? end) : p.at + (end - p.at) * (i + 1) / parts.length) - start));
        return {...part, a, b, originalA: a, originalB: b, on: false, available: b > a, timing: explicit ? 'lrc' : 'estimated', originalTiming: explicit ? 'lrc' : 'estimated'};
      });
      return p;
    });
  }

  function selectTokens(phrases, first, last, on = true) {
    const all = phrases.flatMap(p => p.words), lo = Math.min(first, last), hi = Math.max(first, last);
    all.forEach((w, i) => { if (i >= lo && i <= hi && w.available !== false) w.on = on; });
  }

  function retime(word, a, b, min, max) {
    if (!word || !Number.isFinite(a) || !Number.isFinite(b) || a < min || b > max || b - a < .02 - 1e-8) return false;
    word.a = a; word.b = b; word.timing = 'manual'; word.available = true;
    return true;
  }

  const api = {parse, forTake, forTakeTokens, selectTokens, retime};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (typeof define === 'function' && define.amd) define([], () => api);
  else scope.StudioHarmonyLyrics = api;
})(typeof window !== 'undefined' ? window : globalThis);
