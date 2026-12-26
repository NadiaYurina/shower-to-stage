import { t } from "./i18n";
import type { Route, SneakState } from "./sneak";
import roomUrl from "./art/studio-night.webp";
import sleeperUrl from "./art/sleeper.webp";
import catsUrl from "./art/studio-cats.webp";

const room=new Image(), cats=new Image(), sleeper=new Image();
export function loadRoom() {
  room.src=roomUrl;
  cats.src=catsUrl;
  sleeper.src=sleeperUrl;
  return Promise.all([room.decode(),cats.decode(),sleeper.decode()]);
}

// Source rectangles for the three alert states, gait, leap, sit and toys.
const frames=[
  [0,120,717,444],[717,120,717,444],[1441,120,717,444],
  [23,446,382,306],[438,446,380,302],[839,450,407,298],
  [20,866,398,288],[462,836,320,364],
  [844,946,197,200],[1042,976,199,92]
];
export function roomView(canvas:HTMLCanvasElement, path:Route) {
  const c=canvas.getContext("2d")!;
  function oval(x:number,y:number,w:number,h:number,color:string) {
    c.beginPath();
    c.ellipse(x,y,w,h,0,0,2*Math.PI);
    c.fillStyle=color;
    c.fill();
  }
  function sprite(id:number,x:number,y:number,width:number) {
    const [sx,sy,w,h]=frames[id];
    c.drawImage(id<3?sleeper:cats,sx,sy,w,h,x-width/2,y-width*h/w,width,width*h/w);
  }
  function paw(x:number,y:number,angle:number) {
    c.save();
    c.translate(x,y);
    c.rotate(angle);
    const color="#fff1ba";
    oval(-3,0,6,8,color);
    for(const dy of [-9,-3,3,9]) oval(Math.abs(dy)>4?2:8,dy,3.8,2.9,color);
    c.restore();
  }
  // Ease through turns with a shared tangent. Keep the takeoff and landing fixed.
  function position(i:number,t:number) {
    const a=path[i], b=path[i+1]??a;
    const before=i>0 && i<6 ? path[i-1] : a;
    const after=i<5 ? path[i+2] : b;
    function axis(key:"x"|"y") {
      const delta=b[key]-a[key];
      const tangent=(u:number,v:number)=>u*v>0 ? 2*u*v/(u+v) : 0;
      const start=before===a ? delta : tangent(a[key]-before[key],delta);
      const end=after===b ? delta : tangent(delta,after[key]-b[key]);
      return a[key]+delta*t+t*(1-t)*((1-t)*(start-delta)-t*(end-delta));
    }
    return {x:axis("x"),y:axis("y")};
  }
  return (s:SneakState,time:number)=>{
    c.drawImage(room,0,0);
    const awake=s.freeze>0 || s.hearts===0;
    const alert=awake?2:s.alarm>.4?1:0;
    oval(802,365,193,19,"#32152c70");
    sprite(alert,800,374,390);
    c.fillStyle=alert?"#fff1c8":"#fff0cb";
    c.textAlign="center";
    c.font="bold 54px Georgia";
    c.shadowColor="#45213c";
    c.shadowBlur=9;
    if(alert) c.fillText(awake?"!":"?",1038,176);
    else for(let j=0;j<3;j++) {
      c.font="italic bold "+(48-j*8)+"px Georgia";
      c.fillText("Z",1018+38*j,187-24*j+6*Math.sin(time*2-j));
    }
    c.shadowBlur=0;
    const board=path[3].x;
    c.save();
    c.translate(board-15,700);
    c.rotate(-.03);
    c.fillStyle="#633326";
    c.fillRect(0,0,226,54);
    c.fillStyle="#d89152";
    c.fillRect(2,2,220,43);
    for(const x of [15,208]) oval(x,21,5,4,"#623e38");
    c.restore();
    for(let i=0;i<path.length-1;i++) {
      const a=path[i], b=path[i+1];
      const dx=b.x-a.x,dy=b.y-a.y;
      const count=Math.ceil(Math.hypot(dx,dy)/45);
      for(let j=0;j<count;j++) {
        const f=j/count;
        c.globalAlpha=i+f<s.index+s.progress ? .18 : .86;
        const point=position(i,f);
        paw(point.x,point.y+(j%2?7:-7),Math.atan2(dy,dx));
      }
    }
    c.globalAlpha=1;
    for(const i of [1,4]) {
      const a=path[i], b=path[i+1];
      const shake=i===s.index && s.alarm>.4?Math.sin(time*24)*8:0;
      const ball=a.name==="Yarn";
      sprite(ball?8:9,b.x-54+shake,i===1?689:590,ball?125:155);
    }
    const p=s.progress;
    const jump=s.index===6 && p>0;
    const {x,y:floor}=position(s.index,p);
    const phase=s.steps/86;
    const lift=jump ? 4*p*(1-p) : 0;
    const y=floor-(jump ? lift*72 : 3*Math.sin(phase*2*Math.PI)**2);
    const frame=s.result || awake?7:jump?6:[3,4,5,4][Math.floor(phase*4)%4];
    oval(x,floor-3,106-30*lift,14-5*lift,"#52253b52");
    c.save();
    c.translate(x,y);
    if(jump) c.rotate(-.30+.48*p);
    else if(frame!==7) c.rotate(.016*Math.sin(phase*4*Math.PI));
    // Register the three poses at the eye and the floor using one pixel scale.
    if(frame===7 || frame===6) sprite(frame,0,0,frame===7?176:266);
    else {
      const [sx,sy,w,h]=frames[frame];
      const eye=[322,737,1163][frame-3], ground=[746,742,742][frame-3];
      c.drawImage(cats,sx,sy,w,h,70+(sx-eye)*.65,(sy-ground)*.65,w*.65,h*.65);
    }
    c.restore();
    if(s.result) {
      c.fillStyle="#2d1526ba";
      c.beginPath();
      c.roundRect(426,413,820,113,56);
      c.fill();
      c.font="bold 61px Georgia";
      c.fillStyle="#fff0cb";
      c.fillText(t(s.result),836,488);
    }
  };
}
