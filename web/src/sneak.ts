export const clamp = (x:number) => Math.min(1,Math.max(0,x));

// Only this game listens down to about -76 dBFS. A hint of tone is still required.
export const softThreshold=.00015;
export function softVolume(level:number,reference:number) {
  return Math.max(.04,clamp(.36+20*Math.log10(level/reference)/18));
}

export function route(random=Math.random) {
  const offset=()=>Math.round(100*(random()-.5));
  const yarn=570+offset(), board=847+offset(), mouse=1060+offset();
  const swap=random()<.5;
  return [
    {name:"Rug", x:170,y:744, low:.27, high:.59, length:7},
    {name:swap?"Mouse":"Yarn", x:yarn-180,y:715, low:.20, high:.45, length:6},
    {name:"Floor", x:yarn+45,y:576, low:.31, high:.65, length:6},
    {name:"Loose board", x:board-110,y:712, low:.12, high:.34, length:4},
    {name:swap?"Yarn":"Mouse", x:board+95,y:720, low:.19, high:.42, length:6},
    {name:"Floor", x:mouse+78,y:619, low:.30, high:.63, length:4},
    {name:"Jump", x:1235,y:653, low:.48, high:.75, length:3},
    {name:"Cushion", x:1352,y:537, low:.28, high:.65, length:3},
    {name:"Treats", x:1450,y:464, low:0, high:1, length:0}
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
  let index=0, progress=0, remaining=60, hearts=3, alarm=0, freeze=0;
  let started=false, result="", steps=0;
  return (dt:number, volume:number)=>{
    const segment=path[index];
    let event="";
    if(!result && (started || volume>0)) {
      started=true;
      remaining=Math.max(0,remaining-dt);
      if(freeze>0) freeze=Math.max(0,freeze-dt);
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
        } else if(volume>0 || (index===6 && progress>0)) {
          const jump=index===6;
          const pace=jump ? (progress>0 || volume>=limits.low ? 4 : 0) :
            volume<limits.low ? .94*volume/limits.low :
            volume>limits.high ? .38 : 1;
          const move=dt*pace;
          // Gait follows distance across the floor, independent of the frame rate.
          const next=path[index+1];
          if(!jump) steps+=Math.hypot(next.x-segment.x,next.y-segment.y)*Math.min(move/segment.length,1-progress);
          progress+=move/segment.length;
          if(progress>=1) {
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
    const hint=result || (!started?"Start with a very soft mmm":freeze?"Caught!":volume>high?"Softer…":
      index===6 && progress>0?"Jumping!":index===6 && volume<low?"A little more voice to jump":
      !volume?"Hum to move":volume<low?"A touch more voice":"Just right");
    return {index,progress,steps,remaining,hearts,alarm,freeze,started,result,event,low,high,hint,volume};
  };
}
export type SneakState=ReturnType<ReturnType<typeof sneak>>;
