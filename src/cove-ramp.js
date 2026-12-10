/** One local entrance to the ORIGINAL COVE flyover. No atlas/terrain edits. */
export const COVE = Object.freeze({x:100,z:202,length:430,width:14,beamWidth:16,deckY:12.775,baseY:11.35});
export const COVE_RAMP = Object.freeze({x:54,width:12,toeZ:68,crestZ:178,groundY:.18,deckY:COVE.deckY,landing:{minX:42,maxX:66,minZ:178,maxZ:209},railGap:{minX:42,maxX:66,z:194}});
const ease=t=>t*t*(3-2*t);
export const COVE_RAMP_POINTS=Object.freeze(Array.from({length:56},(_,i)=>{
  const t=i/55;return Object.freeze({x:54,z:68+i*2,y:.18+(COVE.deckY-.18)*ease(t)});
}));
/** The profile is piecewise linear, exactly like the visible triangular slab. */
export function coveRampHeight(x,z){
  const r=COVE_RAMP,l=r.landing;
  if(x>=l.minX&&x<=l.maxX&&z>=l.minZ&&z<=l.maxZ)return r.deckY;
  if(Math.abs(x-r.x)>r.width/2||z<r.toeZ||z>r.crestZ)return null;
  const index=Math.min(54,Math.floor((z-r.toeZ)/2)),a=COVE_RAMP_POINTS[index],b=COVE_RAMP_POINTS[index+1];
  return a.y+(b.y-a.y)*(z-a.z)/(b.z-a.z);
}
export function coveSurfaceAt(x,z,hint,base){
  const ramp=coveRampHeight(x,z);
  // A small step-follow window lets wheels attach at the ground toe, but never
  // promotes a lower-street vehicle to a suspended road several metres above.
  // .55m also covers the existing vehicle's 2m forward grade/pitch probe.
  if(ramp!==null&&(!Number.isFinite(hint)||ramp<=hint+.55&&Math.abs(ramp-hint)<.75))base=ramp;
  if(Math.abs(x-COVE.x)<=COVE.length/2&&Math.abs(z-COVE.z)<=COVE.beamWidth/2){
    const y=Math.abs(z-COVE.z)<=COVE.width/2?COVE.deckY:12.65;
    if(!Number.isFinite(hint))base=Math.max(base,y);
    else if(y<=hint+.22&&Math.abs(y-hint)<Math.abs(base-hint))base=y;
  }
  return base;
}
export const COVE_RAIL_SPANS=Object.freeze([
  {minX:-115,maxX:42,z:194},{minX:66,maxX:315,z:194},{minX:-115,maxX:315,z:210}
]);
export const COVE_SOLIDS=Object.freeze([
  // Includes the asphalt cap: no invisible 12.65 floor beneath a 12.775 road.
  {x:100,z:202,w:430,d:16,y:11.35,h:1.3,type:'cove-soffit'},
  {x:100,z:202,w:430,d:14,y:12.65,h:.125,type:'cove-asphalt-cap'},
  ...COVE_RAIL_SPANS.map(s=>({x:(s.minX+s.maxX)/2,z:s.z,w:s.maxX-s.minX,d:.5,y:12.675,h:1.325,type:'cove-rail'})),
  ...[-115,315].map(x=>({x,z:202,w:.5,d:16,y:12.675,h:1.325,type:'cove-end-barrier'})),
  {x:54,z:187,w:24,d:18,y:12.325,h:.45,type:'cove-landing-soffit'},
  ...COVE_RAMP_POINTS.slice(0,16).filter(a=>a.y>.78).map(a=>({x:54,z:a.z+1,w:12,d:2,y:.18,h:a.y-.63,type:'cove-toe-fill'})),
  // Each shallow conservative soffit rectangle lies wholly inside its visible
  // sloping slab. Unlike a tall AABB it cannot snag an uphill car's front axle.
  ...COVE_RAMP_POINTS.slice(0,-1).flatMap((a,i)=>{
    const b=COVE_RAMP_POINTS[i+1];return [
      {x:54,z:(a.z+b.z)/2,w:12,d:2,y:a.y-.45,h:.02,type:'cove-ramp-soffit'},
      ...[-1,1].map(side=>({x:54+side*6.25,z:(a.z+b.z)/2,w:.5,d:2,y:a.y,h:1.15+b.y-a.y,type:'cove-ramp-rail'}))
    ];
  }),
  ...[-1,1].map(side=>({x:54+side*12.25,z:186,w:.5,d:16,y:12.775,h:1.15,type:'cove-landing-rail'}))
]);
