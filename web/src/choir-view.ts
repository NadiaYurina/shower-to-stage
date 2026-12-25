import type { Choir } from "./choir";
import nightUrl from "./art/choir-night.webp";
import litUrl from "./art/choir-night-lit.webp";
import catUrl from "./art/choir-cat.webp";

export const WIDTH = 1672, HEIGHT = 941;
const night=new Image(), lit=new Image(), cat=new Image();
export function loadChoir() {
  night.src=nightUrl;
  lit.src=litUrl;
  cat.src=catUrl;
  return Promise.all([night.decode(),lit.decode(),cat.decode()]);
}

// The town lights up in vertical strips, one per phrase; each strip holds a few windows of the background.
const EDGES=[590,800,905,995,1100,1200,1290,1380,1460,1560,WIDTH];
// Lanterns: the phrase is spread between these x, the player's note sits at BASE, a semitone is STEP higher.
const FIRST=720, LAST=1540, BASE=520, STEP=50;
// The pose sheet is 2 × 2 cells of CELL px: listening, singing, happy, puzzled.
// The paws sit 7.5% of a cell above its bottom, and the roof ridge is at y 722.
const CELL=640, CAT=460, CAT_X=340, CAT_FEET=722+.075*CAT;

const amber="#ffd27a", lavender="#d6bbff", dim="#8c74b4";

export function choirView(canvas:HTMLCanvasElement) {
  const c=canvas.getContext("2d")!;
  const trail:{x:number,y:number,on:boolean}[]=[];
  let cleared=0, litAt=0;
  function glow(x:number,y:number,r:number,color:string,alpha:number) {
    const g=c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);
    g.addColorStop(1,color+"00");
    c.globalAlpha=alpha;
    c.fillStyle=g;
    c.fillRect(x-r,y-r,2*r,2*r);
    c.globalAlpha=1;
  }
  function lantern(x:number,y:number,state:"off"|"cat"|"target"|"done",time:number) {
    c.strokeStyle="#f3e2c099";
    c.lineWidth=2;
    c.beginPath();
    c.moveTo(x,0);
    c.lineTo(x,y-46);
    c.stroke();
    const color=state==="done"?amber:state==="cat"?lavender:dim;
    if(state!=="off") glow(x,y,state==="target"?90:130,state==="target"?lavender:color,state==="target"?.35+.2*Math.sin(time*5):.85);
    c.fillStyle="#3a2232";
    c.fillRect(x-18,y-48,36,12);
    c.beginPath();
    c.ellipse(x,y,32,40,0,0,2*Math.PI);
    c.fillStyle=state==="off"?"#6c5594":color;
    c.fill();
    c.lineWidth=state==="target"?5:3;
    c.strokeStyle=state==="target"?"#fff3d4":state==="off"?"#f3e2c0b0":"#2a1626";
    c.stroke();
    c.fillStyle="#3a2232";
    c.fillRect(x-13,y+37,26,10);
  }
  return (s:Choir,time:number)=>{
    c.drawImage(night,0,0,WIDTH,HEIGHT);
    // Strips cleared earlier stay lit; the newest fades in.
    if(s.round!==cleared) {
      litAt=time;
      cleared=s.round;
    }
    for(let i=0;i<cleared;i++) {
      c.globalAlpha=i===cleared-1 ? Math.min(1,(time-litAt)/1.2) : 1;
      const x=EDGES[i], w=EDGES[i+1]-x;
      c.drawImage(lit,x,0,w,HEIGHT,x,0,w,HEIGHT);
    }
    c.globalAlpha=1;
    const phrase=s.done ? [] : s.phrase;
    const xs=phrase.map((_,i)=>phrase.length===1 ? (FIRST+LAST)/2 : FIRST+i*(LAST-FIRST)/(phrase.length-1));
    const top=Math.max(0,...phrase);
    const lift=top>5 ? 0 : 60;
    const y=(note:number)=>BASE+lift-note*STEP;
    const singing=s.phase==="sing";
    phrase.forEach((note,i)=>{
      const done=i<s.matched || s.phase==="cheer";
      const state=done?"done":s.playing===i?"cat":singing&&i===s.matched?"target":"off";
      lantern(xs[i],y(note),state,time);
    });
    // The player's voice: a short trail that rises towards the target lantern.
    if(singing && s.off!==null) {
      const note=phrase[s.matched]+Math.max(-4,Math.min(4,s.off));
      trail.push({x:xs[s.matched]-70,y:y(note),on:Math.abs(s.off)<=.5});
    } else trail.push({x:0,y:0,on:false});
    if(trail.length>24) trail.shift();
    trail.forEach((p,i)=>{
      if(!p.x) return;
      const age=(trail.length-i)/trail.length;
      c.globalAlpha=1-age*.85;
      c.fillStyle=p.on?amber:"#fff3d4";
      c.beginPath();
      c.arc(p.x-age*90,p.y,5+9*(1-age),0,2*Math.PI);
      c.fill();
    });
    c.globalAlpha=1;
    const pose=s.phase==="cheer"||s.phase==="won" ? 2 : s.phase==="oops"||s.phase==="lost" ? 3 :
      s.playing>=0 ? 1 : 0;
    const bob=pose===1 ? Math.sin(time*9)*3 : 0;
    c.drawImage(cat,(pose%2)*CELL,Math.floor(pose/2)*CELL,CELL,CELL,CAT_X-CAT/2,CAT_FEET-CAT+bob,CAT,CAT);
  };
}
