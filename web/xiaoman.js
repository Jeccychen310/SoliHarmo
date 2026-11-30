/* Xiaoman's always-on life. story.js owns her poses and replies; this adds what
   happens when nobody clicks: small actions on a timer, a glance toward the
   pointer, and particles that match what the studio is doing. */
(() => {
  'use strict';
  const body = document.body, frames = [...document.querySelectorAll('.companion-touch')];
  if (!frames.length) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => reduced.matches || body.dataset.companionQuiet === 'true' || document.hidden;
  const activity = () => body.dataset.companionActivity || 'idle';
  const visible = frame => frame.offsetParent !== null;
  const random = (min, max) => min + Math.random() * (max - min);
  const pick = list => list[Math.floor(Math.random() * list.length)];

  for (const frame of frames) {
    for (const name of ['xm-shadow', 'xm-halo']) {
      const layer = document.createElement('span');
      layer.className = name;
      layer.setAttribute('aria-hidden', 'true');
      frame.prepend(layer);
    }
  }

  const KINDS = {
    note: {glyphs: ['♪', '♫', '♩'], tints: ['#8fa3c8', '#a391bd', '#7fb3a6']},
    petal: {glyphs: ['✿', '❀'], tints: ['#d9a3bd', '#e3b7c9', '#c9a0c4']},
    spark: {glyphs: ['✦', '✧', '⋆'], tints: ['#e2c27a', '#b9c7e6', '#f0d9a0']},
  };
  function spawn(frame, kind, count = 1) {
    const host = frame.querySelector('.companion-effects');
    if (!host || still() || !visible(frame)) return;
    for (let i = 0; i < count; i++) {
      const particle = document.createElement('span'), life = random(1.6, 2.6);
      particle.className = 'xm-particle';
      particle.textContent = pick(KINDS[kind].glyphs);
      const style = particle.style;
      style.setProperty('--x', `${random(12, 82)}%`);
      style.setProperty('--y', `${random(8, 46)}%`);
      style.setProperty('--dx', `${random(-26, 26)}px`);
      style.setProperty('--dy', `${random(-58, -30)}px`);
      style.setProperty('--spin', `${random(-40, 40)}deg`);
      style.setProperty('--size', `${random(13, 22)}px`);
      style.setProperty('--life', `${life}s`);
      style.setProperty('--tint', pick(KINDS[kind].tints));
      style.animationDelay = `${i * .14}s`;
      host.append(particle);
      setTimeout(() => particle.remove(), (life + i * .14) * 1000 + 100);
    }
  }

  // One-off body actions. CSS plays the matching keyframes while the attribute is set.
  const ACTIONS = [
    {name: 'hop', ms: 950, kind: 'petal', count: 3},
    {name: 'wiggle', ms: 1000, kind: 'note', count: 2},
    {name: 'tilt', ms: 1500, kind: 'spark', count: 2},
  ];
  function act(action = pick(ACTIONS)) {
    if (still()) return;
    for (const frame of frames) {
      if (!visible(frame)) continue;
      frame.dataset.xmAct = action.name;
      spawn(frame, action.kind, action.count);
      setTimeout(() => { if (frame.dataset.xmAct === action.name) delete frame.dataset.xmAct; }, action.ms);
    }
  }

  // Idle: an action every few seconds. Singing: a steady stream of notes.
  // Listening: she stays calm, and only loud moments throw a spark.
  function idleLoop() {
    if (activity() === 'idle' && !body.dataset.companionEmote) act();
    setTimeout(idleLoop, random(4500, 8500));
  }
  setInterval(() => {
    const now = activity();
    for (const frame of frames) {
      if (now === 'sing') spawn(frame, 'note', 1);
      else if (now === 'think' && Math.random() < .5) spawn(frame, 'spark', 1);
      else if (['listen', 'mark'].includes(now) && Number(getComputedStyle(body).getPropertyValue('--companion-level')) > .55) spawn(frame, 'spark', 1);
      else if (now === 'idle' && Math.random() < .3) spawn(frame, pick(['petal', 'note']), 1);
    }
  }, 800);

  // Glance toward the pointer. One write per animation frame at most.
  let pointerX = null, queued = false;
  addEventListener('pointermove', event => {
    pointerX = event.clientX;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const frame of frames) {
        if (!visible(frame)) continue;
        const box = frame.getBoundingClientRect();
        const look = Math.max(-1, Math.min(1, (pointerX - (box.left + box.width / 2)) / 420));
        frame.style.setProperty('--xm-look', still() ? '0' : look.toFixed(3));
      }
    });
  }, {passive: true});

  // Say hello on arrival and whenever a new page of the studio shows her.
  const hello = () => setTimeout(() => act(ACTIONS[0]), 700);
  addEventListener('studio:navigate', hello);
  hello();
  setTimeout(idleLoop, 5000);
})();
