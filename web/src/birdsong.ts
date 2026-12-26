import { say, t, trouble, type Key, type Words } from "./i18n";
import { Mic } from "./mic";
import { landscape, loadFlight } from "./flight";
import { chase, duration, speed } from "./chase";

const get = (id:string) => document.getElementById(id)!;
const canvas = get("flight") as HTMLCanvasElement;
const status = get("bird-status");
const clamp = (v:number) => Math.max(.085,Math.min(.815,v));
let active: AudioContext | undefined;
let mic: Mic | undefined;
let frame = 0;
let finishTimer = 0;
const hud=get("flight-hud");
const lead=get("lead") as HTMLMeterElement;
function stop(message:Words="") {
  hud.hidden=true;
  clearTimeout(finishTimer);
  cancelAnimationFrame(frame);
  mic?.stop();
  mic=undefined;
  void active?.close();
  active=undefined;
  canvas.hidden=get("stop-flight").hidden=true;
  get("bird-intro").hidden=get("hum").hidden=false;
  say(status,message);
}
async function start() {
  const advance=chase();
  get("bird-intro").hidden=get("hum").hidden=true;
  canvas.hidden=get("stop-flight").hidden=false;
  const draw=landscape(canvas);
  say(status,()=>t("Waiting for microphone…"));
  const ctx=active=new AudioContext();
  let pitch:number|null=null, last=-1, root:number|undefined;
  try {
    await ctx.resume();
    if(active!==ctx) return;
    mic=new Mic(ctx,ctx.createGain(),p=>{
      if(p.midi!==null) { pitch=p.midi; last=p.time; }
    },()=>stop(()=>t("Microphone disconnected.")));
    const [ready]=await Promise.all([mic.start(),loadFlight()]);
    if(!ready || active!==ctx) return;
  } catch(e) {
    if(active===ctx) stop(trouble(e));
    return;
  }
  let previous=ctx.currentTime;
  const calibration:number[]=[];
  hud.hidden=false;
  function tick() {
    const now=ctx.currentTime;
    const heard=pitch!==null && now-last<.14;
    if(root===undefined) {
      if(!heard) calibration.length=0;
      else calibration.push(pitch!);
      if(calibration.length>=6) root=calibration.sort((a,b)=>a-b)[3];
    }
    const target=heard && root!==undefined ? clamp(.45-(pitch!-root)*.062) : null;
    const scale=Math.min(canvas.clientWidth/570,canvas.clientHeight/330,1.3);
    const radius=20*scale/canvas.clientHeight;
    const reach=(Math.min(25,canvas.clientWidth*.036)+16*scale)/(canvas.clientWidth*speed);
    const state=advance(Math.min(.1,now-previous),target,radius,reach);
    previous=now;
    draw(state);
    const seconds=Math.min(duration,Math.floor(state.distance));
    get("hearts").textContent="♥".repeat(state.lives)+"♡".repeat(3-state.lives);
    lead.value=state.lead;
    say(get("elapsed"),()=>t("{time} / {target} s",{time:seconds,target:duration}));
    const {result}=state;
    if(result) {
      mic?.stop();
      mic=undefined;
      const message=()=>t(result)+" · "+t("{n}s",{n:seconds});
      say(status,message);
      finishTimer=window.setTimeout(()=>stop(message),900);
      return;
    }
    const hint:Key=!state.started ? "Hold “ah” to take off" :
      !state.live ? "Hum to fly" :
      state.hit ? "Ouch! One heart lost" : state.direction || "Keep humming";
    say(status,()=>t(hint));
    frame=requestAnimationFrame(tick);
  }
  tick();
}
get("hum").onclick=start;
get("stop-flight").onclick=()=>stop();
addEventListener("hashchange",()=>stop());
addEventListener("pagehide",()=>stop());
document.addEventListener("visibilitychange",()=>{
  if(document.hidden && active) stop(()=>t("Flight stopped."));
});
