import { Breath, hiss, targets } from "./breath";
import { say, t as translate, type Key, type Words } from "./i18n";
import { renderBubble } from "./bubble-view";
import bathUrl from "./art/bubble-bath.webp";
import bell from "./effects/bell.m4a";
import creak from "./effects/creak.m4a";

const el=(name:string)=>document.getElementById("bubble-"+name)!;
const stage=el("stage"), status=el("status"), stop=el("stop"), again=el("again");
const canvas=stage.querySelector("canvas")!;
const timer=stage.querySelector("time")!;
const c=canvas.getContext("2d")!;
let exit:(message?:Words)=>void=()=>{};

async function play(){
  exit();
  const s=new Breath(), bath=new Image();
  bath.src=bathUrl;
  const ctx=new AudioContext();
  let stream:MediaStream|undefined, frame=0, closed=false;
  const effects=[new Audio(bell),new Audio(creak)];
  function release(){
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach(track=>track.stop());
    if(ctx.state!=="closed") void ctx.close();
    effects.forEach(a=>a.pause());
  }
  exit=(message="")=>{
    closed=true;
    release();
    stage.hidden=stop.hidden=again.hidden=true;
    el("intro").hidden=false;
    say(status,message);
  };
  stop.onclick=()=>exit();
  say(stop,()=>translate("Stop"));
  el("intro").hidden=again.hidden=true;
  stage.hidden=stop.hidden=false;
  el("hearts").textContent="♥♥♥";
  el("count").textContent="1 / 12";
  say(timer,()=>translate("{time} / {target} s",{time:"0.0",target:targets[0]}));
  say(el("cue"),"");
  say(status,()=>translate("Waiting for microphone…"));
  try {
    await Promise.all([ctx.resume(),bath.decode()]);
    if(closed)return;
    renderBubble(c,bath,s,1);
    stage.scrollIntoView({block:"nearest"});
    stream=await navigator.mediaDevices.getUserMedia({audio:{
      noiseSuppression:false, autoGainControl:false, echoCancellation:false
    }});
    if(closed){release();return}
    stream.getAudioTracks()[0].onended=()=>exit(()=>translate("Microphone disconnected."));
  } catch {
    if(!closed)exit(()=>translate("Couldn’t start. Allow microphone access and try again."));
    return;
  }
  const analyser=ctx.createAnalyser();
  analyser.fftSize=2048;
  analyser.smoothingTimeConstant=.24;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const bins=new Float32Array(analyser.frequencyBinCount);
  let last=ctx.currentTime, floor=.0004;
  const start=last;
  const samples:number[]=[];
  say(status,()=>translate("Listening to the room… Stay quiet for a moment."));
  function tick(){
    const t=ctx.currentTime, dt=Math.min(.1,t-last);
    last=t;
    analyser.getFloatFrequencyData(bins);
    const level=hiss(bins,ctx.sampleRate/analyser.fftSize);
    if(t-start<.85) samples.push(level);
    else {
      if(samples.length){
        floor=Math.max(floor,samples.sort((a,b)=>a-b)[Math.floor(samples.length*.55)]*2.7);
        samples.length=0;
      }
      const prev=s.phase;
      s.step(dt,level>floor*(prev==="blow"?.72:1)?level:0);
      if(prev==="blow" && prev!==s.phase){
        const fx=effects[s.phase==="float"?0:1];
        fx.volume=.24;
        fx.currentTime=0;
        void fx.play().catch(()=>{});
      }
      const cue:Key|""=s.phase!=="blow"?"":s.release?"Release!":s.pressure>.12?"Softer…":"";
      say(el("cue"),cue && (()=>translate(cue)));
      el("hearts").textContent="♥".repeat(s.hearts)+"♡".repeat(3-s.hearts);
      el("count").textContent=(s.round+1)+" / "+targets.length;
      const time=s.phase==="ready"?"0.0":(Math.floor(s.elapsed*10)/10).toFixed(1), {target,round}=s;
      say(timer,()=>translate("{time} / {target} s",{time,target}));
      const message:Key|""=s.phase==="ready"?"Start a steady “sss” when ready.":s.phase==="blow"?cue||"Keep it steady…":
        s.phase==="won"?"All 12 bubbles released!":s.phase==="lost"?"Out of hearts. {n} of 12 bubbles released.":s.hint;
      say(status,message && (()=>translate(message,{n:round})));
    }
    renderBubble(c,bath,s,t);
    if(s.done){
      release();
      again.hidden=false;
      say(stop,()=>translate("Back"));
    } else frame=requestAnimationFrame(tick);
  }
  tick();
}
el("play").onclick=again.onclick=play;
addEventListener("hashchange",()=>exit());
addEventListener("pagehide",()=>exit());
document.addEventListener("visibilitychange",()=>{if(document.hidden)exit()});
