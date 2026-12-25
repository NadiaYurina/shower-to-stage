import { t } from "./i18n";
import type { Route, SneakState } from "./sneak";
import roomUrl from "./art/studio-night.webp";
import catsUrl from "./art/studio-cats.webp";

const room=new Image(), cats=new Image();
export function loadRoom() {
  room.src=roomUrl;
  cats.src=catsUrl;
  return Promise.all([room.decode(),cats.decode()]);
}

// Source rectangles for the three alert states, gait, leap, sit and toys.
const frames=[
  [1,80,415,269],[419,80,411,273],[838,72,416,285],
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
    c.drawImage(cats,sx,sy,w,h,x-width/2,y-width*h/w,width,width*h/w);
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
  return (s:SneakState,time:number)=>{
    c.drawImage(room,0,0);
    const awake=s.freeze>0 || s.hearts===0;
    const alert=awake?2:s.alarm>.4?1:0;
    oval(802,363,248,23,"#32152c70");
    sprite(alert,800,374,480);
    c.fillStyle=alert?"#fff1c8":"#fff0cb";
    c.textAlign="center";
    c.font="bold 54px Georgia";
    c.shadowColor="#45213c";
    c.shadowBlur=9;
    if(alert) c.fillText(awake?"!":"?",1040,106);
    else for(let j=0;j<3;j++) {
      c.font="italic bold "+(48-j*8)+"px Georgia";
      c.fillText("Z",942+38*j,145-24*j+6*Math.sin(time*2-j));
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
        paw(a.x+dx*f,a.y+dy*f+(j%2?7:-7),Math.atan2(dy,dx));
      }
    }
    c.globalAlpha=1;
    for(const i of [1,4]) {
      const a=path[i], b=path[i+1];
      const shake=i===s.index && s.alarm>.4?Math.sin(time*24)*8:0;
      const ball=a.name==="Yarn";
      sprite(ball?8:9,b.x-54+shake,i===1?689:590,ball?125:155);
    }
    const a=path[s.index], b=path[s.index+1]??a;
    const p=s.progress;
    const jump=s.index===6 || s.index===7;
    const moving=s.volume>0 && !awake && !s.result && (!jump || s.index===7 || s.volume>=a.low);
    const x=a.x+(b.x-a.x)*p;
    const floor=a.y+(b.y-a.y)*p;
    const y=floor-(jump?4*p*(1-p)*96:0);
    const frame=s.result || awake?7:jump && p>0?6:moving?[3,4,5,4][Math.floor(s.steps*5)%4]:3;
    oval(x,floor-3,106,14,"#52253b52");
    sprite(frame,x,y,frame===7?176:frame===6?266:250);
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
