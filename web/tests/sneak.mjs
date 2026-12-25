import assert from "node:assert/strict";
import { route, sneak } from "../src/sneak.ts";

const a=route(()=>0), b=route(()=>1);
assert.notEqual(a[1].name,b[1].name);
assert.notEqual(a[3].x,b[3].x);
for(const path of [a,b]) {
  const play=sneak(path);
  let state=play(30,0);
  assert.equal(state.remaining,30);
  for(let i=0;i<1801 && !state.result;i++) state=play(1/60,(state.low+state.high)/2);
  assert.equal(state.event,"win");
  assert.equal(state.hearts,3);
  console.log("Finished in",30-state.remaining);
}
const quiet=sneak(a);
quiet(1,.4);
assert.equal(quiet(29,0).result,"Time’s up!");
const loud=sneak(a);
assert.equal(loud(.1,1).hearts,3);
assert.equal(loud(.5,0).alarm,0);
let s=loud(.1,1), wakes=0;
for(let i=0;i<1000 && !s.result;i++) {
  s=loud(.02,1);
  if(s.event==="wake") wakes++;
}
assert.equal(s.hearts,0);
assert.equal(wakes,3);
assert.equal(s.result,"The cat woke up!");
console.log("Silence, short spikes, three wake-ups and victory passed");

const { PitchTracker }=await import("../src/pitch.ts");
const { softVolume, softThreshold }=await import("../src/sneak.ts");
const tracker=new PitchTracker(48000,softThreshold);
let seed=17;
for(let block=0;block<60;block++) {
  const input=Float32Array.from({length:512},(_,i)=>{
    seed=(seed*16807)%2147483647;
    return .0002*(seed/2147483647-.5)+(block<30?0:.0006*Math.sin(2*Math.PI*210*(block*512+i)/48000));
  });
  const point=tracker.push(input,block*512);
  if(block<30) assert.equal(point?.midi??null,null);
  if(block>35) assert.ok(point.midi!==null);
}
const soft=sneak(a);
let state=soft(0,0);
for(let i=0;i<1800 && !state.result;i++) {
  const ratio=state.index===6?1.5:state.index===3?.78:1;
  state=soft(1/60,softVolume(.00042*ratio,.00042));
}
assert.equal(state.event,"win");
assert.equal(state.hearts,3);
console.log("Very soft tone and small dynamic changes passed");

const {softInput,softClarity}=await import("../src/sneak.ts");
for(const rate of [44100,48000]) {
  const pitch=new PitchTracker(rate,softThreshold,softClarity);
  const control=softInput();
  const game=sneak(a);
  let voiced=0, position=0;
  for(let block=0;block<360;block++) {
    const samples=Float32Array.from({length:512},(_,j)=>{
      seed=seed*16807%2147483647;
      const t=(512*block+j)/rate;
      const amplitude=block<100 || block>=280 ? 0 : block<130 ? .001 : .00009;
      return .0002*(seed/2147483647-.5)+amplitude*Math.sin(2*Math.PI*192*t);
    });
    const point=pitch.push(samples,block*512);
    if(!point) continue;
    control.push(point.time,point.level,point.midi!==null);
    const v=control.read((block+1)*512/rate);
    const current=game(512/rate,v);
    if(block<100) assert.equal(current.started,false);
    if(block>=180 && block<280 && v) voiced++;
    if(block===340) position=current.steps;
    if(block===359) assert.equal(current.steps,position);
  }
  assert.ok(voiced>90);
  assert.ok(position>120);
  console.log(rate,voiced,"quiet frames heard, stopped after breath");
}

const timer=sneak(a);
assert.equal(timer(45,0).remaining,30);
assert.equal(timer(1,.36).remaining,29);
assert.equal(timer(28,0).remaining,1);
assert.equal(timer(1,0).result,"Time’s up!");
for(const path of [a,b]) {
  const run=sneak(path);
  let frame=run(0,0);
  for(let i=0;i<1801 && !frame.result;i++) {
    const breath=i%240>=165;
    frame=run(1/60,breath?0:frame.index===6?.49:frame.index===3?.27:.36);
  }
  assert.equal(frame.event,"win");
  console.log("Finished with breathing breaks in",30-frame.remaining);
}
