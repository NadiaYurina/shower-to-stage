import "./warmup.css";
import { english, known, localize, say, t as translate, trouble, type Key } from "./i18n";
import { Mic } from "./mic";
import { noteName } from "./song";

const drills = [
  ["Lip trill", "Relax your lips and buzz a gentle brrr. Switch to humming if it feels difficult.", [0]],
  ["Hum", "Keep your lips together and hum softly on mmm.", [0]],
  ["Siren", "Slide up and back on oo in one smooth breath.", [0, 7, 0]],
  ["Hold a note", "Sustain ah at an even pitch. Take a breath whenever you need one.", [0]],
  ["Match a note", "Listen first, then sing the same note on la.", [0]],
  ["Three steps", "Sing one ma per step, then come back down.", [0,2,4,2,0]],
  ["Five steps", "Sing up and down on la. Keep the top note easy.", [0,2,4,5,7,5,4,2,0]],
  ["Arpeggio", "Skip between chord tones on moo.", [0,4,7,4,0]],
  ["Intervals", "Sing the two pitches on loo without sliding.", [0,7]],
  ["Echo", "Listen first, then sing la along with the same notes.", [0,2,0]],
  ["Legato", "Join the notes on a single ah without breaking the sound.", [0,2,4,2,0]],
  ["Staccato", "Sing a light, short da on each step. Leave space between sounds.", [0,2,4,2,0]],
  ["Vowels", "Keep the pitch steady as you sing ee, eh, ah, oh, oo.", [0,0,0,0,0]],
  ["High & low", "Follow each shift on moo. Stay within easy reach.", [0,2,4,2,0]],
] as const;
const programs = [
  ["Quick start", 3, [1,0,5]],
  ["Before karaoke", 5, [1,0,2,6,12]],
  ["Full warm up", 10, [1,0,2,3,5,6,7,10,11,12]],
] as const;
const root = document.querySelector<HTMLElement>("#warmup")!;
const get = (id:string) => root.querySelector<HTMLElement>("#wu-"+id)!;
let key = 55;
let cleanup = () => {};
function home() {
  cleanup();
  root.innerHTML = `
    <div class="wu-head"><h2>Warm up</h2><span id="wu-history"></span></div>
    <p>Pick a routine and sing along. No microphone or scores.</p>
    <div class="wu-programs">${programs.map(([name,min],i)=>`
      <button data-program="${i}"><strong>${name}</strong><span>${min} <span>min</span>　▶</span></button>`).join("")}</div>
    <h3>Practice</h3><p>Choose one exercise for a minute of focused practice.</p>
    <div class="wu-list">${drills.map(([name,,notes],i)=>`
      <button data-drill="${i}"><svg width="64" height="32" aria-hidden="true">${notes.map((n,j)=>
        `<rect x="${j*64/notes.length}" y="${24-n*3}" width="${60/notes.length-1}" height="5" rx="2"/>`).join("")}</svg>${name}</button>`).join("")}</div>`;
  localize(root);
  // Kept in English, so that it can be shown in either language.
  const last = localStorage.getItem("wu-last") || "";
  say(get("history"), () => known(last));
  root.querySelectorAll<HTMLButtonElement>("[data-program]").forEach(b=>b.onclick=()=>{
    const [name,,ids] = programs[Number(b.dataset.program)];
    setup(name,ids,false);
  });
  root.querySelectorAll<HTMLButtonElement>("[data-drill]").forEach(b=>b.onclick=()=>{
    const i=Number(b.dataset.drill);
    setup(drills[i][0],[i],true);
  });
}

