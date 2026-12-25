import assert from "node:assert/strict";
import { route, sneak } from "../src/sneak.ts";

const a=route(()=>0), b=route(()=>1);
assert.notEqual(a[1].name,b[1].name);
assert.notEqual(a[3].x,b[3].x);
for(const path of [a,b]) {
  const play=sneak(path);
  let state=play(30,0);
  assert.equal(state.remaining,60);
  for(let i=0;i<3601 && !state.result;i++) state=play(1/60,(state.low+state.high)/2);
  assert.equal(state.event,"win");
  assert.equal(state.hearts,3);
  console.log("Finished in",60-state.remaining);
}
const quiet=sneak(a);
quiet(1,.4);
assert.equal(quiet(59,0).result,"Time’s up!");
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
for(let i=0;i<3600 && !state.result;i++) {
  const ratio=state.index===6?1.5:state.index===3?.78:1;
  state=soft(1/60,softVolume(.00042*ratio,.00042));
}
assert.equal(state.event,"win");
assert.equal(state.hearts,3);
console.log("Very soft tone and small dynamic changes passed");
