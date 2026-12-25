import { say, t, trouble, type Key, type Words } from "./i18n";
import { Mic } from "./mic";
import { Choir, NOTE, GAP, phrases } from "./choir";
import { choirView, loadChoir } from "./choir-view";
import bellUrl from "./effects/bell.m4a";
import winUrl from "./effects/win.m4a";

const el=(name:string)=>document.getElementById("choir-"+name)!;
const stage=el("stage"), intro=el("intro"), status=el("status"), stop=el("stop"), again=el("again"), cue=el("cue");
const canvas=stage.querySelector("canvas")!;
let cleanup:(()=>void)|undefined;

async function play() {
  cleanup?.();
  const ctx=new AudioContext();
  const bus=ctx.createGain();
  bus.connect(ctx.destination);
  const game=new Choir(), draw=choirView(canvas);
  let frame=0, previous=0, midi:number|null=null, heard=-1, turn=0, phase="";
  // The cat's notes go through bus, so the microphone subtracts them from the voice.
  // p.time is when the sound was captured, on the clock of ctx.
  const mic=new Mic(ctx,bus,p=>{ midi=p.midi; heard=p.time; },()=>close(()=>t("Microphone disconnected.")));
  const voice=ctx.createPeriodicWave(new Float32Array(7),new Float32Array([0,1,.48,.21,.08,.04,.02]));
  const clips=new Map<string,AudioBuffer>();
  function release() {
    cancelAnimationFrame(frame);
    mic.stop();
    void ctx.close();
  }
  cleanup=release;
  function close(message:Words="") {
    if(cleanup!==release) return;
    release();
    cleanup=undefined;
    intro.hidden=false;
    stage.hidden=stop.hidden=again.hidden=true;
    say(status,message);
  }
  function effect(name:string) {
    const buffer=clips.get(name);
    if(!buffer) return;
    const source=ctx.createBufferSource(), gain=ctx.createGain();
    source.buffer=buffer;
    gain.gain.value=.22;
    source.connect(gain).connect(bus);
    source.start();
  }
  function sing(notes:readonly number[], root:number) {
    const start=ctx.currentTime+.03;
    notes.forEach((note,i)=>{
      const at=start+i*(NOTE+GAP), osc=ctx.createOscillator(), gain=ctx.createGain();
      const vibrato=ctx.createOscillator(), depth=ctx.createGain();
      osc.setPeriodicWave(voice);
      osc.frequency.value=440*2**((root+note-69)/12);
      // A gentle vibrato that starts after the attack, like a held sung note.
      vibrato.frequency.value=5.4;
      depth.gain.setValueAtTime(0,at);
      depth.gain.linearRampToValueAtTime(osc.frequency.value*.009,at+.3);
      vibrato.connect(depth).connect(osc.frequency);
      gain.gain.setValueAtTime(0,at);
      gain.gain.linearRampToValueAtTime(.16,at+.04);
      gain.gain.exponentialRampToValueAtTime(.08,at+NOTE*.7);
      gain.gain.linearRampToValueAtTime(0,at+NOTE);
      osc.connect(gain).connect(bus);
      for(const o of [osc,vibrato]) { o.start(at); o.stop(at+NOTE); }
    });
  }
  intro.hidden=again.hidden=true;
  stage.hidden=stop.hidden=false;
  say(stop,()=>t("Stop"));
  stop.onclick=()=>close();
  say(cue,"");
  el("hearts").textContent="♥♥♥";
  el("count").textContent="0 / "+phrases.length;
  say(status,()=>t("Waiting for microphone…"));
  try {
    await Promise.all([ctx.resume(),loadChoir()]);
    if(cleanup!==release) return;
    draw(game,0);
    stage.scrollIntoView({block:"nearest"});
    const loaded=Promise.all([["bell",bellUrl],["win",winUrl]].map(async ([name,url])=>{
      try { clips.set(name,await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer())); } catch { /* the game works without effects */ }
    }));
    const [ready]=await Promise.all([mic.start(),loaded]);
    if(!ready || cleanup!==release) return;
  } catch(error) {
    close(trouble(error));
    return;
  }
  previous=ctx.currentTime;
  function tick() {
    if(cleanup!==release) return;
    const now=ctx.currentTime, dt=Math.min(.1,now-previous);
    previous=now;
    if(game.phase!==phase) {
      phase=game.phase;
      turn=now;
    }
    // During the player's turn only sound captured after it began counts: late echo of the cat is not the player.
    const fresh=now-heard<.2 && (game.phase!=="sing" || heard>=turn);
    game.step(dt,fresh ? midi : null);
    if(game.event==="phrase") sing(game.phrase,game.root!);
    if(game.event==="clear") effect("bell");
    if(game.event==="won") effect("win");
    draw(game,now);
    el("hearts").textContent="♥".repeat(game.hearts)+"♡".repeat(3-game.hearts);
    el("count").textContent=game.round+" / "+phrases.length;
    const hint:Key|""=game.phase==="sing" && game.off!==null ? (Math.abs(game.off)<=.5?"Hold it":game.off>0?"Lower":"Higher") :
      game.phase==="sing" ? "Your turn" : game.phase==="listen" ? "Listen" : "";
    say(cue,hint && (()=>t(hint)));
    const {round}=game, message:Key=game.phase==="tune" ? "Sing a comfortable “la” and hold it for a second." :
      game.phase==="ready" ? "Got your note. Stop singing so the cat can start." :
      game.phase==="listen" ? "Listen to the cat…" :
      game.phase==="sing" ? "Sing it back on “la”, one note at a time." :
      game.phase==="cheer" ? (game.round===phrases.length ? "The last window is lit!" : "Lovely! More windows light up.") :
      game.phase==="oops" ? "Not quite. Listen again." :
      game.phase==="won" ? "The whole town is lit. Bravo!" : "Out of hearts. {n} of {all} phrases sung.";
    say(status,()=>t(message,{n:round,all:phrases.length}));
    if(game.done) {
      mic.stop();
      again.hidden=false;
      say(stop,()=>t("Back"));
      bus.gain.setTargetAtTime(0,now+2.5,.2);
      return;
    }
    frame=requestAnimationFrame(tick);
  }
  tick();
}
el("play").onclick=again.onclick=play;
function exit() { if(cleanup) stop.click(); }
addEventListener("hashchange",exit);
addEventListener("pagehide",exit);
document.addEventListener("visibilitychange",()=>{ if(document.hidden) exit(); });
