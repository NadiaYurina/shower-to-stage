import type { Key } from "./i18n.ts";

export const targets = [4,5,6,8,10,12,15,18,20,23,26,30];

// Compare the hiss band with both the room and the lower voice frequencies.
export function hiss(bins:Float32Array, hz:number) {
  let high=0, low=0;
  for(let i=1;i<bins.length && i*hz<11500;i++) {
    const power=10**(bins[i]/10);
    if(i*hz>3200) high+=power;
    else if(i*hz>180) low+=power;
  }
  return high>low*.16 ? Math.sqrt(high) : 0;
}

export class Breath {
  round=0;
  hearts=3;
  elapsed=0;
  phase:"ready"|"blow"|"float"|"burst"|"won"|"lost"="ready";
  age=0;
  hint:Key|""="";
  pressure=0;
  private quiet=0;
  private baseline=0;
  get target(){return targets[this.round]}
  get release(){return this.elapsed>=this.target}
  get done(){return this.phase==="won" || this.phase==="lost"}

  step(dt:number, level:number) {
    this.age+=dt;
    this.quiet=level ? 0 : this.quiet+dt;
    if(this.done) return;
    if(this.phase==="burst" || this.phase==="float") {
      if(this.age<1.35) return;
      if(!this.hearts) {this.phase="lost";return}
      if(this.phase==="float" && this.round===targets.length-1){this.phase="won";return}
      // A sustained sound cannot start the next bubble.
      if(this.quiet<.35) return;
      if(this.phase==="float") this.round++;
      this.elapsed=this.pressure=this.baseline=this.age=0;
      this.phase="ready";
      return;
    }
    if(this.phase==="ready") {
      if(!level){this.elapsed=0;return}
      this.elapsed+=dt;
      if(this.elapsed<.16) return;
      this.phase="blow";
      this.hint="";
      this.baseline=level;
      this.age=0;
      return;
    }
    if(!level && this.quiet<.25) return;
    if(level) {
      this.elapsed+=dt;
      if(this.age<.45) this.baseline+=.12*(level-this.baseline);
      const loud=level>Math.max(.085,this.baseline*4) || level>.35;
      this.pressure=Math.max(0,this.pressure+(loud?dt:-2*dt));
      if(this.pressure<.65 && this.elapsed<this.target+1.25) return;
    }
    this.age=0;
    if(!level && this.release) {
      this.phase="float";
      this.hint="Nice release!";
    } else {
      this.phase="burst";
      this.hearts--;
      this.hint=this.pressure>=.65?"Try a softer hiss.":level?"Stop when the ring lights up.":"A little early. Try again when ready.";
    }
  }
}
