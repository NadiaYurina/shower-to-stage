import type { Breath } from "./breath";

const tau=Math.PI*2;
export function renderBubble(c:CanvasRenderingContext2D, bath:HTMLImageElement, s:Breath, t:number) {
  c.drawImage(bath,0,0);
  const flying=s.phase==="float" || s.phase==="won";
  const blink=s.phase==="burst" && s.age<.35 || t%5.2<.115;
  for(const [x,y,w,h] of [[628,352,23,20],[700,336,11,15]]) {
    c.save();
    c.beginPath();
    c.ellipse(x,y,w,h,-.33,0,tau);
    c.clip();
    if(blink) {
      c.fillStyle="#b07541";
      c.fillRect(x-w,y-h,w*2,h*2);
      c.strokeStyle="#40231d";
      c.lineWidth=5;
      c.beginPath();c.arc(x,y-w,w*1.12,.2,2.95);c.stroke();
    } else {
      const dy=flying?-Math.min(6,s.age*9):Math.sin(t*1.4);
      c.drawImage(bath,x-w-6,y-h-7,w*2+12,h*2+14,x-w-6+Math.min(3,s.elapsed),y-h-7+dy,w*2+12,h*2+14);
    }
    c.restore();
  }
  const goal=125+s.round*15;
  const r=goal*Math.min(1.055,Math.sqrt(s.elapsed/s.target));
  const ready=s.phase==="blow" && s.release;
  c.save();
  c.translate(907,397);
  if(!flying && s.phase!=="lost") {
    c.save();
    c.strokeStyle=ready?"#fbeaff":"#e0bcff";
    c.lineWidth=ready?11:6;
    if(ready){c.shadowColor="#cb8aff";c.shadowBlur=34}
    else {c.setLineDash([3,18]);c.lineCap="round";c.lineDashOffset=-t*8}
    c.beginPath();c.arc(goal,0,goal,0,tau);c.stroke();
    c.restore();
  }
  if(s.phase==="burst") {
    c.globalAlpha=Math.max(0,1-s.age*1.5);
    for(let i=0;i<34;i++){
      const a=i*tau/34,d=r+s.age*(70+i%5*60);
      c.beginPath();c.arc(r+d*Math.cos(a),d*Math.sin(a)+s.age**2*230,3+i%7,0,tau);
      c.fillStyle=i%2?"#ffd3ec":"#c7eaff";c.fill();
    }
  } else if(s.phase==="blow" || flying) {
    const shake=s.pressure>.12;
    if(flying) c.translate(85*s.age,-630*s.age**1.6);
    c.translate(r,shake?Math.sin(60*t)*10:0);
    c.scale(1,1+.012*Math.sin(5*t));
    const film=c.createRadialGradient(0,0,0,0,0,r+55);
    for(const [i,color] of ["#b8cbff15","#bc8bfa48","#ffbcdf55","#b5edfd77","#ffa6dd99","#ffeece"].entries())
      film.addColorStop([0,.52,.76,.87,.96,1][i]*r/(r+55),color);
    film.addColorStop(1,"#e8aff744");
    c.beginPath();
    if(!flying){
      const neck=Math.min(20,r*.32);
      c.moveTo(-r-52,-neck);
      c.bezierCurveTo(-r-14,-neck,-r,-r*.45,-.8*r,-.6*r);
      c.arc(0,0,r,-2.498,2.498);
      c.bezierCurveTo(-r,r*.45,-r-14,neck,-r-52,neck);
      c.closePath();
    } else c.arc(0,0,r,0,tau);
    c.fillStyle=film;c.fill();
    c.strokeStyle=shake?"#ff8065":"#ffe1fa";c.lineWidth=3;c.stroke();
    c.lineCap="round";
    for(const [a,len,color,width] of [[3.95,.72,"#ffbfed",.076],[4.12,.28,"#fff9ee",.046],[4.9,.78,"#a3ecff",.05],[.3,.85,"#ffe2ac",.06],[1.24,.88,"#fbb2e0",.09],[2,.31,"#ffffff",.03]] as const) {
      c.beginPath();c.arc(0,0,r*(.86+.04*Math.sin(t+a)),a,a+len);
      c.shadowColor=color;c.shadowBlur=14;c.strokeStyle=color;c.lineWidth=r*width;c.stroke();
    }
    c.rotate(.52);
    c.fillStyle="#fff9";
    for(const x of [.15,.31]) c.fillRect(x*r,-.73*r,.12*r,.18*r);
  }
  c.restore();
}
