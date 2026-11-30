'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {measure, classify, create} = require('../web/mic-meter.js');

function hub(properties = {}) {
  const listeners = new Map();
  return Object.assign({
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    emit(name) { for (const fn of [...(listeners.get(name) || [])]) fn(); },
    listenerCount() { return [...listeners.values()].reduce((sum, set) => sum + set.size, 0); }
  }, properties);
}
function fixture() {
  let time = 0, nextId = 0, amplitude = 0;
  const queued = new Map(), created = [];
  const view = hub();
  const barsRoot = {children: [], append(node) { this.children.push(node); }};
  const value = {textContent: ''}, status = {textContent: ''};
  const gauge = {attributes: {}, setAttribute(key, val) { this.attributes[key] = val; }};
  const root = {
    dataset: {},
    ownerDocument: {defaultView: view, createElement() { return {style: {values: {}, setProperty(key, val) { this.values[key] = val; }}}; }},
    querySelector(selector) { return {'#micLevelBars':barsRoot,'#micLevelValue':value,'#micLevelStatus':status,'#micLevelGauge':gauge}[selector]; }
  };
  const track = hub({readyState:'live', enabled:true, muted:false, stop() { throw Error('The monitor must not stop recording tracks'); }});
  const stream = {getAudioTracks:()=>[track]};
  const context = hub({
    state: 'running', destination: {speaker:true},
    createMediaStreamSource(received) {
      assert.equal(received, stream);
      const node = {connections:[], disconnected:0, connect(target) { this.connections.push(target); }, disconnect() { this.disconnected++; }};
      created.push(node); return node;
    },
    createAnalyser() {
      const node = {disconnected:0, reads:0, disconnect() { this.disconnected++; }, getFloatTimeDomainData(out) { this.reads++; for (let i=0;i<out.length;i++) out[i] = i%2 ? -amplitude : amplitude; }};
      created.push(node); return node;
    }
  });
  const meter = create(root, {
    now:()=>time,
    requestAnimationFrame(fn) { const id=++nextId; queued.set(id,fn); return id; },
    cancelAnimationFrame(id) { queued.delete(id); }
  });
  function step(ms=50) { time+=ms; const callbacks=[...queued.values()]; queued.clear(); for (const fn of callbacks) fn(time); }
  return {root,barsRoot,value,status,gauge,track,stream,context,view,meter,created,queued,step,setAmplitude(value) { amplitude=value; }};
}

test('real RMS ignores silence and DC offset, while raw clipping remains observable', () => {
  assert.deepEqual(measure(new Float32Array(32)),{rms:0,peak:0,level:0});
  assert.equal(measure(new Float32Array(32).fill(.25)).level,0);
  const low=measure(Float32Array.from([.01,-.01,.01,-.01]));
  const high=measure(Float32Array.from([.1,-.1,.1,-.1]));
  assert.ok(Math.abs(low.rms-.01)<1e-8);
  assert.ok(Math.abs(high.level-2/3)<1e-7);
  assert.ok(high.level>low.level);
  assert.equal(measure(Float32Array.from([1,-1])).level,1);
  assert.equal(measure(Float32Array.from([1,1])).peak,1);
  assert.equal(measure(Float32Array.from([NaN,Infinity])).level,0);
});

test('quiet detection waits through short pauses and clipping warnings hold briefly', () => {
  const memory={quietSince:null,hotUntil:0}, silence={rms:0,peak:0};
  assert.equal(classify(silence,0,memory),'active');
  assert.equal(classify(silence,1199,memory),'active');
  assert.equal(classify(silence,1200,memory),'quiet');
  assert.equal(classify({rms:.1,peak:.5},1250,memory),'active');
  assert.equal(classify({rms:.2,peak:.99},1300,memory),'hot');
  assert.equal(classify(silence,1899,memory),'hot');
  assert.equal(classify(silence,1900,memory),'active');
});