function setup(name:Key, ids:readonly number[], practice:boolean) {
  cleanup();
  root.innerHTML = `
    <div class="wu-head"><button class="quiet" id="wu-back">← Warm up</button><b><span>${name}</span> · ${ids.length} <span>min</span></b></div>
    <progress id="wu-progress" value="0" max="${ids.length*60}"></progress>
    <div class="wu-stage">
      <div class="wu-head"><h2 id="wu-title"></h2><b id="wu-time"></b></div>
      <p id="wu-tip"></p>
      <canvas width="1000" height="180" id="wu-track"></canvas>
      <div class="wu-head"><strong id="wu-phase" role="status"></strong><span id="wu-feedback"></span></div>
    </div>
    <div class="wu-controls">
      <button class="quiet" id="wu-down" aria-label="Lower by a semitone">−</button>
      <b id="wu-key"></b><button class="quiet" id="wu-up" aria-label="Raise by a semitone">+</button>
      ${practice ? '<label><input type="checkbox" id="wu-mic"> Live pitch · use headphones</label>' : ""}
      <button id="wu-start">Start</button><button class="quiet" id="wu-next">Skip</button>
    </div>
    <p>Adjust the starting note to suit your voice. Stop if singing hurts or your voice feels tired.</p>
    <p>${ids.map(i=>`<span>${drills[i][0]}</span>`).join("　·　")}</p>`;
  localize(root);
  root.scrollIntoView({block:"start"});
  const canvas=get("track") as HTMLCanvasElement;
  const pen=canvas.getContext("2d")!;
  const micBox=get("mic") as HTMLInputElement|null;
  const total=ids.length*60;
  let ctx:AudioContext|undefined, mic:Mic|undefined, frame=0, elapsed=0, origin=0;
  let guide:GainNode, keys:PeriodicWave;
  let tone:OscillatorNode|undefined;
  let pitch:number|null=null, heard=-1, lastCue=-1, samples=0, hits=0;
  const start=get("start") as HTMLButtonElement;
  function stop(){
    cancelAnimationFrame(frame);
    mic?.stop();
    mic=undefined;
    void ctx?.close();
    ctx=undefined;
    pitch=null;
    lastCue=-1;
    if(micBox) micBox.disabled=false;
    say(start,()=>translate("Resume"));
  }
  cleanup=stop;
  get("back").onclick=()=>{home();root.scrollIntoView()};
  function seek(t:number){
    tone?.disconnect();
    elapsed=t;
    if(ctx) origin=ctx.currentTime-t;
    lastCue=-1;
    draw();
  }
  get("next").onclick=()=>seek((Math.floor(elapsed/60)+1)*60);
  for(const [id,delta] of [["down",-1],["up",1]] as const) get(id).onclick=()=>{
    key=Math.max(40,Math.min(67,key+delta));
    seek(Math.floor(elapsed/15)*15);
  };
  function draw(){
    if(elapsed>=total){
      stop();
      const summary=practice && samples ?
        english("{drill} complete · {n}% of detected pitch within half a semitone",{drill:name,n:Math.round(100*hits/samples)}) :
        english("{drill} complete",{drill:name});
      localStorage.setItem("wu-last",summary);
      root.innerHTML='<h2>Session complete</h2><p></p><button id="wu-again">Repeat</button> <button class="quiet" id="wu-back">All exercises</button>';
      localize(root);
      say(root.querySelector("p")!,()=>known(summary));
      get("again").onclick=()=>setup(name,ids,practice);
      get("back").onclick=home;
      return;
    }
    const i=ids[Math.floor(elapsed/60)], round=Math.floor(elapsed%60/15);
    const [title,tip,pattern]=drills[i];
    const notes=i===8?[0,[2,4,5,7][round]]:i===9?[[0,2,0],[0,4,2],[4,2,0],[0,4,7,4]][round]:pattern;
    const base=key+(i===13?[0,2,0,-2]:[0,1,2,1])[round];
    const t=elapsed%15, listen=t<5, singing=t>=6&&t<11;
    const beat=t-(listen?0:6);
    const x=beat/5*notes.length;
    const j=Math.max(0,Math.min(notes.length-1,Math.floor(x)));
    const slide=i===2?7*(1-Math.abs(2*Math.min(1,Math.max(0,x/3))-1)):notes[j];
    const target=base+slide;
    const cue=Math.floor(elapsed/15)*100+(singing?50:0)+(i===2?0:j);
    if(ctx && (listen || singing) && cue!==lastCue){
      lastCue=cue;
      const osc=tone=ctx.createOscillator(), gain=ctx.createGain(), now=ctx.currentTime;
      const duration=i===2 ? 5-beat : (j+1-x)*5/notes.length*(i===11 ? .4 : .96);
      osc.setPeriodicWave(keys);
      osc.frequency.value=440*2**((target-69)/12);
      if(i===2){
        osc.frequency.setValueAtTime(osc.frequency.value,now);
        if(beat<2.5) osc.frequency.exponentialRampToValueAtTime(440*2**((base+7-69)/12),now+2.5-beat);
        osc.frequency.exponentialRampToValueAtTime(440*2**((base-69)/12),now+duration);
      }
      gain.gain.setValueAtTime(0,now);
      gain.gain.linearRampToValueAtTime(.15,now+Math.min(.009,duration*.1));
      gain.gain.exponentialRampToValueAtTime(.065,now+duration*.55);
      gain.gain.linearRampToValueAtTime(.045,now+duration*.94);
      gain.gain.linearRampToValueAtTime(0,now+duration);
      osc.connect(gain).connect(guide);
      osc.start();osc.stop(now+duration);
    }
    say(get("title"),()=>translate(title));
    say(get("tip"),()=>translate(tip));
    get("key").textContent=noteName(key);
    const left=Math.ceil(total-elapsed);
    say(get("time"),()=>translate("Round {n}/4 · {left} s left",{n:round+1,left}));
    (get("progress") as HTMLProgressElement).value=elapsed;
    get("next").hidden=elapsed>=total-60;
    const phase:Key=!ctx?"Ready":listen?"Listen":t<6?"Breathe in":singing?"Sing along":"Rest";
    say(get("phase"),()=>translate(phase));
    const live=singing&&ctx&&pitch!==null&&ctx.currentTime-heard<.2?pitch:null;
    say(get("feedback"),live===null?noteName(base):()=>translate(Math.abs(live-target)<=.5?"On pitch":live>target?"Sing lower":"Sing higher"));
    const style=getComputedStyle(root);
    pen.clearRect(0,0,1000,180);
    pen.fillStyle=style.getPropertyValue("--voice");
    const y=(n:number)=>140-14*n;
    const width=960/notes.length;
    if(i===2){
      pen.strokeStyle=pen.fillStyle;pen.lineWidth=10;
      pen.beginPath();pen.moveTo(20,y(0));pen.lineTo(500,y(7));pen.lineTo(980,y(0));pen.stroke();
    }else notes.forEach((n,k)=>pen.fillRect(20+k*width,y(n)-6,width*(i===11?.4:.96),12));
    if(ctx&&(listen||singing)){
      pen.fillStyle=style.getPropertyValue("--accent");
      const px=20+x*width;
      pen.fillRect(px-3,0,6,180);
      if(live!==null){
        pen.beginPath();pen.arc(px,Math.max(10,Math.min(170,y(live-base))),10,0,Math.PI*2);pen.fill();
      }
    }
    if(live!==null && heard!==lastSample && i!==0 && i!==2){
      lastSample=heard;samples++;
      if(Math.abs(live-target)<=.5)hits++;
    }
  }
  let lastSample=-1;
  function tick(){
    if(!ctx)return;
    elapsed=ctx.currentTime-origin;
    draw();
    if(ctx)frame=requestAnimationFrame(tick);
  }
  start.onclick=async()=>{
    if(ctx){stop();draw();say(get("phase"),()=>translate("Paused"));return}
    const audio=ctx=new AudioContext();
    guide=audio.createGain();
    guide.connect(audio.destination);
    keys=audio.createPeriodicWave(new Float32Array(7),new Float32Array([0,1,.48,.21,.08,.04,.02]));
    say(start,()=>translate("Pause"));
    if(micBox)micBox.disabled=true;
    try{
      await audio.resume();
      if(audio!==ctx)return;
      if(micBox?.checked){
        say(get("phase"),()=>translate("Waiting for microphone…"));
        mic=new Mic(audio,guide,p=>{pitch=p.midi;heard=p.time},()=>{stop();say(get("phase"),()=>translate("Microphone disconnected."))});
        if(!await mic.start()||ctx!==audio)return;
      }
      origin=audio.currentTime-elapsed;
      tick();
    }catch(error){
      if(ctx!==audio)return;
      stop();
      if(micBox)micBox.checked=false;
      say(get("phase"),trouble(error));
    }
  };
  draw();
}
home();
window.addEventListener("hashchange",()=>{if(location.hash!=="#/warm-up")home()});
window.addEventListener("pagehide",home);
document.addEventListener("visibilitychange",()=>{
  if(document.hidden && get("start")?.textContent===translate("Pause")) get("start").click();
});
