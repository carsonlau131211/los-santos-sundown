// Render geometry contracts: the terrain cutter and asphalt use the same triangles.
// No depth bias, global elevation change, or collision-only road substitute.
const EPS=1e-7;
const cross=(a,b,p)=>(b[0]-a[0])*(p[2]-a[2])-(b[2]-a[2])*(p[0]-a[0]);
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
export function splitPolygon(poly,a,b,sign=1) {
  const inside=[],outside=[];
  for(let i=0;i<poly.length;i++) {
    const p=poly[i],q=poly[(i+1)%poly.length],d=cross(a,b,p)*sign,e=cross(a,b,q)*sign;
    if(d>=-EPS)inside.push(p);if(d<=EPS)outside.push(p);
    if(d>EPS&&e< -EPS||d< -EPS&&e>EPS){const v=mix(p,q,d/(d-e));inside.push(v);outside.push(v);}
  }
  return {inside,outside};
}
export function clipToRect(poly,x0,z0,x1,z1) {
  for(const [a,b]of [[[x0,0,z0],[x1,0,z0]],[[x1,0,z0],[x1,0,z1]],[[x1,0,z1],[x0,0,z1]],[[x0,0,z1],[x0,0,z0]]]){
    poly=splitPolygon(poly,a,b).inside;if(poly.length<3)return [];
  }return poly;
}
export function subtractPolygon(poly,cut) {
  const outside=[];let inside=poly;
  const sign=cross(cut[0],cut[1],cut[2])>=0?1:-1;
  for(let i=0;i<cut.length&&inside.length>=3;i++){
    const s=splitPolygon(inside,cut[i],cut[(i+1)%cut.length],sign);
    if(s.outside.length>=3)outside.push(s.outside);inside=s.inside;
  }
  // Extended clip lines may partition a polygon that never touches the cut.
  // Keep its original triangle instead of retaining those artificial fragments.
  let area=0;for(let i=1;i<inside.length-1;i++)area+=Math.abs(cross(inside[0],inside[i],inside[i+1]));
  if(area<EPS)return {outside:poly.length>=3?[poly]:[],inside:[]};
  return {outside,inside};
}
export function triangulate(poly,push) {
  for(let i=1;i<poly.length-1;i++)if(Math.abs(cross(poly[0],poly[i],poly[i+1]))>EPS)push([poly[0],poly[i],poly[i+1]]);
}
const endpointKey=(r,x,y,z)=>`${r.route}/${r.width}/${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
export function makeRoadRibbons(roads) {
  const ends=new Map(),ribbons=new Map();
  for(const r of roads){const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz);if(len<EPS)continue;
    const right=[dz/len,-dx/len];
    for(const [x,y,z]of [[r.ax,r.ay,r.az],[r.bx,r.by,r.bz]]){
      const key=endpointKey(r,x,y,z);if(!ends.has(key))ends.set(key,[]);ends.get(key).push(right);
    }
  }
  for(const r of roads){const len=Math.hypot(r.bx-r.ax,r.bz-r.az);if(len<EPS)continue;
    const right=[(r.bz-r.az)/len,-(r.bx-r.ax)/len],half=r.width/2;
    const section=(x,y,z)=>{
      const peers=ends.get(endpointKey(r,x,y,z)),sum=peers.reduce((v,n)=>{const sign=n[0]*right[0]+n[1]*right[1]>=0?1:-1;v[0]+=n[0]*sign;v[1]+=n[1]*sign;return v;},[0,0]);
      const l=Math.hypot(...sum),nx=sum[0]/l,nz=sum[1]/l,scale=half/Math.max(.5,nx*right[0]+nz*right[1]);
      return [[x+nx*scale,y,z+nz*scale],[x-nx*scale,y,z-nz*scale]];
    };
    const [a,b]=section(r.ax,r.ay,r.az),[d,c]=section(r.bx,r.by,r.bz),poly=[a,b,c,d];
    const triangles=[[a,b,c],[a,c,d]];
    for(const tri of triangles)tri.walls=[[b,c],[d,a]];
    ribbons.set(r,{road:r,poly,triangles,minX:Math.min(...poly.map(p=>p[0])),maxX:Math.max(...poly.map(p=>p[0])),minZ:Math.min(...poly.map(p=>p[2])),maxZ:Math.max(...poly.map(p=>p[2]))});
  }return ribbons;
}
export function triangleHeight(tri,x,z) {
  const [a,b,c]=tri,den=cross(a,b,c),u=((x-a[0])*(c[2]-a[2])-(z-a[2])*(c[0]-a[0]))/den,
    v=((b[0]-a[0])*(z-a[2])-(b[2]-a[2])*(x-a[0]))/den;
  return a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]);
}
// Each road triangle partitions actual terrain triangles; large terrain cells
// cannot interpolate a hill back across the pavement. Only terrain ABOVE the
// road underside is lowered. Bridge/pier/tunnel footprints never enter here.
export function* cutTerrainJob(triangle,cuts,push,clearance=.18) {
  let pieces=[triangle];
  for(const cut of cuts) {
    yield;
    const next=[];
    for(const poly of pieces){const {outside,inside}=subtractPolygon(poly,cut);next.push(...outside);
      if(inside.length>=3){
        const lowered=inside.map(p=>[p[0],Math.min(p[1],triangleHeight(cut,p[0],p[2])-clearance),p[2]]);
        // Retaining faces join the original hillside to the cut cross-section.
        for(let i=0;i<inside.length;i++){const j=(i+1)%inside.length,a=inside[i],b=inside[j],c=lowered[j],d=lowered[i];
          if((a[1]-d[1]>EPS||b[1]-c[1]>EPS)&&(cut.walls||[]).some(([u,v])=>Math.abs(cross(u,v,a))<EPS&&Math.abs(cross(u,v,b))<EPS))push([a,b,c,a,c,d]);
        }
        next.push(lowered);
      }
    }pieces=next;
  }
  for(const poly of pieces)triangulate(poly,push);
}
export function cutTerrainTriangle(...args){const job=cutTerrainJob(...args);while(!job.next().done){};}
