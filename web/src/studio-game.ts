import { Mic } from "./mic";
import { route, sneak, softVolume, softThreshold } from "./sneak";
import { loadRoom, roomView } from "./room";

const byId=(id:string)=>document.getElementById("sneak-"+id)!;
const stage=byId("stage"), intro=byId("intro"), status=byId("status");
const pause=byId("pause") as HTMLButtonElement, stop=byId("stop"), again=byId("again");
const canvas=document.querySelector<HTMLCanvasElement>("#room")!;
const zone=document.querySelector<HTMLElement>("#sound-track i")!;
const dot=document.querySelector<HTMLElement>("#sound-track b")!;
const sounds=import.meta.glob("./effects/*.m4a",{eager:true,query:"?url",import:"default"}) as Record<string,string>;
let cleanup: (()=>void)|undefined;

async function start() {
  cleanup?.();
  const ctx=new AudioContext();
  const bus=ctx.createGain();
  bus.connect(ctx.destination);
  let frame=0, paused=false, finished=false, previous=0;
  let last=-1, level=0, reference=0, volume=0;
  const samples:number[]=[];
  const path=route(), advance=sneak(path), draw=roomView(canvas,path);
  const mic=new Mic(ctx,bus,p=>{
    if(paused) return;
    if(p.midi===null) {
      if(!reference && p.time-last>.08) samples.length=0;
      return;
    }
    last=p.time;
    level=p.level;
    if(!reference) {
      samples.push(level);
      if(samples.length===15) reference=samples.sort((a,b)=>a-b)[7];
    }
  },()=>closeGame("Microphone disconnected."),softThreshold);
  function release() {
    cancelAnimationFrame(frame);
    mic.stop();
    void ctx.close();
  }
  cleanup=release;
  function closeGame(message="") {
    if(cleanup!==release) return;
    release();
    cleanup=undefined;
    intro.hidden=false;
    stage.hidden=stop.hidden=again.hidden=true;
    status.textContent=message;
  }
  intro.hidden=again.hidden=pause.hidden=true;
  stage.hidden=stop.hidden=false;
  stop.textContent="Stop";
  stop.onclick=()=>closeGame();
  pause.textContent="Ⅱ";
  pause.setAttribute("aria-label","Pause");
  status.textContent="Waiting for microphone…";
  const clips=new Map<string,AudioBuffer>();
  function play(name:string) {
    const buffer=clips.get(name);
    if(!buffer) return;
    const source=ctx.createBufferSource(), gain=ctx.createGain();
    source.buffer=buffer;
    source.loop=name==="purr";
    gain.gain.value=source.loop ? .055 : .24;
    source.connect(gain).connect(bus);
    source.start();
  }
  async function loadEffects() {
    await Promise.all(Object.entries(sounds).map(async ([file,url])=>{
      try {
        const response=await fetch(url);
        const clip=await ctx.decodeAudioData(await response.arrayBuffer());
        const channel=clip.getChannelData(0);
        const peak=channel.reduce((n,x)=>Math.max(n,Math.abs(x)),.001);
        for(let i=0;i<channel.length;i++) channel[i]/=peak;
        clips.set(file.split("/").pop()!.split(".")[0],clip);
      } catch {
        if(cleanup===release) console.warn("Sound unavailable",file);
      }
    }));
  }
  try {
    await Promise.all([ctx.resume(),loadRoom()]);
    if(cleanup!==release) return;
    draw(advance(0,0),0);
    const [ready]=await Promise.all([mic.start(),loadEffects()]);
    if(!ready || cleanup!==release) return;
  } catch(error) {
    closeGame((error as Error).message);
    return;
  }
  play("purr");
  previous=ctx.currentTime;
  pause.hidden=false;
  pause.onclick=async()=>{
    if(finished) return;
    paused=!paused;
    pause.disabled=true;
    try {
      if(paused) {
        cancelAnimationFrame(frame);
        mic.stop();
        await ctx.suspend();
        status.textContent="Paused";
      } else {
        await ctx.resume();
        if(cleanup!==release || !await mic.start()) return;
        last=-1;
        volume=0;
        previous=ctx.currentTime;
        tick();
      }
      pause.textContent=paused?"▶":"Ⅱ";
      pause.setAttribute("aria-label",paused?"Resume":"Pause");
    } catch(error) {
      closeGame((error as Error).message);
    } finally { pause.disabled=false; }
  };
  function tick() {
    if(cleanup!==release || paused || finished) return;
    const now=ctx.currentTime, dt=now-previous;
    previous=now;
    // Calibrate against the first comfortable hum. Pitch never affects movement.
    const live=reference>0 && now-last<.11;
    const target=live ? softVolume(level,reference) : 0;
    volume=live ? volume+(target-volume)*(1-Math.exp(-13*dt)) : 0;
    const s=advance(dt,volume);
    draw(s,now);
    if(s.event) play(s.event);
    byId("hearts").textContent="♥".repeat(s.hearts)+"♡".repeat(3-s.hearts);
    const left=Math.ceil(s.remaining);
    byId("time").textContent=left===60?"01:00":"00:"+String(left).padStart(2,"0");
    zone.style.left=s.low*100+"%";
    zone.style.width=(s.high-s.low)*100+"%";
    dot.style.left=volume*100+"%";
    const hint=s.started && !s.result ? path[s.index].name+" · "+s.hint : s.hint;
    if(status.textContent!==hint) status.textContent=hint;
    if(s.result) {
      finished=true;
      mic.stop();
      pause.hidden=true;
      again.hidden=false;
      stop.textContent="Back";
      bus.gain.setTargetAtTime(0,now+1.6,.1);
      return;
    }
    frame=requestAnimationFrame(tick);
  }
  tick();
}
byId("play").onclick=again.onclick=start;
function exit() { if(cleanup) stop.click(); }
addEventListener("hashchange",exit);
addEventListener("pagehide",exit);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden && cleanup) exit();
});
