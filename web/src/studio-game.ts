import { say, t, trouble, type Words } from "./i18n";
import { Mic } from "./mic";
import { route, sneak, softInput, softThreshold, softClarity } from "./sneak";
import { loadRoom, roomView } from "./room";

const byId=(id:string)=>document.getElementById("sneak-"+id)!;
const stage=byId("stage"), intro=byId("intro"), status=byId("status");
const pause=byId("pause") as HTMLButtonElement, stop=byId("stop"), again=byId("again");
const canvas=document.querySelector<HTMLCanvasElement>("#room")!;
const zone=document.querySelector<HTMLElement>("#sound-track i")!;
const dot=document.querySelector<HTMLElement>("#sound-track b")!;
const sounds=import.meta.glob("./effects/*.m4a",{eager:true,query:"?url",import:"default"}) as Record<string,string>;
let cleanup: (()=>void)|undefined;
// The result is drawn on the canvas, and after the end nothing else redraws it.
let redraw=()=>{};
addEventListener("language",()=>redraw());

async function start() {
  cleanup?.();
  const ctx=new AudioContext();
  const bus=ctx.createGain();
  bus.connect(ctx.destination);
  let frame=0, paused=false, finished=false, previous=0;
  let input=softInput(), volume=0, listening=false;
  const path=route(), advance=sneak(path), draw=roomView(canvas,path);
  const mic=new Mic(ctx,bus,p=>{
    if(listening && !paused) input.push(p.time,p.level,p.midi!==null);
  },()=>closeGame(()=>t("Microphone disconnected.")),softThreshold,softClarity);
  function release() {
    redraw=()=>{};
    cancelAnimationFrame(frame);
    mic.stop();
    void ctx.close();
  }
  cleanup=release;
  function closeGame(message:Words="") {
    if(cleanup!==release) return;
    release();
    cleanup=undefined;
    intro.hidden=false;
    stage.hidden=stop.hidden=again.hidden=true;
    say(status,message);
  }
  intro.hidden=again.hidden=pause.hidden=true;
  stage.hidden=stop.hidden=false;
  say(stop,()=>t("Stop"));
  stop.onclick=()=>closeGame();
  pause.textContent="Ⅱ";
  say(pause,()=>t("Pause"),"aria-label");
  say(status,()=>t("Waiting for microphone…"));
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
    closeGame(trouble(error));
    return;
  }
  listening=true;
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
        say(status,()=>t("Paused"));
      } else {
        await ctx.resume();
        if(cleanup!==release || !await mic.start()) return;
        input=softInput();
        volume=0;
        previous=ctx.currentTime;
        tick();
      }
      pause.textContent=paused?"▶":"Ⅱ";
      say(pause,()=>t(paused?"Resume":"Pause"),"aria-label");
    } catch(error) {
      closeGame(trouble(error));
    } finally { pause.disabled=false; }
  };
  function tick() {
    if(cleanup!==release || paused || finished) return;
    const now=ctx.currentTime, dt=now-previous;
    previous=now;
    const target=input.read(now);
    volume=target ? volume+(target-volume)*(1-Math.exp(-22*dt)) : 0;
    const s=advance(input.ready?dt:0,volume);
    draw(s,now);
    if(s.event) play(s.event);
    if(s.event==="win") play("purr");
    byId("hearts").textContent="♥".repeat(s.hearts)+"♡".repeat(3-s.hearts);
    const left=Math.ceil(s.remaining);
    byId("time").textContent="00:"+String(left).padStart(2,"0");
    zone.style.left=s.low*100+"%";
    zone.style.width=(s.high-s.low)*100+"%";
    dot.style.left=volume*100+"%";
    say(status,()=>!input.ready ? t("Stay quiet for a moment…") : (s.started && !s.result ? t(path[s.index].name)+" · " : "")+t(s.hint));
    if(s.result) {
      finished=true;
      mic.stop();
      pause.hidden=true;
      again.hidden=false;
      say(stop,()=>t("Back"));
      redraw=()=>draw(s,now);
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
