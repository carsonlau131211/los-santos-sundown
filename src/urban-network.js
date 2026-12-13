/** New neighbourhoods use the existing atlas datum and centreline graph.
 * Nothing here mutates old routes, RNG, saves or the preserved COVE ramp.
 */
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
export function planUrbanNetwork({roads,ground,zones,ring,ascent}) {
  const plans=[],segments=roads.slice();
  const onRoad=(route,x,z)=>{
    let best=null,d=Infinity;
    for(const r of segments){if(r.route!==route)continue;
      const dx=r.bx-r.ax,dz=r.bz-r.az,t=Math.max(0,Math.min(1,((x-r.ax)*dx+(z-r.az)*dz)/(dx*dx+dz*dz)));
      const q={x:r.ax+dx*t,z:r.az+dz*t,y:mix(r.ay,r.by,t)},dd=Math.hypot(q.x-x,q.z-z);
      if(dd<d){d=dd;best=q;}
    }return best;
  };
  const point=(x,z,y=ground(x,z))=>({x,z,y});
  function add(id,coords,roadClass='local',flat=null) {
    const width=roadClass==='boulevard'?24:roadClass==='alley'?8:14;
    const input=coords.map(c=>Array.isArray(c)?point(c[0],c[1],c[2]??(flat??ground(c[0],c[1]))):{...c});
    const points=[];
    for(let i=1;i<input.length;i++) {
      const a=input[i-1],b=input[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),anchors=[];
      // An at-grade street meets the exact old station height. Suspended ramps,
      // tunnels and trails are not shortcuts; they retain their separate tiers.
      if(flat===null)for(const r of segments){if(!['street','highway'].includes(r.kind))continue;
        const vx=r.bx-r.ax,vz=r.bz-r.az,den=dx*vz-dz*vx;if(Math.abs(den)<1e-8)continue;
        const ox=r.ax-a.x,oz=r.az-a.z,t=(ox*vz-oz*vx)/den,u=(ox*dz-oz*dx)/den;
          if(t>1e-7&&t<1-1e-7&&u>=-1e-7&&u<=1+1e-7)anchors.push({t,y:mix(r.ay,r.by,u)});
      }
      const stations=[0,1,...anchors.map(v=>v.t)];
      for(let n=1;n<Math.ceil(len/80);n++)stations.push(n/Math.ceil(len/80));
      const ts=[...new Set(stations)].sort((a,b)=>a-b);
      const locks=[{t:0,y:a.y},{t:1,y:b.y},...anchors].sort((a,b)=>a.t-b.t);
      for(const t of ts){if(i>1&&t===0)continue;
        const x=mix(a.x,b.x,t),z=mix(a.z,b.z,t);
        let y=flat??mix(a.y,b.y,t);
        if(flat===null){
          // Interpolate between exact shared junction datums. A nearest-lock
          // envelope would flip from a 40m belt to an 8m apron in one station.
          const left=locks.filter(q=>q.t<=t+1e-10).at(-1),right=locks.find(q=>q.t>t+1e-10);
          y=right?mix(left.y,right.y,(t-left.t)/(right.t-left.t)):left.y;
        }
        points.push(point(x,z,y));
      }
    }
    const route=`urban-${id}`,plan={route,points,width,kind:'street',urban:true,
      lanes:roadClass==='boulevard'?4:2,sidewalk:roadClass==='boulevard'?3:roadClass==='alley'?1.6:2.6,roadClass};
    plans.push(plan);
    for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];segments.push({route,ax:a.x,ay:a.y,az:a.z,bx:b.x,by:b.y,bz:b.z,width,kind:'street'});}
    return plan;
  }
  // North of the preserved core: between Neon Row and the skyline, never along
  // the retired northeast diagonal. The eastern boulevard has a real belt mouth.
  add('downtown-north-boulevard',[onRoad('hills-arterial',0,-400),[900,-400]],'boulevard');
  add('downtown-north-link',[[216,-125,.18],onRoad('urban-downtown-north-boulevard',216,-400)]);
  add('downtown-east-boulevard',[onRoad('legacy-z-54',348,-54),[900,-54],[1400,-54],[1400,700],[900,700],onRoad('urban-downtown-north-boulevard',900,-400)],'boulevard');
  add('downtown-east-ring',[onRoad('urban-downtown-north-boulevard',900,-400),[1800,-400],ring[0]],'boulevard');
  add('downtown-east-street',[onRoad('urban-downtown-east-boulevard',900,300),onRoad('urban-downtown-east-boulevard',1400,300)]);
  add('downtown-east-alley',[onRoad('urban-downtown-east-boulevard',1150,-54),onRoad('urban-downtown-east-street',1150,300),onRoad('urban-downtown-east-boulevard',1150,700)],'alley');
  // The southern gateway starts beyond the original 420m pavement, not through
  // the existing bank/bakery block or the single raised COVE approach.
  add('downtown-south-link',[[216,420,.18],[700,700],onRoad('urban-downtown-east-boulevard',900,700)]);
  for(const id of ['hills','desert']) {
    const c=zones.find(q=>q.id===id),y=ground(c.x,c.z),west=c.x-540,east=c.x+(id==='desert'?480:540),north=c.z-540,south=c.z+540;
    add(`${id}-outer-boulevard`,[[west,north],[east,north],[east,south],[west,south],[west,north]],'boulevard',y);
    for(let i=-3;i<=3;i++) {
      const x=c.x+i*140,z=c.z+i*140;
      add(`${id}-north-street${i}`,[[x,c.z-420],[x,north]],'local',y);
      add(`${id}-south-street${i}`,[[x,c.z+420],[x,south]],'local',y);
      add(`${id}-west-street${i}`,[[c.x-420,z],[west,z]],'local',y);
      add(`${id}-east-street${i}`,[[c.x+420,z],[east,z]],'local',y);
    }
    add(`${id}-north-alley`,[[west,c.z-480],[east,c.z-480]],'alley',y);
    add(`${id}-west-alley`,[[c.x-480,north],[c.x-480,south]],'alley',y);
    add(`${id}-south-alley`,[[west,c.z+480],[east,c.z+480]],'alley',y);
  }
  // New beach streets remain on dry land south/east of the historic beach grid;
  // the bay's narrow northern coast and pier boarding deck are left untouched.
  add('beach-east-boulevard',[[-4450,1300,2.18],[-4250,1300],[-4050,1300],[-4050,1900],[-4450,1900],[-4450,1500],[-4250,1500],[-4250,1300]],'boulevard');
  add('beach-coast-link',[onRoad('urban-beach-east-boulevard',-4450,1900),[-4500,2200,6]]);
  add('beach-south-street',[[-4550,1300,2.18],[-4550,1500],onRoad('urban-beach-east-boulevard',-4450,1500)]);
  add('beach-market-street',[onRoad('urban-beach-east-boulevard',-4250,1500),[-4250,1900]]);
  add('beach-market-alley',[onRoad('urban-beach-east-boulevard',-4450,1700),[-4050,1700]],'alley');
  // Public airport access lies east of runways/hangars and south of the terminal.
  add('airport-terminal-boulevard',[[-2450,4300,8.18],[-1900,4300,8.18],[-1600,4300]],'boulevard');
  add('airport-freight-boulevard',[onRoad('urban-airport-terminal-boulevard',-1900,4300),[-1900,5300,8.18],[-1600,5300],onRoad('urban-airport-terminal-boulevard',-1600,4300)],'boulevard');
  add('airport-service-link',[[-2450,5300,8.18],onRoad('urban-airport-freight-boulevard',-1900,5300)]);
  add('airport-freight-street',[onRoad('urban-airport-freight-boulevard',-1900,4800),onRoad('urban-airport-freight-boulevard',-1600,4800)]);
  add('airport-freight-alley',[onRoad('urban-airport-terminal-boulevard',-1750,4300),onRoad('urban-airport-freight-boulevard',-1750,5300)],'alley');
  // Village at the foot of Chiliad, not a paved road through the protected peak.
  add('chiliad-foothill-boulevard',[ascent[0],[4900,-4950],[4900,-5350],[5300,-5350],[5300,-4550],[4900,-4550],[4900,-4950]],'boulevard');
  add('chiliad-village-street',[onRoad('urban-chiliad-foothill-boulevard',4900,-4950),[5300,-4950]]);
  add('chiliad-village-alley',[onRoad('urban-chiliad-foothill-boulevard',5100,-5350),onRoad('urban-chiliad-foothill-boulevard',5100,-4550)],'alley');
  return plans;
}
