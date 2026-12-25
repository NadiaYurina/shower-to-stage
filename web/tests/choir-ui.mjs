import * as playwright from 'playwright';
import assert from 'node:assert/strict';
// The microphone is an oscillator: window.sing(midi) sets its note, window.sing(null) silences it.
const shots=process.env.SHOTS;
const b=await playwright[process.argv[2]??'webkit'].launch();
try {
 const p=await b.newPage({viewport:{width:1100,height:800}});
 p.setDefaultTimeout(9000);
 p.on('pageerror',e=>{console.error(e);process.exitCode=1});
 await p.addInitScript(()=>{
   // On the prototype: WebKit may collect navigator.mediaDevices together with what was put on it.
   MediaDevices.prototype.getUserMedia=async()=>{
     const ctx=new AudioContext(), osc=ctx.createOscillator(), gain=ctx.createGain(), out=ctx.createMediaStreamDestination();
     gain.gain.value=0;
     osc.connect(gain).connect(out);
     osc.start();
     window.sing=midi=>{
       if(midi!==null) osc.frequency.value=440*2**((midi-69)/12);
       gain.gain.value=midi===null?0:.3;
     };
     return window.testStream=out.stream;
   };
 });
 await p.goto((process.env.BASE||'http://localhost:5178')+'/#/games');
 await p.click('#choir-play');
 const status=text=>p.waitForFunction(t=>document.querySelector('#choir-status').innerText.includes(t),text);
 const cue=text=>p.waitForFunction(t=>document.querySelector('#choir-cue').innerText===t,text);
 await status('comfortable');
 await p.evaluate(()=>window.sing(55));
 await status('Got your note');
 await p.evaluate(()=>window.sing(null));
 // Phrase 1: one note, then phrase 2: two notes.
 for(const [round,tune] of [[0],[0,2]].entries()) {
   await cue('Listen');
   if(shots && tune.length===2) await p.screenshot({path:shots+'/choir-listen.png'});
   await cue('Your turn');
   for(const note of tune) {
     await p.evaluate(n=>window.sing(n),55+note);
     await p.waitForTimeout(900);
   }
   await p.evaluate(()=>window.sing(null));
   await p.waitForFunction(n=>document.querySelector('#choir-count').innerText.startsWith(n+' /'),round+1);
 }
 if(shots) await p.screenshot({path:shots+'/choir-cheer.png'});
 // A wrong note for too long costs a heart.
 await cue('Your turn');
 await p.evaluate(()=>window.sing(53));
 await p.waitForFunction(()=>document.querySelector('#choir-cue').innerText==='Higher');
 await p.waitForFunction(()=>document.querySelector('#choir-hearts').innerText==='♥♥♡');
 await p.evaluate(()=>window.sing(null));
 await p.setViewportSize({width:390,height:844});
 if(shots) await p.screenshot({path:shots+'/choir-phone.png'});
 await p.click('#choir-stop');
 assert.equal(await p.locator('#choir-stage').isHidden(),true);
 assert.equal(await p.evaluate(()=>window.testStream.active),false);
 console.log('Tuning, two tunes, a miss and stop passed');
} finally {await b.close()}
