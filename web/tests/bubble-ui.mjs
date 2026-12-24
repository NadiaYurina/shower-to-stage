import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const b=await chromium.launch();
try {
 const p=await b.newPage({viewport:{width:1100,height:800}});
 p.setDefaultTimeout(7500);
 p.on('pageerror',console.error);
 await p.addInitScript(()=>{
   navigator.mediaDevices.getUserMedia=async()=>{
     const ctx=new AudioContext();
     return window.testStream=ctx.createMediaStreamDestination().stream;
   };
   AnalyserNode.prototype.getFloatFrequencyData=function(a){
     a.fill(-100);
     if(window.hissing)a.fill(-65,175,450);
   };
 });
 await p.goto((process.env.BASE||'http://127.0.0.1:5194')+'/#/games');
 await p.click('#bubble-play');
 await p.waitForFunction(()=>document.querySelector('#bubble-status').innerText.includes('steady'));
 const hiss=value=>p.evaluate(v=>window.hissing=v,value);
 await hiss(true);
 await p.waitForTimeout(800);
 await hiss(false);
 await p.waitForFunction(()=>document.querySelector('#bubble-hearts').innerText.includes('♡'));
 await p.waitForFunction(()=>document.querySelector('#bubble-status').innerText.includes('steady'));
 await hiss(true);
 await p.waitForTimeout(2600);
 await p.screenshot({path:'/private/tmp/bubble-desktop.png'});
 await p.waitForFunction(()=>document.querySelector('#bubble-cue').innerText==='Release!');
 await hiss(false);
 await p.waitForFunction(()=>document.querySelector('#bubble-count').innerText==='2 / 12');
 await p.setViewportSize({width:390,height:844});
 await p.screenshot({path:'/private/tmp/bubble-phone.png'});
 assert.equal(await p.locator('#bubble-hearts').innerText(),'♥♥♡');
 await p.click('#bubble-stop');
 assert.equal(await p.evaluate(()=>window.testStream.active),false);
 await p.screenshot({path:'/private/tmp/bubble-list.png'});
} finally {await b.close()}
