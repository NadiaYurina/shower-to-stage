import type { Key } from "./i18n.ts";

export const duration = 60;
export const speed = .11;

// Flight seconds at each roof edge, roof height, lantern base and chimney tip.
// Heights run down from the top of the sky. A bottom of 1 means no chimney.
export const buildings = [
  [-4, 1.15, .84, 0, 1],
  [1.75, 3.85, .68, 0, .43],
  [4.55, 6.65, .90, .46, 1],
  [7.3, 9.5, .61, 0, .32],
  [10.6, 15.4, .49, 0, .39],
  [16, 17.8, .87, .51, 1],
  [18.4, 20.6, .75, .21, .56],
  [21.5, 23.3, .56, 0, .28],
  [24, 26, .92, .48, .81],
  [27.4, 31.6, .82, .42, .73],
  [32.1, 34.1, .63, .14, .44],
  [34.7, 36.5, .89, .52, .78],
  [37.4, 39.4, .72, .24, .53],
  [40, 42, .52, .08, .35],
  [43.2, 46.8, .66, .12, .40],
  [47.3, 49.1, .86, .45, .70],
  [49.6, 51.4, .58, .06, .31],
  [52, 53.8, .79, .29, .55],
  [54.4, 56.4, .91, .50, .76],
  [57.2, 59.6, .69, .16, .42],
  [60.2, 65, .71, 0, 1]
].map(([left,right,roof,top,bottom])=>({left,right,roof,top,bottom,at:(left+right)/2}));

export const obstacles=buildings.filter(b=>b.top>0 || b.bottom<1);

export function chase() {
  let lives=3, lead=1, distance=0, flash=0, started=false;
  let y=buildings[0].roof, fall=0;
  const hits=new Set<number>();
  return (dt:number, target:number|null, radius:number, reach:number)=>{
    const live=target!==null;
    const previous=distance;
    if(live) {
      started=true;
      fall=0;
      distance+=dt;
      y+=(target-y)*(1-Math.exp(-9*dt));
    } else {
      fall=Math.min(.85,fall+dt*1.35);
      y+=fall*dt;
    }
    if(started) {
      lead=Math.max(0,Math.min(1,lead+dt*(live ? .33 : -1/(8-4*distance/duration))));
    }
    flash-=dt;
    function bump(index:number) {
      if(hits.has(index) || !started) return;
      hits.add(index);
      lives--;
      flash=.65;
      lead=Math.max(0,lead-.13);
    }
    const building=buildings.find(b=>distance>=b.left && distance<=b.right);
    const floor=building?.roof ?? .99;
    if(y+radius>=floor) {
      if(building && building!==buildings[0]) bump(building.at);
      y=floor-radius;
    }
    for(const {at,top,bottom} of obstacles) {
      if(distance<at-reach || previous>at+reach) continue;
      if(y-radius<top || y+radius>bottom) bump(at);
    }
    const next=obstacles.find(b=>b.at>=distance && !hits.has(b.at));
    let direction:Key|""="";
    if(next && next.at-distance<3) {
      const safeBottom=Math.min(next.bottom, floor);
      if(y+radius>safeBottom) direction="Higher ↑";
      else if(y-radius<next.top && next.top+2*radius<safeBottom) direction="Lower ↓";
      else direction="Hold steady";
    }
    const result:Key|""=lives<=0 ? "Out of hearts" : lead<=0 ? "The cat caught you" :
      distance>=duration ? "You made it across the city!" : "";
    return {lives,lead,hit:flash>0,direction,result,distance,y,started,live};
  };
}
