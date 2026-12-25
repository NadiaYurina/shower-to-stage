import test from "node:test";
import assert from "node:assert/strict";
import { Hunt } from "../src/hunt.ts";

function round(mode) {
  const game=new Hunt(mode);
  let time=0;
  function sing(pitch,db,frames=110){
    for(let i=0;i<frames;i++)game.hear({time:time+=.01,midi:pitch===null?null:60+pitch,level:.1*10**(db/20)});
  }
  sing(0,0);
  assert.ok(game.ready);
  return {game,sing};
}
for(const mode of [0,1,2])test("six catches in mode "+mode,()=>{
  const {game,sing}=round(mode);
  sing(2,5);
  assert.equal(game.count,0);
  for(const n of [1,0,-1,1.5,-1.5,0]){
    sing(mode===1?0:2*n,mode===0?0:mode===1?5*n:-5*n,150);
    assert.ok(game.jump);
    game.jump=0;
  }
  assert.ok(game.done);
});
test("silent frames cannot score and free play never ends",()=>{
  const {game,sing}=round(0);
  sing(2,0,45);
  sing(null,0);
  assert.equal(game.count,0);
  assert.equal(game.hold,0);
  const free=round(3);
  free.sing(-2,4,300);
  assert.ok(free.game.x>600 && free.game.y>280);
  assert.equal(free.game.target,null);
  assert.equal(free.game.count,0);
});
