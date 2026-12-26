import type { Key } from "./i18n.ts";

type Stop = { name:Key, x:number, y:number, low:number, high:number };
export const clamp = (x:number) => Math.min(1,Math.max(0,x));

// Only this game listens down to about -94 dBFS. A hint of tone is still required.
export const softThreshold=.00002;
export const softClarity=.34;
export function softVolume(level:number,reference:number) {
  return Math.max(.15,clamp(.36+20*Math.log10(level/reference)/24));
}

export function route(random=Math.random):Stop[] {
  const offset=()=>Math.round(100*(random()-.5));
  const yarn=570+offset(), board=847+offset(), mouse=1060+offset();
  const swap=random()<.5;
  return [
    {name:"Rug", x:170,y:744, low:.27, high:.59},
    {name:swap?"Mouse":"Yarn", x:yarn-180,y:715, low:.20, high:.45},
    {name:"Floor", x:yarn+45,y:576, low:.31, high:.65},
    {name:"Loose board", x:board-110,y:712, low:.12, high:.34},
    {name:swap?"Yarn":"Mouse", x:board+95,y:720, low:.19, high:.42},
    {name:"Floor", x:mouse+78,y:619, low:.30, high:.63},
    {name:"Jump", x:1235,y:653, low:.43, high:.75},
    {name:"Cushion", x:1352,y:537, low:.28, high:.65},
    {name:"Treats", x:1450,y:464, low:0, high:1}
  ];
}
export type Route=ReturnType<typeof route>;
function band(path:Route,index:number,progress:number) {
  const here=path[index], there=path[index+1]??here;
  const blend=clamp((progress-.87)/.13);
  return {
    low:here.low+(there.low-here.low)*blend,
    high:here.high+(there.high-here.high)*blend
  };
}
export function sneak(path:Route) {
  let index=0, progress=0, remaining=30, hearts=3, alarm=0, freeze=0;
  let speed=0;
  let started=false, result:Key|""="", steps=0;
  return (dt:number, volume:number)=>{
    const segment=path[index];
    let event="";
    if(!result && (started || volume>0)) {
      started=true;
      dt=Math.min(dt,remaining);
      remaining=Math.max(0,remaining-dt);
      if(freeze>0) { speed=0; freeze=Math.max(0,freeze-dt); }
      else {
        const limits=band(path,index,progress);
        const excess=volume-limits.high;
        const old=alarm;
        alarm=clamp(alarm+dt*(excess>0 ? .28+excess*2 : -.58));
        if(old<.42 && alarm>=.42) event=segment.name==="Loose board"?"creak":"bell";
        if(alarm>=1) {
          hearts--;
          event="wake";
          freeze=1.65;
          alarm=0;
          if(!hearts) result="The cat woke up!";
        } else {
          const jump=index===6;
          const next=path[index+1];
          const distance=Math.hypot(next.x-segment.x,next.y-segment.y);
          // A quiet sound still earns a full step. Ease into stops between breaths.
          const target=!volume || jump ? 0 : excess>0 ? 48 : volume<limits.low ? 76 : 94;
          speed+=(target-speed)*(1-Math.exp(-dt*12));
          if(speed<.5) speed=0;
          if(jump) {
            if(progress>0 || volume>=limits.low) progress+=dt/.56;
          } else {
            const move=Math.min(speed*dt,distance*(1-progress));
            steps+=move;
            progress+=move/distance;
          }
          if(progress>=1-1e-8) {
            index++;
            progress=0;
            if(index===path.length-1) {
              result="Purrfect crime!";
              event="win";
            }
          }
        }
      }
      if(!remaining && !result) result="Time’s up!";
    }
    const {low,high}=band(path,index,progress);
    const hint:Key=result || (!started?"Start with a very soft mmm":freeze?"Caught!":volume>high?"Softer…":
      index===6 && progress>0?"Jumping!":index===6 && volume<low?"A little more voice to jump":
      !volume?"Hum to move":volume<low?"A touch more voice":"Just right");
    return {index,progress,steps,remaining,hearts,alarm,freeze,started,result,event,low,high,hint,volume};
  };
}
export type SneakState=ReturnType<ReturnType<typeof sneak>>;

// Learn the room before the first hum. Ignore isolated pitch guesses in noise.
export function softInput() {
  let floor=0, reference=0, last=-1, target=0;
  const noise:number[]=[], tones:number[]=[];
  return {
    get ready() { return floor>0; },
    push(time:number,level:number,voiced:boolean) {
      if(!floor) {
        noise.push(level);
        if(noise.length===60) floor=Math.max(softThreshold,noise.sort((a,b)=>a-b)[12]);
        return;
      }
      if(!voiced || level<floor*1.14) {
        if(!voiced && level<floor) floor=Math.max(softThreshold,floor*.9+level*.1);
        return;
      }
      if(time-last>.115) tones.length=0;
      last=time;
      tones.push(level);
      if(tones.length>9) tones.shift();
      if(tones.length<4) return;
      const median=[...tones].sort((a,b)=>a-b)[Math.floor(tones.length/2)];
      if(!reference) reference=median;
      // A loud first syllable must not lock out later, softer singing.
      if(median<reference*.58) reference+=.12*(median-reference);
      target=softVolume(median,reference);
    },
    read(now:number) { return tones.length>=4 && now-last<.16 ? target : 0; }
  };
}
