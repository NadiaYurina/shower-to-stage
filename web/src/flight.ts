import { obstacles, buildings, speed as scrollRate, type chase } from "./chase.ts";
import townUrl from "./art/flight-town.webp";
import roofsUrl from "./art/flight-roofs.webp";
import kittenUrl from "./art/flight-kitten.webp";
import wingsUrl from "./art/flight-wings.webp";

const town=new Image(), roofs=new Image(), kitten=new Image(), wings=new Image();
export function loadFlight() {
  town.src=townUrl;
  roofs.src=roofsUrl;
  kitten.src=kittenUrl;
  wings.src=wingsUrl;
  return Promise.all([town,roofs,kitten,wings].map(image=>image.decode()));
}

// Source rectangles with the kitten's shoulder line and paw baseline aligned.
const poses = [
  [450,270,10], [1210,301,10], [450,622,340],
  [1170,638,326], [422,995,650], [1160,992,656],
] as const;
const beats=[0,1,2,1];
export function landscape(canvas: HTMLCanvasElement) {
  const c = canvas.getContext("2d")!;
  function size() {
    const d = Math.min(2, devicePixelRatio);
    canvas.width = canvas.clientWidth * d;
    canvas.height = canvas.clientHeight * d;
    c.setTransform(d, 0, 0, d, 0, 0);
  }
  size();
  function glow(x:number,y:number,r:number,color:string) {
    const light=c.createRadialGradient(x,y,0,x,y,r);
    light.addColorStop(0,color);
    light.addColorStop(1,color.slice(0,7)+"00");
    c.fillStyle=light;
    c.fillRect(x-r,y-r,2*r,2*r);
  }
  let lastY=0, tilt=0;
  return (state:ReturnType<ReturnType<typeof chase>>) => {
    const { distance:time, y:height, live, lead }=state;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w || !h) return;
    if (Math.abs(canvas.width-w*Math.min(2,devicePixelRatio))>1 || Math.abs(canvas.height-h*Math.min(2,devicePixelRatio))>1) size();
    const bx=w*.34, by=h*height, scale=Math.min(w/570,h/330,1.3);
    const speed=w*scrollRate;
    const clock=performance.now()/1000;
    // Keep the skyline level and pan across the panorama once per chase.
    const panorama=Math.max(w*1.14,h*2.35);
    c.drawImage(town,-(panorama-w)*(.67+time*.005),0,panorama,h);
    for(let i=0;i<38;i++) {
      const x=w-((i*179+time*(9+i%9))%(w+10));
      const y=h*(.04+(i*37%85)/100)+5*Math.sin(i+clock);
      c.fillStyle="rgba(255,235,173,"+(.5+.4*Math.sin(i+clock*2))+")";
      c.beginPath();
      c.arc(x,y,.6+i%3*.45,0,Math.PI*2);
      c.fill();
    }
    for(const {left,right,roof} of buildings) {
      const ground=h*roof;
      const x=bx+(left-time)*speed;
      const width=(right-left)*speed;
      if(x>w || x+width<0) continue;
      const count=Math.max(1,Math.round(width/(230*scale)));
      const span=width/count;
      const facade=span*1.18;
      for(let j=0;j<count;j++) {
        c.drawImage(roofs,23,23,885,980,x+j*span,ground,span+1,facade);
        const floor=facade*262/980;
        for(let y=ground+facade-1;y<h;y+=floor) {
          c.drawImage(roofs,23,390,885,262,x+j*span,y,span+1,floor+1);
        }
      }
    }
    for(const {at,top,bottom,roof} of obstacles) {
      const x=bx+(at-time)*speed, r=Math.min(w*.036,25);
      if(x<-4*r || x>w+4*r) continue;
      if(bottom<1) {
        const y=h*bottom, length=h*roof-y+4;
        const cap=Math.min(r*.92,length*.6);
        c.drawImage(roofs,972,22,162,74,x-r,y,2*r,cap);
        c.drawImage(roofs,991,96,120,905,x-r*.74,y+cap-.5,r*1.48,length-cap+1);
      }
      if(top>0) {
        const y=h*top, size=Math.min(r,y*.45);
        c.fillStyle="#301d39";
        c.fillRect(x-1,0,2,y-2.1*size);
        glow(x,y-size,r*3.1,"#ffaf49ba");
        c.drawImage(roofs,1152,260,365,498,x-r,y-size*2.65,r*2,size*2.65);
      }
    }
    const catX=bx-(50+58*lead)*scale;
    const position=time+(catX-bx)/speed;
    const margin=Math.min(.55,23*scale/speed);
    const index=buildings.findIndex(b=>position<b.right-margin);
    const to=buildings[index], from=buildings[Math.max(0,index-1)];
    const wrapped=index===0 ? 1 : Math.max(0,Math.min(1,
      (position-from.right+margin)/(to.left-from.right+2*margin)));
    const ground=h*(from.roof*(1-wrapped)+to.roof*wrapped);
    const leap=4*wrapped*(1-wrapped);
    const pounce=Math.max(0,1-lead*4);
    const chimney=obstacles.find(({at,bottom})=>bottom<1 && Math.abs(position-at)<1.17);
    const vault=chimney ? Math.cos((position-chimney.at)*Math.PI/2.34)**2 : 0;
    const air=Math.max(leap,pounce,vault);
    const rise=Math.max(0,ground-by-49*scale)*pounce+Math.max(
      leap*46*scale,chimney ? (ground-chimney.bottom*h+14*scale)*vault : 0
    )*(1-pounce);
    const pose=!state.started ? 5 : air>.15 ? 4 : Math.floor((position+4)*12)%4;
    const [anchor,feet,top]=poses[pose];
    const factor=.275*scale;
    const left=pose%2*768+85;
    const lift=pose===0 || pose===2 ? 7*scale : 0;
    c.save();
    c.translate(catX,ground-rise-lift+2*scale);
    if(air<.15) {
      c.fillStyle="#24122988";
      c.beginPath();
      c.ellipse(0,lift,42*scale,4*scale,0,0,Math.PI*2);
      c.fill();
    }
    c.rotate(-.27*leap*(1-2*wrapped));
    // Keep the white bib and socks legible against the sunset.
    c.filter="contrast(1.13) saturate(.85) brightness(1.04)";
    c.drawImage(kitten,left,top,595,feet-top+5,
      (left-anchor)*factor,(top-feet)*factor,595*factor,(feet-top+5)*factor);
    c.restore();

    const perched=!state.started || (!live && buildings.some(b=>
      time>=b.left && time<=b.right && by+20*scale>=b.roof*h-.5));
    const beat=perched ? 3 : beats[Math.floor(clock*(live?15:8))%4];
    tilt+=.25*((live && lastY ? Math.max(-.32,Math.min(.4,(by-lastY)*.08)) : 0)-tilt);
    lastY=by;
    c.save();
    c.translate(bx,by);
    c.scale(scale,scale);
    c.rotate(tilt);
    glow(0,0,58,state.hit?"#ff4020ee":"#fff7bdcf");
    if(live) {
      for(let j=0;j<9;j++) {
        const age=(clock*1.35+j/9)%1;
        c.fillStyle="rgba(255,242,183,"+(1-age)+")";
        c.beginPath();
        c.arc(-37-age*62,12+Math.sin(j*25+age*4)*age*13,2.4-age*2,0,Math.PI*2);
        c.fill();
      }
    }
    const center=beat<2?354:898;
    const row=beat<2?0:700;
    const unit=perched ? .118 : .148;
    c.drawImage(wings,beat%2*627,row,627,550,-414*unit,(row-center)*unit,627*unit,550*unit);
    c.restore();
  };
}