test('one silent analyser connection reads the recording stream and drives true rolling bars', () => {
  const f=fixture();
  assert.equal(f.root.dataset.state,'idle');
  assert.equal(f.value.textContent,'—');
  assert.equal(f.barsRoot.children.length,32);
  assert.equal(f.meter.start(f.context,f.stream),true);
  assert.deepEqual(f.created[0].connections,[f.created[1]]);
  assert.equal(f.created[0].connections.includes(f.context.destination),false);
  f.step();
  assert.equal(f.value.textContent,'0%');
  assert.ok(f.barsRoot.children.every(bar=>Number(bar.style.values['--level'])===0));
  f.setAmplitude(.1); f.step();
  assert.equal(f.value.textContent,'67%');
  assert.equal(f.gauge.attributes['aria-valuenow'],'67');
  assert.equal(f.barsRoot.children.at(-1).style.values['--level'],'0.6667');
  assert.equal(f.barsRoot.children.at(-2).style.values['--level'],'0.0000');
  f.step();
  assert.equal(f.barsRoot.children.at(-2).style.values['--level'],'0.6667');
  const reads=f.created[1].reads;f.step(10);assert.equal(f.created[1].reads,reads);
  f.meter.stop();
  assert.equal(f.queued.size,0);
  assert.equal(f.created[0].disconnected,1);
  assert.equal(f.created[1].disconnected,1);
  assert.equal(f.track.listenerCount(),0);
  assert.equal(f.context.listenerCount(),0);
  assert.equal(f.view.listenerCount(),0);
  assert.equal(f.value.textContent,'—');
});

test('mute, suspend and device end reset the display; recovery uses fresh real samples', () => {
  const f=fixture();f.meter.start(f.context,f.stream);f.setAmplitude(.1);f.step();
  f.track.muted=true;f.track.emit('mute');
  assert.equal(f.root.dataset.state,'muted');assert.equal(f.value.textContent,'—');
  f.track.muted=false;f.step();assert.equal(f.root.dataset.state,'active');assert.equal(f.value.textContent,'67%');
  f.context.state='suspended';f.step();assert.equal(f.root.dataset.state,'muted');
  f.context.state='running';f.step();assert.equal(f.root.dataset.state,'active');
  f.track.readyState='ended';f.track.emit('ended');
  assert.equal(f.root.dataset.state,'unavailable');assert.equal(f.queued.size,0);
});

test('restarts and pagehide release only the monitor; permission state cannot show stale levels', () => {
  const f=fixture();f.meter.start(f.context,f.stream);f.setAmplitude(.3);f.step();
  f.meter.start(f.context,f.stream);
  assert.equal(f.created[0].disconnected,1);assert.equal(f.created[1].disconnected,1);
  assert.equal(f.queued.size,1);assert.equal(f.track.listenerCount(),2);
  f.meter.setState('permission');
  assert.equal(f.root.dataset.state,'permission');assert.equal(f.value.textContent,'—');assert.equal(f.queued.size,0);
  f.meter.start(f.context,f.stream);f.view.emit('pagehide');
  assert.equal(f.root.dataset.state,'idle');assert.equal(f.queued.size,0);assert.equal(f.view.listenerCount(),0);
});

test('analyser errors are isolated from recording and stop all meter work', () => {
  const f=fixture();f.context.createAnalyser=()=>{throw Error('not supported');};
  assert.doesNotThrow(()=>assert.equal(f.meter.start(f.context,f.stream),false));
  assert.equal(f.root.dataset.state,'unavailable');assert.equal(f.created[0].disconnected,1);
  const g=fixture();g.meter.start(g.context,g.stream);
  g.created[1].getFloatTimeDomainData=()=>{throw Error('context lost');};
  assert.doesNotThrow(()=>g.step());
  assert.equal(g.root.dataset.state,'unavailable');assert.equal(g.queued.size,0);
});
