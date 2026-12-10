// Construct only ordinary roads exposed by a lower road's cut envelope.
// Coordinates and asphalt tops remain owned by the existing road ribbons.
const excluded = r => /bridge|pier|tunnel|elevated|highway|ramp|runway/.test(r.kind || '') || /^legacy-/.test(r.route || '');
export const SPAN_DEPTH = 1.8;
export const SHOULDER = 32;
const core = (x,z,pad=0) => Math.abs(x)<720+pad && Math.abs(z)<720+pad;
export function roadProjection(r,x,z) {
  const dx=r.bx-r.ax,dz=r.bz-r.az,t=Math.max(0,Math.min(1,((x-r.ax)*dx+(z-r.az)*dz)/(dx*dx+dz*dz)));
  return {distance:Math.hypot(x-r.ax-dx*t,z-r.az-dz*t),y:r.ay+(r.by-r.ay)*t};
}
export function planGradeSpans(r,nearby,ground) {
  if(excluded(r))return [];
  const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz),half=(r.width||12)/2;
  if(!len)return [];
  const lower=nearby.filter(s=>s!==r&&s.route!==r.route&&!/tunnel|pier/.test(s.kind||'')&&Math.min(s.ay,s.by)<Math.max(r.ay,r.by)-7);
  if(!lower.length)return [];
  const count=Math.ceil(len/4),ranges=[];
  for(let i=0;i<count;i++){
    const t=(i+.5)/count,x=r.ax+dx*t,z=r.az+dz*t,y=r.ay+(r.by-r.ay)*t;
    if(core(x,z,half))continue;
    const cut=lower.some(s=>{const p=roadProjection(s,x,z);return y-p.y>=7&&p.distance<=(s.width||12)/2+SHOULDER+half;});
    if(!cut)continue;
    const exposed=[-half,0,half].some(side=>y-ground(x+dz/len*side,z-dx/len*side)>3);
    if(!exposed)continue;
    const a=Math.max(0,i/count-12/len),b=Math.min(1,(i+1)/count+12/len),last=ranges.at(-1);
    if(last&&a<=last[1])last[1]=b;else ranges.push([a,b]);
  }
  return ranges;
}
// Split the actual mitered ribbon, not an approximate centerline box.
export function splitSpanPolygon(poly,r,ranges) {
  const dx=r.bx-r.ax,dz=r.bz-r.az,l2=dx*dx+dz*dz;
  const along=p=>((p[0]-r.ax)*dx+(p[2]-r.az)*dz)/l2;
  const clip=(points,t,keepAbove)=>{
    const out=[];
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length],u=along(a)-t,v=along(b)-t;
      if(keepAbove?u>=0:u<=0)out.push(a);
      if(u*v<0){const f=u/(u-v);out.push(a.map((n,j)=>n+(b[j]-n)*f));}
    }return out;
  };
  const result=[];let cursor=-Infinity;
  for(const [a,b] of ranges){
    const before=clip(clip(poly,cursor,true),a,false);if(before.length>=3)result.push({poly:before,span:false});
    const inside=clip(clip(poly,a,true),b,false);if(inside.length>=3)result.push({poly:inside,span:true});cursor=b;
  }
  const after=cursor===-Infinity?poly:clip(poly,cursor,true);if(after.length>=3)result.push({poly:after,span:false});
  return result;
}
export function safeSpanFooting(r,x,z,y,size,nearby,ground,isWater=()=>false,edgeReturn=false) {
  if(core(x,z,size)||isWater(x,z))return null;
  const pad=Math.SQRT2*size/2;
  // Capsule distance includes lower-route endpoints, pavement and all shoulders.
  if(nearby.some(s=>s!==r&&s.route!==r.route&&roadProjection(s,x,z).y<y-5&&roadProjection(s,x,z).distance<=(s.width||12)/2+SHOULDER+pad))return null;
  const samples=[ground(x,z),...[-1,1].flatMap(a=>[-1,1].map(b=>ground(x+a*size/2,z+b*size/2)))];
  if(samples.some(v=>!Number.isFinite(v))||Math.max(...samples)-Math.min(...samples)>2.5)return null;
  const base=Math.min(...samples)-.2,top=y+(edgeReturn?.9:-SPAN_DEPTH);
  if(top-Math.max(...samples)<.5)return null;
  return {x,z,w:size,d:size,y:base,h:top-base};
}
