import { say, t as translate, type Key, type Words } from "./i18n";
import { Mic } from "./mic";
import { Hunt } from "./hunt";
import catUrl from "./art/laser.webp";

const el=(key:string)=>document.getElementById("laser-"+key)!;
const stage=el("stage"), intro=el("intro"), start=el("start"), hint=el("hint");
const modes=[...el("modes").querySelectorAll("button")];
const canvas=stage.querySelector("canvas")!, c=canvas.getContext("2d")!;
const cat=new Image();
const tasks:Key[]=[
  "Change pitch at a steady volume. Hold the dot inside the ring.",
  "Stay on one note. Change your volume to reach the ring.",
  "Sing higher and softer, then lower and louder. Catch each ring in turn.",
  "Sing any sound and watch the cat follow the dot."
];
let mode=0, stop=()=>{};
let dir=1;
let trail:{x:number,y:number,t:number}[]=[];
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
function ring(x:number,y:number,r:number,color:string,w:number,fraction=1){
  c.beginPath();
  c.arc(x,y,r,-Math.PI/2,Math.PI*(2*fraction-.5));
  c.strokeStyle=color; c.lineWidth=w; c.stroke();
}
function draw(s:Hunt,t:number){
  c.clearRect(0,0,1200,675);
  const target=s.target;
  // Keep the cat on one side while the dot wobbles around the middle.
  if(s.x<460) dir=-1;
  if(s.x>740) dir=1;
  const jumping=s.jump>0 && !reduced.matches;
  const arc=jumping?4*(s.jump/.72)*(1-s.jump/.72):0;
  const crouch=s.ready && s.voiced && (s.mode===3 || s.distance<130);
  const [left,width,size]=jumping?[1340,827,455]:crouch?[546,790,420]:[0,546,278];
  const base=Math.min(970,Math.max(230,s.x-dir*245));
  c.save();
  c.fillStyle="#240e2977";
  c.beginPath(); c.ellipse(base,627,138,17,0,0,Math.PI*2); c.fill();
  // Pivot around the paws so a low catch stays close to the floor.
  const angle=Math.max(0,(s.y-280)/420);
  const reach=200*Math.cos(angle)+350*Math.sin(angle);
  const rise=350*Math.cos(angle)-200*Math.sin(angle);
  c.translate(base+(s.x-dir*reach-base)*arc,640+(s.y+rise-640)*arc);
  c.scale(dir,1);
  if(jumping) {
    c.rotate(angle);
    // Broaden the torso perpendicular to the leap, keeping paw reach fixed.
    const axis=Math.atan2(-350,200);
    c.rotate(axis);
    c.scale(1,1.09);
    c.rotate(-axis);
  }
  const h=size*726/width;
  if(cat.naturalWidth) c.drawImage(cat,left,0,width,726,-size/2,-h,size,h);
  c.restore();
  c.save();
  c.font="bold 34px system-ui"; c.textAlign="center"; c.fillStyle="#fff6de";
  c.shadowColor="#321c38"; c.shadowBlur=8;
  c.fillText(translate("← softer"),133,293); c.fillText(translate("louder →"),1066,293);
  c.fillText(translate("↑ higher"),600,48); c.fillText(translate("↓ lower"),600,553);
  if(s.mode!==3)c.fillText(s.count+" / 6",1090,52);
  c.restore();
  if(s.done)return;
  if(target && !s.jump){
    c.setLineDash([6,11]);
    c.strokeStyle="#fff4cd80"; c.lineWidth=3;
    c.beginPath(); c.moveTo(600,280); c.lineTo(target.x,target.y); c.stroke();
    ring(target.x,target.y,65,"#fff5dc",6);
    c.setLineDash([]);
  }
  if(s.hold)ring(target?.x??600,target?.y??280,65,"#ffcc58",10,s.hold);
  trail=trail.filter(p=>t-p.t<.95);
  if(s.voiced && !s.jump && !reduced.matches)trail.push({x:s.x,y:s.y,t});
  c.save();
  for(const p of trail){
    c.globalAlpha=.5*(1-(t-p.t)/.95);
    ring(p.x,p.y,4,"#ff736a",8);
  }
  c.globalAlpha=s.voiced?1:.52;
  c.shadowBlur=28; c.shadowColor="#ff1818";
  ring(s.x,s.y,11,"#ff1935",21); ring(s.x,s.y,5,"#fff5dc",9);
  c.restore();
}
let scene=new Hunt(0);
addEventListener("language",()=>{if(!stage.hidden)draw(scene,performance.now()/1000)});
function select(i:number){
  stop(); dir=1; mode=i; trail=[];
  modes.forEach((b,j)=>{b.className="quiet"; b.setAttribute("aria-pressed",String(i===j))});
  say(el("task"),()=>translate(tasks[i]));
  say(hint,()=>translate("First, let’s tune the dot to your voice."));
  say(start,()=>translate("Start"));
  scene=new Hunt(i);
  draw(scene,0);
}
function cue(s:Hunt){
  if(s.jump)return translate("Got it!");
  if(!s.ready)return translate("Sing “ah” for one second at a comfortable pitch and volume.");
  if(!s.voiced)return translate("Take a breath and continue when you’re ready.");
  const target=s.target;
  if(!target)return translate("Pitch moves the dot up and down. Volume moves it left and right.");
  if(s.hold)return translate("Hold it there!");
  const dx=target.x-s.x,dy=target.y-s.y;
  return Math.abs(dx)>Math.abs(dy)?dx>0?translate("A little louder"):translate("A little softer"):dy>0?translate("A little lower"):translate("A little higher");
}
async function play(){
  stop(); trail=[];
  const s=scene=new Hunt(mode);
  const ctx=new AudioContext();
  let frame=0,closed=false,prev=performance.now()/1000;
  const mic=new Mic(ctx,ctx.createGain(),p=>s.hear(p),()=>finish(()=>translate("Microphone disconnected.")));
  mic.setCancel(false);
  function finish(msg:Words){
    if(closed)return;
    closed=true; cancelAnimationFrame(frame); mic.stop(); void ctx.close();
    say(hint,msg); say(start,()=>translate("Play again"));
  }
  stop=()=>finish("");
  say(start,()=>translate("Restart"));
  say(hint,()=>translate("Connecting to your microphone…"));
  function tick(){
    const now=performance.now()/1000;
    s.jump=Math.max(0,s.jump-(now-prev)); prev=now;
    draw(s,now);
    if(s.done)return finish(()=>translate("You caught all six dots!"));
    say(hint,()=>cue(s));
    frame=requestAnimationFrame(tick);
  }
  try{
    if(await mic.start() && !closed)tick();
  }catch{finish(()=>translate("Check your microphone permissions and try again."))}
}
function exit(){stop(); stage.hidden=true; intro.hidden=false}
el("play").onclick=()=>{
  intro.hidden=true; stage.hidden=false;
  cat.onload=()=>{if(!stage.hidden)draw(scene,performance.now()/1000)};
  cat.src=catUrl;
  select(mode);
  stage.scrollIntoView({block:"nearest"});
};
modes.forEach((b,i)=>b.onclick=()=>select(i));
start.onclick=play;
el("stop").onclick=exit;
addEventListener("hashchange",exit);
addEventListener("pagehide",exit);
document.addEventListener("visibilitychange",()=>{if(document.hidden)exit()});
