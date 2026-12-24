import assert from "node:assert/strict";
import { chase, duration, obstacles, buildings } from "../src/chase.ts";

const run=chase();
const wait=run(20,null,.04,.5);
assert.equal(wait.distance,0);
assert.equal(wait.lead,1);
assert.equal(wait.y,buildings[0].roof-.04);
const up=run(.5,.3,.04,.5);
const drop=run(.3,null,.04,.5);
assert.ok(drop.y>up.y && drop.distance===up.distance && drop.lead<1);
assert.equal(run(.5,.3,.04,.5).lead,1);
assert.equal(run(9,null,.04,.5).result,"The cat caught you");
const crash=chase();
assert.equal(crash(2.8,.55,.04,.5).lives,2);
assert.equal(crash(.1,.55,.04,.5).lives,2);
assert.equal(crash(2.7,.25,.04,.5).lives,1);
assert.equal(crash(2.8,.55,.04,.5).result,"Out of hearts");
for(const [radius,reach] of [[.032,.59],[.061,.6],[.06,.36]]) {
  const fly=chase();
  for(let i=1;i<=duration*30+1;i++) {
    const t=i/30;
    const gate=obstacles.find(b=>t<=b.right) ?? obstacles.at(-1);
    // Fly the long stretches at one pitch, including both ends of each stretch.
    const target=t>6.65 && t<=15.4 ? .23 :
      t>23.3 && t<=31.6 ? .60 :
      t>39.4 && t<=46.8 ? .22 :
      (gate.top+Math.min(gate.roof,gate.bottom))/2;
    const state=fly(1/30,target,radius,reach);
    assert.equal(state.lives,3,"Collision at "+t);
    if(i>duration*30) assert.ok(state.result);
  }
}
console.log("Perch, takeoff, falling, catch, hearts and three complete flights passed.");
