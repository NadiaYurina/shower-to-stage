import assert from "node:assert/strict";
import { Choir, phrases, offset, sung, WAIT } from "../src/choir.ts";

const dt=1/60;
function run(game,seconds,midi) {
  const events=[];
  for(let t=0;t<seconds;t+=dt) {
    game.step(dt,typeof midi==="function"?midi(game):midi);
    if(game.event) events.push(game.event);
  }
  return events;
}
function until(game,phase) {
  for(let i=0;i<600 && game.phase!==phase;i++) game.step(dt,null);
  assert.equal(game.phase,phase);
}
function tune(game,root=55.2) {
  run(game,.5,null);
  assert.equal(game.phase,"tune");
  run(game,.4,root);
  run(game,.4,root+3);
  assert.equal(game.root,null,"A jump starts the tuning again");
  run(game,1,root);
  assert.equal(game.root,Math.round(root));
  assert.equal(game.phase,"ready");
  assert.deepEqual(run(game,.6,null),["phrase"]);
}

assert.equal(offset(60,60),0);
assert.equal(offset(72.3,60).toFixed(1),"0.3");
assert.equal(offset(47.6,60).toFixed(1),"-0.4");
assert.equal(offset(59,60),-1);

// A perfect singer clears all phrases without losing a heart.
const good=new Choir();
tune(good);
for(let round=0;round<phrases.length;round++) {
  assert.equal(good.phase,"listen");
  assert.equal(good.playing,0);
  run(good,sung(good.phrase)+.5,null);
  assert.equal(good.phase,"sing");
  const events=run(good,phrases[round].length*.4+.05,g=>g.phase==="sing"?g.target+.2:null);
  assert.equal(events.filter(e=>e==="note").length,phrases[round].length-1);
  assert.equal(events.at(-1),"clear");
  assert.equal(good.round,round+1);
  run(good,1.75,null);
}
assert.equal(good.phase,"won");
assert.equal(good.hearts,3);

// Off pitch for too long costs a heart and the cat sings the same phrase again.
const bad=new Choir();
tune(bad,48);
until(bad,"sing");
assert.deepEqual(run(bad,WAIT-.3,g=>g.target+1),[]);
assert.equal(bad.off,1);
assert.deepEqual(run(bad,.4,g=>g.target+1),["miss"]);
assert.equal(bad.hearts,2);
assert.deepEqual(run(bad,1.6,null),["phrase"]);
assert.equal(bad.round,0);
until(bad,"sing");
run(bad,WAIT+.1,null);
run(bad,1.6,null);
until(bad,"sing");
run(bad,WAIT+.1,null);
assert.equal(bad.hearts,0);
assert.deepEqual(run(bad,1.6,null),["lost"]);

// A short touch of the right note is not enough; an octave mistake of the detector is forgiven.
const touch=new Choir();
tune(touch,60);
until(touch,"sing");
run(touch,.2,61);
run(touch,.2,72);
assert.equal(touch.matched,0);
assert.deepEqual(run(touch,.3,72),["clear"]);
// Short bursts with gaps never add up to a held note.
const bursts=new Choir();
tune(bursts,57);
until(bursts,"sing");
for(let i=0;i<8;i++) {
  run(bursts,.1,57);
  run(bursts,.15,null);
}
assert.equal(bursts.matched,0);
assert.equal(bursts.round,0);
// Even gaps shorter than a break take back what the burst added.
for(let i=0;i<7;i++) {
  for(let f=0;f<6;f++) bursts.step(dt,57);
  for(let f=0;f<6;f++) bursts.step(dt,null);
}
assert.equal(bursts.round,0);
assert.equal(bursts.phase,"sing");
console.log("Tuning, matching, misses, octave forgiveness and victory passed");
