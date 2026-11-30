/* Studio additions that sit on top of app.js: the harmony feel choice, the
   instant before/after switch, the share card and the tempo Xiaoman nods to.
   app.js keeps its state in top-level bindings (arranged, bed, songName…),
   which other classic scripts can read by name. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const remember = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const recall = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const FEELS = [['close', '贴近', '几乎同时开口，适合快歌'], ['natural', '自然', '像第二遍演唱'], ['loose', '松弛', '更晚、更飘，适合慢歌']];

  /* 1. Harmony feel. app.js reads #harmonyFeel when it builds engine options. */
  const anchor = byId('preserveFormants')?.closest('label');
  if (anchor) {
    const label = document.createElement('label');
    label.className = 'feel-choice';
    const text = document.createElement('span'), hint = document.createElement('small'), select = document.createElement('select');
    text.textContent = '和声质感';
    select.id = 'harmonyFeel';
    for (const [value, name] of FEELS) select.add(new Option(name, value));
    select.value = FEELS.some(([value]) => value === recall('studio.harmony.feel')) ? recall('studio.harmony.feel') : 'natural';
    const describe = () => { hint.textContent = FEELS.find(([value]) => value === select.value)[2] + '。改动后重新生成和声。'; };
    select.addEventListener('change', () => { remember('studio.harmony.feel', select.value); describe(); });
    describe();
    text.append(hint);
    label.append(text, select);
    anchor.after(label);
  }

  /* 2. Before/after. The engine returns each harmony twice: `data` with the
        second-take treatment and `dry` without. Swapping them is instant. */
  let comparing = null; // the `arranged` array whose tracks are currently swapped to dry
  const modeRow = byId('mixListen')?.parentElement;
  const compare = document.createElement('button');
  compare.type = 'button';
  compare.id = 'harmonyCompare';
  compare.className = 'flat';
  compare.hidden = true;
  modeRow?.append(compare);
  function paintCompare() {
    const available = arranged.some(track => track.dry);
    if (comparing && comparing !== arranged) comparing = null; // a new generation replaced the tracks
    compare.hidden = !available;
    const dry = comparing === arranged;
    compare.setAttribute('aria-pressed', String(dry));
    compare.textContent = dry ? '正在听：原始和声 ⇄' : '正在听：润色和声 ⇄';
    compare.title = '在润色前后之间切换，听听差别';
  }
  compare.addEventListener('click', () => {
    if (generating || !arranged.some(track => track.dry)) return;
    for (const track of arranged) if (track.dry) [track.data, track.dry] = [track.dry, track.data];
    comparing = comparing === arranged ? null : arranged;
    compileMask();
    if (player) turnMix(liveMix); // restart playback at the same position with the other version
    paintCompare();
  });

  /* 3. Share card: a 1080 × 1350 picture of this take. */
  const actions = byId('getMix')?.parentElement;
  const share = document.createElement('button');
  share.type = 'button';
  share.id = 'shareCard';
  share.className = 'flat';
  share.textContent = '生成分享卡片';
  actions?.insertBefore(share, byId('getMix'));
  const loadImage = src => new Promise(resolve => {
    if (!src) { resolve(null); return; }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
  function fitText(context, text, maxWidth) {
    if (context.measureText(text).width <= maxWidth) return text;
    let cut = text;
    while (cut.length > 1 && context.measureText(cut + '…').width > maxWidth) cut = cut.slice(0, -1);
    return cut + '…';
  }
  async function drawCard() {
    const width = 1080, height = 1350, canvas = document.createElement('canvas'), c = canvas.getContext('2d');
    canvas.width = width; canvas.height = height;
    const sans = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
    c.fillStyle = '#f6f3f1'; c.fillRect(0, 0, width, height);
    c.strokeStyle = '#e4e1e6'; c.lineWidth = 1;
    for (let x = 0; x <= width; x += 36) { c.beginPath(); c.moveTo(x + .5, 0); c.lineTo(x + .5, height); c.stroke(); }
    for (let y = 0; y <= height; y += 36) { c.beginPath(); c.moveTo(0, y + .5); c.lineTo(width, y + .5); c.stroke(); }
    // Retro window
    const box = {x: 72, y: 96, w: width - 144, h: height - 330};
    c.fillStyle = '#c9ccd880'; c.fillRect(box.x + 10, box.y + 10, box.w, box.h);
    c.fillStyle = '#fffdfb'; c.fillRect(box.x, box.y, box.w, box.h);
    c.strokeStyle = '#4b5673'; c.lineWidth = 4; c.strokeRect(box.x, box.y, box.w, box.h);
    c.fillStyle = '#dfe4ee'; c.fillRect(box.x + 2, box.y + 2, box.w - 4, 62);
    c.beginPath(); c.moveTo(box.x, box.y + 64); c.lineTo(box.x + box.w, box.y + 64); c.stroke();
    c.fillStyle = '#4b5673'; c.font = `600 26px ${sans}`; c.textBaseline = 'middle';
    c.fillText('SoliHarmo · 和声日记', box.x + 26, box.y + 34);
    for (const [index, color] of ['#d9a3bd', '#e2c27a', '#8fb5a6'].entries()) { c.fillStyle = color; c.fillRect(box.x + box.w - 44 - index * 34, box.y + 22, 20, 20); }

    const coverSource = document.querySelector('.rec-song img')?.currentSrc || document.querySelector('.rec-song img')?.src;
    const [cover, xiaoman] = await Promise.all([loadImage(coverSource), loadImage('assets/companion-sing.png')]);
    const art = {x: box.x + 60, y: box.y + 120, size: 420};
    c.fillStyle = '#b9bfd080'; c.fillRect(art.x + 10, art.y + 10, art.size, art.size);
    c.fillStyle = '#e9ecf3'; c.fillRect(art.x, art.y, art.size, art.size);
    if (cover) {
      const side = Math.min(cover.naturalWidth, cover.naturalHeight);
      c.drawImage(cover, (cover.naturalWidth - side) / 2, (cover.naturalHeight - side) / 2, side, side, art.x, art.y, art.size, art.size);
    } else {
      c.fillStyle = '#9aa6c4'; c.font = `200px ${sans}`; c.textAlign = 'center'; c.fillText('♪', art.x + art.size / 2, art.y + art.size / 2 + 10); c.textAlign = 'left';
    }
    c.strokeStyle = '#4b5673'; c.lineWidth = 4; c.strokeRect(art.x, art.y, art.size, art.size);
    if (xiaoman) c.drawImage(xiaoman, box.x + box.w - 430, box.y + 150, 400, 400);

    const left = box.x + 60, textWidth = box.w - 120;
    let y = art.y + art.size + 96;
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#34405e'; c.font = `700 76px ${sans}`;
    c.fillText(fitText(c, !songName ? '一段清唱' : songName.includes('《') ? songName : `《${songName.replace(/\.[a-z0-9]{2,5}$/i, '')}》`, textWidth), left - 8, y);
    y += 70;
    c.fillStyle = '#7b7f93'; c.font = `400 34px ${sans}`;
    const voices = arranged.map(track => track.label).join(' + ');
    c.fillText(fitText(c, voices ? `我的声音 + ${voices}` : '我的声音', textWidth), left, y);
    y += 84;
    const seconds = Math.round((rawVoice || ref)?.duration || 0), today = new Date();
    const facts = [
      ['唱了', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`],
      ['和声', `${arranged.length} 条`],
      ['日期', `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`],
    ];
    const cell = textWidth / facts.length;
    facts.forEach(([name, value], index) => {
      const x = left + index * cell;
      c.fillStyle = ['#e8eef7', '#f6e9ee', '#e9f1ec'][index]; c.fillRect(x, y, cell - 20, 150);
      c.strokeStyle = '#c3c8d6'; c.lineWidth = 2; c.strokeRect(x, y, cell - 20, 150);
      c.fillStyle = '#8a8fa3'; c.font = `400 26px ${sans}`; c.fillText(name, x + 24, y + 48);
      c.fillStyle = '#34405e'; c.font = `700 ${value.length > 6 ? 40 : 50}px ${sans}`; c.fillText(value, x + 24, y + 116);
    });
    c.fillStyle = '#34405e'; c.font = `700 40px ${sans}`;
    c.fillText('独唱出发，和声相遇。', 72, height - 92);
    c.fillStyle = '#8a8fa3'; c.font = `400 26px ${sans}`;
    c.fillText('用自己的声音陪自己合唱 · rayford295.github.io/SoliHarmo', 72, height - 48);
    return canvas;
  }
  share.addEventListener('click', async () => {
    if (!ref || share.disabled) return;
    share.disabled = true;
    try {
      const canvas = await drawCard();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('empty card');
      download(blob, 'soliharmo-card.png');
      set('exportInfo', '分享卡片已保存为图片。');
    } catch (error) {
      set('exportInfo', '暂时没能生成卡片，请再试一次。', true);
      console.warn('Share card:', error.name);
    } finally { share.disabled = false; }
  });

  /* 4. Tempo. xiaoman.css reads --xm-beat while a song plays; one sway is two beats. */
  let measured = null;
  function followTempo() {
    if (bed === measured) return;
    measured = bed;
    const result = bed && window.StudioTempo?.estimate(bed.getChannelData(0), bed.sampleRate);
    if (result) document.body.style.setProperty('--xm-beat', `${(120 / result.bpm).toFixed(3)}s`);
    else document.body.style.removeProperty('--xm-beat');
    document.body.dataset.tempo = result ? String(Math.round(result.bpm)) : '';
  }

  setInterval(() => { paintCompare(); followTempo(); share.hidden = !ref; }, 400);
  paintCompare();
  window.SoliExtras = {drawCard};
})();
