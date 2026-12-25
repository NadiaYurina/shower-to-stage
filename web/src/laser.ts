import { Mic } from "./mic";
import { Hunt } from "./hunt";
import catUrl from "./art/laser.webp";

const el=(key:string)=>document.getElementById("laser-"+key)!;
const stage=el("stage"), intro=el("intro"), start=el("start"), hint=el("hint");
const modes=[...el("modes").querySelectorAll("button")];
const canvas=stage.querySelector("canvas")!, c=canvas.getContext("2d")!;
const russian=document.documentElement.lang.split("-")[0]==="ru";
const text=(en:string,ru:string)=>russian?ru:en;
if(russian){
  for(const node of document.querySelectorAll<HTMLElement>("#laser [data-ru]")){
    node.textContent=node.dataset.ru!;
  }
  canvas.setAttribute("aria-label",canvas.dataset.ruLabel!);
}
const cat=new Image();
const tasks=[
  text("Change pitch at a steady volume. Hold the dot inside the ring.", "Меняй высоту, сохраняя громкость. Задержи огонёк в кольце."),
  text("Stay on one note. Change your volume to reach the ring.", "Пой на одной ноте. Меняй громкость, чтобы попасть в кольцо."),
  text("Sing higher and softer, then lower and louder. Catch each ring in turn.", "Пой выше и тише, затем ниже и громче. Лови кольца по очереди."),
  text("Sing any sound and watch the cat follow the dot.", "Спой любой звук и посмотри, как кот следит за огоньком. Здесь нет заданий.")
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
  c.fillText(text("← softer", "← тише"),133,293); c.fillText(text("louder →", "громче →"),1066,293);
  c.fillText(text("↑ higher", "↑ выше"),600,48); c.fillText(text("↓ lower", "↓ ниже"),600,553);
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
function select(i:number){
  stop(); dir=1; mode=i; trail=[];
  modes.forEach((b,j)=>{b.className="quiet"; b.setAttribute("aria-pressed",String(i===j))});
  el("task").textContent=tasks[i];
  hint.textContent=text("First, let’s tune the dot to your voice.", "Сначала настрой огонёк по своему голосу.");
  start.textContent=text("Start", "Начать");
  draw(new Hunt(i),0);
}
function cue(s:Hunt){
  if(s.jump)return text("Got it!", "Хвать!");
  if(!s.ready)return text("Sing “ah” for one second at a comfortable pitch and volume.", "Тяни «а-а-а» одну секунду на удобной высоте и громкости.");
  if(!s.voiced)return text("Take a breath and continue when you’re ready.", "Сделай вдох и продолжай, когда удобно.");
  const target=s.target;
  if(!target)return text("Pitch moves the dot up and down. Volume moves it left and right.", "Вверх и вниз — высота, влево и вправо — громкость.");
  if(s.hold)return text("Hold it there!", "Так держать!");
  const dx=target.x-s.x,dy=target.y-s.y;
  return Math.abs(dx)>Math.abs(dy)?dx>0?text("A little louder", "Чуть громче"):text("A little softer", "Чуть тише"):dy>0?text("A little lower", "Чуть ниже"):text("A little higher", "Чуть выше");
}
async function play(){
  stop(); trail=[];
  const s=new Hunt(mode);
  const ctx=new AudioContext();
  let frame=0,closed=false,prev=performance.now()/1000;
  const mic=new Mic(ctx,ctx.createGain(),p=>s.hear(p),()=>finish(text("Microphone disconnected.", "Микрофон отключён.")));
  mic.setCancel(false);
  function finish(msg:string){
    if(closed)return;
    closed=true; cancelAnimationFrame(frame); mic.stop(); void ctx.close();
    hint.textContent=msg; start.textContent=text("Play again", "Ещё раз");
  }
  stop=()=>finish("");
  start.textContent=text("Restart", "Заново");
  hint.textContent=text("Connecting to your microphone…", "Подключаем микрофон…");
  function tick(){
    const now=performance.now()/1000;
    s.jump=Math.max(0,s.jump-(now-prev)); prev=now;
    draw(s,now);
    if(s.done)return finish(text("You caught all six dots!", "Все шесть огоньков пойманы!"));
    const msg=cue(s);
    if(hint.textContent!==msg)hint.textContent=msg;
    frame=requestAnimationFrame(tick);
  }
  try{
    if(await mic.start() && !closed)tick();
  }catch{finish(text("Check your microphone permissions and try again.", "Проверь доступ к микрофону и попробуй снова."))}
}
function exit(){stop(); stage.hidden=true; intro.hidden=false}
el("play").onclick=()=>{
  intro.hidden=true; stage.hidden=false;
  cat.onload=()=>{if(start.textContent===text("Start", "Начать"))draw(new Hunt(mode),0)};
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
