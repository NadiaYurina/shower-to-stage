import type { HeardPoint } from "./pitch.ts";

const steps = [1, 0, -1, 1.5, -1.5, 0];
const median = (a:number[]) => a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
export class Hunt {
  x=600; y=280; count=0; hold=0; voiced=false;
  jump=0; ready=false;
  private baseline: [number,number][]=[];
  private pitch=0;
  private db=0;
  private last=0;
  private remaining=0;
  mode:number;
  constructor(mode:number){this.mode=mode}
  get done(){return this.count===steps.length && !this.jump}
  get target(){
    const step=steps[this.count];
    if(this.mode===3 || step===undefined) return null;
    return {x:600+(this.mode===0?0:this.mode===1?150:-150)*step,
            y:280-(this.mode===1?0:100)*step};
  }
  get distance(){
    const t=this.target;
    return t?Math.hypot(this.x-t.x,this.y-t.y):Infinity;
  }
  hear({time,midi,level}:HeardPoint){
    const dt=Math.max(0,Math.min(.05,time-this.last));
    this.last=time;
    this.voiced=midi!==null && level>0;
    if(this.jump || this.done) return;
    if(midi===null || !this.voiced){
      this.hold=0;
      if(!this.ready) this.baseline=[];
      return;
    }
    const db=20*Math.log10(level);
    if(!this.ready){
      this.baseline.push([midi,db]);
      this.hold+=dt;
      if(this.hold>=1){
        this.pitch=median(this.baseline.map(p=>p[0]));
        this.db=median(this.baseline.map(p=>p[1]));
        this.ready=true;
        this.hold=0;
      }
      return;
    }
    const smooth=1-Math.exp(-dt/.105);
    const dx=Math.min(490,Math.max(-490,(db-this.db)*30));
    const dy=Math.min(200,Math.max(-200,(this.pitch-midi)*50));
    this.x+=(600+dx-this.x)*smooth;
    this.y+=(280+dy-this.y)*smooth;
    if(this.mode===3){
      this.remaining+=dt;
      if(this.remaining>2){this.jump=.72; this.remaining=0}
      return;
    }
    this.hold=this.distance<=65?this.hold+dt/.65:0;
    if(this.hold>=1){this.count++; this.hold=0; this.jump=.72}
  }
}
