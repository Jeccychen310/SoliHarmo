/* Original LRC lines are the only source of timed harmony selections. */
(function (scope) {
  'use strict';

  // Match the app's existing tokens for lyric display; never use them to split time.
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
        for (const [, minute, second, fraction] of stamps) {
          rows.push({at: Number(minute) * 60 + Number(second) + (fraction ? Number(`0.${fraction}`) : 0) + offset, text, tokens: tokens.slice()});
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

  const api = {parse, forTake};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (typeof define === 'function' && define.amd) define([], () => api);
  else scope.StudioHarmonyLyrics = api;
})(typeof window !== 'undefined' ? window : globalThis);
