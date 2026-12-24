import assert from 'node:assert/strict';
import {Breath,targets,hiss} from '../src/breath.ts';
const bins=new Float32Array(1024).fill(-100);
bins[15]=-20;
assert.equal(hiss(bins,22),0);
bins.fill(-100);
bins.fill(-55,185,420);
assert.ok(hiss(bins,22)>.001);
const s=new Breath();
function run(seconds,value=0){
  for(let i=0;i<seconds*100;i++)s.step(.01,value);
}
run(60);
assert.equal(s.hearts,3);
run(.9,.02);run(.1);run(.4,.02);run(2);
assert.equal(s.hearts,2);
run(8,.02);run(2);
assert.equal(s.hearts,1);
run(3,.45);run(2);
assert.equal(s.phase,'lost');
const game=new Breath();
for(const target of targets){
  assert.equal(game.target,target);
  for(let i=0;i<target*100+10;i++)game.step(.01,.02);
  assert.ok(game.release);
  for(let i=0;i<180;i++)game.step(.01,0);
}
assert.equal(game.phase,'won');
assert.equal(game.hearts,3);
