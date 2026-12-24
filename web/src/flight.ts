import { obstacles, buildings, speed as scrollRate, type chase } from "./chase.ts";
const ink = "#292339", milk = "#fff6df";
export function landscape(canvas: HTMLCanvasElement) {
  const c = canvas.getContext("2d")!;
  function size() {
    const d = Math.min(2, devicePixelRatio);
    canvas.width = canvas.clientWidth * d;
    canvas.height = canvas.clientHeight * d;
    c.setTransform(d, 0, 0, d, 0, 0);
  }
  size();
  function oval(x:number,y:number,a:number,b:number,color:string,angle=0) {
    c.beginPath();
    c.ellipse(x,y,a,b,angle,0,Math.PI*2);
    c.fillStyle=color;
    c.fill();
  }
  function shape(path:string,color:string) {
    c.fillStyle=color;
    c.fill(new Path2D(path));
  }
  function rect(x:number,y:number,w:number,h:number,color:string) {
    c.fillStyle=color;
    c.fillRect(x,y,w,h);
  }
  return (state:ReturnType<ReturnType<typeof chase>>) => {
    const { distance:time, y:height, live, lead }=state;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if (Math.abs(canvas.width-w*Math.min(2,devicePixelRatio))>1 || Math.abs(canvas.height-h*Math.min(2,devicePixelRatio))>1) size();
    const sky=c.createLinearGradient(0,0,0,h);
    sky.addColorStop(0,"#a69bdb");
    sky.addColorStop(.7,"#ffdfc5");
    sky.addColorStop(1,"#ffd48f");
    c.fillStyle=sky;
    c.fillRect(0,0,w,h);
    oval(w*.8,h*.29,h*.17,h*.17,"#fff2c2");
    for(let i=0;i<24;i++) {
      const x=w-((i*179+time*11)%(w+50)), y=h*(.08+(i*37%55)/100);
      oval(x,y,1,4,milk); oval(x,y,3,1,milk);
    }
    const bx=w*.34, by=h*height, scale=Math.min(w/570,h/330,1.3);
    const speed=w*scrollRate;
    // Two distant rows of townhouses.
    for(let layer=0;layer<2;layer++) {
      const width=h*(.16+layer*.09), scroll=time*speed*(.08+layer*.14);
      for(let i=0;i<w/width+2;i++) {
        const n=i+Math.floor(scroll/width);
        const x=i*width-scroll%width;
        const y=h*(.67+.12*layer+.075*Math.sin(n*37));
        rect(x,y,width+1,h,layer?"#84688b":"#b58fa2");
        c.save();
        c.translate(x,y);
        c.scale(width,width);
        shape("M0 0 L.2 -.24 H.8 L1 0Z",layer?"#665677":"#a47e98");
        rect(.67,-.32,.085,.2,layer?"#665677":"#a47e98");
        for(let k=0;k<6;k++) {
          rect(.14+k%3*.29,.09+Math.floor(k/3)*.29,.12,.17,
            (n+k)%3===0?"#ffe1a2":"#54456b66");
        }
        c.restore();
      }
    }
    for(const {left,right,roof} of buildings) {
      const ground=h*roof;
      const x=bx+(left-time)*speed;
      const width=(right-left)*speed;
      if(x>w || x+width<0) continue;
      rect(x,ground,width,h,"#523f61");
      rect(x,ground,width,7,"#ed997b");
      rect(x,ground+7,width,6,"#392e50");
      for(let k=15;k<width-22;k+=48) {
        rect(x+k,ground+21,21,32,"#302a47");
        rect(x+k+3,ground+24,6,24,"#ffcf85");
        rect(x+k+12,ground+24,6,24,"#ffcf85");
      }
    }
    for(const {at,top,bottom,roof} of obstacles) {
      const x=bx+(at-time)*speed, r=Math.min(w*.036,25);
      if(x<-2*r || x>w+2*r) continue;
      if(bottom<1) {
        const ground=h*roof;
        const y=h*bottom;
        rect(x-r*.77,y,r*1.54,ground-y,"#944c56");
        rect(x+r*.36,y,r*.41,ground-y,"#663552");
        for(let row=1;y+row*13<ground;row++) {
          rect(x-r*.77,y+row*13,r*1.54,1,"#e7997599");
          rect(x+(row%2-.5)*r*.6,y+row*13-12,1,12,"#e7997599");
        }
        rect(x-r,y,r*2,12,"#67364b");
        rect(x-r,y,r*2,4,"#ffc193");
      }
      if(top>0) {
        const y=h*top;
        rect(x-2,0,4,y,"#493454");
        oval(x,y-r*.94,r,r*.94,"#ae4053");
        oval(x,y-r*.94,r*.72,r*.91,"#ff995d");
        oval(x,y-r*.94,r*.34,r*.87,"#ffdf89");
        for(const z of [y-1.88*r,y-4]) rect(x-r*.55,z,r*1.1,4,ink);
      }
    }
    const step=live?Math.sin(time*16):0;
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
    const stride=position*11;
    const bob=(1-air)*Math.sin(stride*2)*2;
    if(air===0) oval(catX,ground,scale*(35-15*air),3*scale,"#302b40");
    c.save();
    c.translate(catX,ground-(30-bob)*scale-rise);
    c.scale(scale,scale);
    c.rotate(-.38*leap*(1-2*wrapped)-.35*pounce);
    c.lineCap="round";
    function stroke(path:string,width:number,color:string) {
      c.lineWidth=width;
      c.strokeStyle=color;
      c.stroke(new Path2D(path));
    }
    stroke("M-23 0 Q-44 4 -55 -13 T-76 "+(-17+6*Math.sin(stride)-10*air),8,ink);
    function leg(front:boolean, far:boolean) {
      const phase=stride+(front?Math.PI:0)+(far?Math.PI:0);
      const hip=front?18:-20;
      const foot=hip+14*Math.cos(phase)*(1-air)+(front?36:-28)*air;
      const pawY=(27-bob-14*Math.max(0,-Math.sin(phase)))*(1-air)+
        (front?(far?-6:-15):12)*air;
      const knee=(hip+foot)/2+(front?-7:9)*(1-air);
      const color=far?"#49405b":ink;
      stroke("M"+hip+" 0 L"+knee+" "+(pawY*.54)+" L"+foot+" "+pawY,front?7:8,color);
      oval(foot+2,pawY,6,3,far?"#c2afac":milk);
    }
    leg(false,true); leg(true,true);
    oval(-2,0,33+air*3,13,ink,-.04);
    oval(-21,1,14,15,ink);
    oval(18,-3,13,16,ink);
    oval(24,-1,8,13,milk,.24);
    leg(false,false); leg(true,false);
    c.translate(27,-16);
    c.rotate(-.16+.13*air);
    shape("M-14 -4 L-17 -23 L-3 -14 L11 -23 L14 -3Z",ink);
    shape("M-12 -10 L-14 -18 L-6 -12Z","#cb8d98");
    oval(0,0,17,15,ink);
    shape("M-4 12 Q4 5 7 -8 Q9 3 19 2 Q21 15 -4 12",milk);
    oval(7,-4,4.6,5.6,"#efc768");
    oval(8,-5,2.1,4,ink);
    oval(9,-7,1,1,milk);
    oval(18,2,2.6,2,"#e49591");
    stroke("M12 6 L25 5 M12 8 L24 11",.85,milk);
    c.restore();
    c.save();
    c.translate(bx,by);
    c.scale(scale,scale);
    if(!live) {
      oval(-6,20,5,2,"#b35d30"); oval(8,20,5,2,"#b35d30");
    }
    if(live) oval(0,0,35,35,"#fffad890");
    if(state?.hit) oval(0,0,40,40,"#ff594693");
    shape("M-12 0 L-42 -10 L-35 5 L-39 13 L-9 11Z","#654597");
    oval(0,0,26,21,ink);
    oval(0,0,23,18,"#b296f0");
    oval(6,7,15,11,"#efdbfd");
    shape("M21 -6 L37 0 L21 6Z","#e58b39");
    oval(12,-5,4,5,ink); oval(13,-7,1.5,1.5,milk);
    oval(10,3,5,2,"#ec90ae");
    oval(-14,live?-4+step*6:3,16,9,"#7951be",live?.4+step*.55:-.18);
    c.restore();
  };
}
