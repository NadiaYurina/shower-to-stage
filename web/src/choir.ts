// Rooftop Choir: the cat sings a phrase, the player sings it back. Notes are semitones above the player's own comfortable note.
export const phrases = [
  [0], [0,2], [0,2,4], [4,2,0], [0,2,4,2,0],
  [0,4,7], [7,4,0], [0,2,4,5,7], [0,7], [0,4,7,4,0],
];
/** Each note the cat sings lasts NOTE seconds, then GAP of silence. */
export const NOTE = .62, GAP = .1;
/** How long a note must be held on pitch, and how long the player has for one note. */
export const HOLD = .35, WAIT = 6;
/** Half a semitone either way counts as the note. */
export const TOLERANCE = .5;
const TUNE = .8, PAUSE = .45, CHEER = 1.7, OOPS = 1.5, BREAK = .12;

export const sung = (notes:readonly number[]) => notes.length*(NOTE+GAP);

/** Distance from the target in semitones, ignoring octave mistakes of the pitch detector. */
export const offset = (midi:number, target:number) => ((midi-target)%12+18)%12-6;

type Phase = "tune"|"ready"|"listen"|"sing"|"cheer"|"oops"|"won"|"lost";

export class Choir {
  phase:Phase = "tune";
  root:number|null = null;
  round = 0;
  hearts = 3;
  /** Notes of the current phrase the player has already matched. */
  matched = 0;
  /** Seconds since the current phase began. */
  age = 0;
  hold = 0;
  wait = 0;
  /** One-shot: what happened during the last step. */
  event:""|"phrase"|"note"|"clear"|"miss"|"won"|"lost" = "";
  /** The player's distance from the target note, when heard during their turn. */
  off:number|null = null;
  private tune:number[] = [];
  private gap = 0;

  /** The phrase on screen: during the cheer it is still the one just sung. */
  get phrase(){return phrases[Math.min(this.round-(this.phase==="cheer"?1:0),phrases.length-1)]}
  get target(){return this.root===null ? null : this.root+this.phrase[this.matched]}
  get done(){return this.phase==="won" || this.phase==="lost"}
  /** The note the cat is singing right now, or -1. */
  get playing(){
    if(this.phase!=="listen") return -1;
    const i=Math.floor(this.age/(NOTE+GAP));
    return i<this.phrase.length && this.age-i*(NOTE+GAP)<NOTE ? i : -1;
  }

  private enter(phase:Phase){this.phase=phase;this.age=0}

  step(dt:number, midi:number|null){
    this.event="";
    this.off=null;
    this.age+=dt;
    if(this.done) return this;
    if(this.phase==="tune") {
      // A steady comfortable "la" sets the key of the whole game.
      if(midi===null) {
        this.gap+=dt;
        if(this.gap>.3) this.tune.length=0;
        return this;
      }
      this.gap=0;
      const middle=median(this.tune);
      if(this.tune.length && Math.abs(midi-middle)>1) this.tune.length=0;
      this.tune.push(midi);
      this.hold+=dt;
      if(this.tune.length===1) this.hold=0;
      if(this.hold>=TUNE) {
        this.root=Math.round(median(this.tune));
        this.hold=0;
        this.enter("ready");
      }
      return this;
    }
    if(this.phase==="ready") {
      // Wait for the player to stop, so the "la" does not cover the cat.
      if(midi===null) this.gap+=dt; else this.gap=0;
      if(this.age>=PAUSE && this.gap>=.2) this.listen();
      return this;
    }
    if(this.phase==="listen") {
      if(this.age>=sung(this.phrase)+PAUSE) {
        this.enter("sing");
        this.matched=this.hold=this.wait=0;
      }
      return this;
    }
    if(this.phase==="cheer" || this.phase==="oops") {
      if(this.age<(this.phase==="cheer"?CHEER:OOPS)) return this;
      if(this.phase==="cheer" && this.round===phrases.length) {
        this.enter("won");
        this.event="won";
        return this;
      }
      if(!this.hearts) {
        this.enter("lost");
        this.event="lost";
        return this;
      }
      this.listen();
      return this;
    }
    // The player's turn. Short bursts must not add up to a held note: a real gap starts the hold again.
    this.wait+=dt;
    if(midi!==null) {
      this.gap=0;
      this.off=offset(midi,this.target!);
      if(Math.abs(this.off)<=TOLERANCE) this.hold+=dt;
      else this.hold=Math.max(0,this.hold-dt);
    } else {
      this.gap+=dt;
      this.hold=this.gap>BREAK ? 0 : Math.max(0,this.hold-dt);
    }
    if(this.hold>=HOLD) {
      this.matched++;
      this.hold=this.wait=0;
      this.event="note";
      if(this.matched===this.phrase.length) {
        this.round++;
        this.enter("cheer");
        this.event="clear";
      }
    } else if(this.wait>=WAIT) {
      this.hearts--;
      this.enter("oops");
      this.event="miss";
    }
    return this;
  }

  private listen(){
    this.enter("listen");
    this.matched=0;
    this.event="phrase";
  }
}

function median(values:number[]){
  if(!values.length) return 0;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}
