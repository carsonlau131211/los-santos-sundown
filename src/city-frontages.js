// Hand-authored additions to Palm Coast. No RNG: legacy scenery retains its sequence.
// XZ envelopes include the furthest awning/balcony projection, not only the wall.
export const CITY_LOTS = Object.freeze([
  Object.freeze({id:'lark-bakery',name:'LARK BAKERY',x:-16,z:39,w:12,d:7,h:8.4,face:'east',color:'cream',accent:'teal'}),
  Object.freeze({id:'coral-court',name:'CORAL COURT',x:-27,z:180,w:26,d:16,h:12.8,face:'east',color:'pink',accent:'red'}),
  Object.freeze({id:'side-b-records',name:'SIDE B',x:-27,z:-183,w:18,d:16,h:9.2,face:'east',color:'terracotta',accent:'teal'}),
  Object.freeze({id:'juniper-rooms',name:'JUNIPER',x:-81,z:180,w:26,d:16,h:15.2,face:'north',color:'mint',accent:'metal'})
]);
export const CITY_REFRONTS = Object.freeze([
  Object.freeze({id:'sunup-diner',name:'SUNUP DINER',x:-27,z:-12.5,width:28,height:17.31535869280077,face:'south',accent:'red',subtitle:'COFFEE + PIE',balconies:true}),
  Object.freeze({id:'sunup-corner',name:'SUNUP',x:-12,z:-27,width:25,height:17.31535869280077,face:'east',accent:'red',subtitle:'DINER',balconies:false}),
  Object.freeze({id:'paper-moon',name:'PAPER MOON',x:-35,z:41.5,width:15,height:22.22334015246922,face:'south',accent:'teal',subtitle:'BOOKS',balconies:true}),
  Object.freeze({id:'tide-tailor',name:'TIDE TAILOR',x:73,z:41.5,width:15,height:19.80940278401381,face:'south',accent:'metal',subtitle:'ALTERATIONS',balconies:true})
]);

export function makeCityFrontages({box,add,font}) {
  const solids=[],properties=[],signs=[],entrances=[],parts=[];
  let owner=null;
  // All visible pieces still use the core's material/geometry instance batches.
  function piece(material,x,y,z,w,h,d,shadow=true) {
    box(material,x,y,z,w,h,d,shadow);
    parts.push({property:owner,material,x,y,z,w,h,d});
  }
  function volume(id,type,x,y,z,w,h,d) {
    const s={id:`city/${owner}/${id}`,property:owner,type,roadsideBuilding:true,x,y,z,w,h,d};
    solids.push(s);return s;
  }
  const frame=(x,z,face)=>({x,z,nx:face==='east'?1:face==='west'?-1:0,nz:face==='south'?1:face==='north'?-1:0,
    ux:face==='south'?1:face==='north'?-1:0,uz:face==='east'?-1:face==='west'?1:0,face});
  function panel(f,material,u,y,v,w,h,d,shadow=true) {
    piece(material,f.x+u*f.ux+v*f.nx,y,f.z+u*f.uz+v*f.nz,f.ux?w:d,h,f.uz?w:d,shadow);
  }
  function attachedSolid(f,id,type,u,y,v,w,h,d) {
    volume(id,type,f.x+u*f.ux+v*f.nx,y,f.z+u*f.uz+v*f.nz,f.ux?w:d,h,f.uz?w:d);
  }
  // Four genuine facing directions, unlike mirrored text on an east-facing wall.
  function lettering(f,label,u,y,v,height,material='white') {
    const cell=height/7,width=label.length*cell*6-cell;
    for(let k=0;k<label.length;k++){
      const glyph=font[label[k]];if(!glyph)continue;
      for(let row=0;row<7;row++)for(let col=0;col<5;){
        if(glyph[row][col]!=='1'){col++;continue;}
        const start=col;while(col<5&&glyph[row][col]==='1')col++;
        panel(f,material,u-width/2+(k*6+(start+col)/2)*cell,y+height/2-(row+.5)*cell,v,(col-start)*cell*.92,cell*.83,.055,false);
      }
    }
    signs.push({property:owner,label,x:f.x+u*f.ux+v*f.nx,y,z:f.z+u*f.uz+v*f.nz,height,width,face:f.face,right:{x:f.ux,z:f.uz}});
  }
  function placard(f,label,u,y,v,w,h,accent) {
    panel(f,'cream',u,y,v,w+.22,h+.22,.16);
    panel(f,accent,u,y,v+.1,w,h,.1);
    lettering(f,label,u,y,v+.17,Math.min(h*.64,w/(label.length*.86)));
  }
  function window(f,u,y,w=2.2,h=2.1,warm=false) {
    panel(f,'cream',u,y,.12,w+.28,h+.3,.2);
    panel(f,warm?'window':'glass',u,y,.24,w,h,.06,false);
    panel(f,'metal',u,y,.29,.07,h,.07,false);
    panel(f,'cream',u,y-h/2-.15,.3,w+.5,.16,.5);
  }
  function balcony(f,u,y,w) {
    panel(f,'cream',u,y,.7,w,.2,1.5);
    attachedSolid(f,`balcony-${y}-${u}`,'city-balcony',u,y-.1,.7,w,.2,1.5);
    panel(f,'metal',u,y+.94,1.38,w,.08,.08);
    panel(f,'metal',u,y+.47,1.38,w,.06,.06);
    for(let a=-w/2;a<=w/2+.01;a+=.5)panel(f,'metal',u+a,y+.48,1.38,.045,.94,.045);
    for(const side of [-1,1])panel(f,'metal',u+side*w/2,y+.48,.72,.05,.94,1.4);
    panel(f,'terracotta',u+w*.26,y+.24,1.06,.65,.28,.4);
    panel(f,'leaf',u+w*.26,y+.48,1.06,.75,.34,.48);
  }
  function storefront(f,{width,height,accent,name,subtitle,balconies=false,projection=1.25,door=0}) {
    const usable=width-1.1,aw=usable/3;
    // Separate display bays with transoms, kick plates and an actual street door.
    panel(f,accent,0,2.05,.12,usable,3.5,.16);
    for(let i=0;i<3;i++) {
      const u=(i-1)*aw;
      panel(f,'cream',u,2.06,.23,aw-.17,3.24,.15);
      panel(f,'glass',u,2.2,.34,aw-.4,2.66,.06,false);
      panel(f,'cream',u,2.95,.39,aw-.38,.065,.08);
      panel(f,accent,u,.61,.38,aw-.3,.4,.08);
    }
    const doorU=Math.max(-usable/2+1.15,Math.min(usable/2-1.15,door));
    panel(f,'metal',doorU,1.66,.46,1.64,3.05,.13);
    panel(f,'glass',doorU,1.72,.55,1.38,2.68,.05,false);
    panel(f,'yellow',doorU+.46,1.56,.61,.09,.38,.09);
    panel(f,'cream',doorU,.21,.48,1.84,.1,.86);
    lettering(f,'OPEN',doorU,2.48,.63,.29,'window');
    entrances.push({property:owner,x:f.x+doorU*f.ux+.55*f.nx,z:f.z+doorU*f.uz+.55*f.nz,face:f.face,kind:'street-facing glazed door'});
    placard(f,name,0,5.1,.26,usable,1.72,accent);
    if(subtitle)lettering(f,subtitle,0,3.96,.35,Math.min(.49,usable/(subtitle.length*.94)),'cream');
    // Period striped canvas: broad canopy, hanging scalloped valance, visible brackets.
    panel(f,accent,0,3.6,projection/2,usable,.17,projection);
    const stripes=Math.max(8,Math.floor(usable/.64));
    for(let i=0;i<stripes;i++) {
      const u=-usable/2+(i+.5)*usable/stripes;
      panel(f,i%2?'cream':accent,u,3.7,projection/2,usable/stripes-.02,.06,projection);
      panel(f,i%2?'cream':accent,u,3.43,projection-.05,usable/stripes-.02,.34,.12);
    }
    attachedSolid(f,'awning','city-awning',0,3.26,projection/2,usable,.48,projection+.12);
    for(const u of [-usable/2+.2,usable/2-.2])panel(f,'metal',u,3.32,projection/2,.08,.35,projection);
    // Ground projections match collision exactly: nothing invisible seals the sidewalk.
    attachedSolid(f,'door-trim','city-door-trim',doorU,.16,.47,1.84,3.16,.88);
    for(let y=7.5;y<height-1;y+=3.8) {
      const count=Math.max(2,Math.floor(usable/4.4));
      for(let i=0;i<count;i++) {
        const u=(i-(count-1)/2)*usable/count;
        window(f,u,y,Math.min(2.35,usable/count-1),2.15,i%3===0);
        if(balconies&&y<12&&i%2===0)balcony(f,u,y-1.24,Math.min(3.4,usable/count-.4));
      }
      panel(f,'cream',0,y+1.42,.18,usable+.3,.19,.24);
    }
  }

  for(const lot of CITY_LOTS) {
    owner=lot.id;
    const base=.18;
    piece(lot.color,lot.x,base+lot.h/2,lot.z,lot.w,lot.h,lot.d);
    volume('body','city-building',lot.x,base,lot.z,lot.w,lot.h,lot.d);
    // Inset base, stepped cornice and a shallow parapet give each mass a real roof.
    piece(lot.accent,lot.x,.55,lot.z,lot.w,.74,lot.d);
    piece('cream',lot.x,lot.h+.23,lot.z,lot.w+.24,.34,lot.d+.24);
    piece('roof',lot.x,lot.h+.45,lot.z,lot.w-.3,.12,lot.d-.3);
    for(const s of [-1,1]) {
      piece(lot.color,lot.x+s*(lot.w/2-.17),lot.h+.76,lot.z,.34,.6,lot.d);
      piece(lot.color,lot.x,lot.h+.76,lot.z+s*(lot.d/2-.17),lot.w,.6,.34);
    }
    piece('metal',lot.x-lot.w*.2,lot.h+.91,lot.z,2.2,.8,1.6);
    add('cylinder','metal',lot.x+lot.w*.24,lot.h+.85,lot.z-.9,.22,.9,.22);
    const x=lot.x+(lot.face==='east'?lot.w/2:0),z=lot.z+(lot.face==='north'?-lot.d/2:0);
    const f=frame(x,z,lot.face),width=lot.face==='east'?lot.d:lot.w;
    storefront(f,{width,height:lot.h,accent:lot.accent,name:lot.id==='lark-bakery'?'LARK':lot.name,
      subtitle:lot.id==='lark-bakery'?'BAKERY':lot.id==='side-b-records'?'RECORDS':lot.id==='coral-court'?'ROOMS + CAFE':'ROOMS',balconies:lot.id==='coral-court'||lot.id==='juniper-rooms',projection:lot.id==='lark-bakery'?.72:1.25});
    if(lot.id==='lark-bakery')for(const side of [-1,1]) {
      const u=side*(width-1.1)/3;
      panel(f,'window',u,1.28,.4,1.4,.74,.05,false);
      panel(f,'trunk',u,.87,.47,1.5,.13,.12);
      for(const offset of [-.42,0,.42]) {
        panel(f,'yellow',u+offset,1.09,.5,.33,.22,.1);
        panel(f,'cream',u+offset,1.23,.54,.28,.07,.05);
      }
      lettering(f,'FRESH',u,1.78,.47,.25,'cream');
    }
    if(lot.id==='side-b-records')for(const side of [-1,1]) {
      const u=side*(width-1.1)/3;
      panel(f,'window',u,2.1,.4,1.9,1.65,.04,false);
      const x=f.x+u*f.ux+.49*f.nx,z=f.z+u*f.uz+.49*f.nz;
      add('cylinder','metal',x,2.1,z,.67,.07,.67,0,0,Math.PI/2);
      add('cylinder','yellow',x+.055,2.1,z,.19,.04,.19,0,0,Math.PI/2);
      lettering(f,'VINYL',u,1.04,.48,.34,'cream');
    }
    // Side elevations: individually framed windows, back service door and rain pipe.
    for(const side of [-1,1]) {
      const back=frame(lot.x,lot.z+side*lot.d/2,side>0?'south':'north');
      if(back.face===lot.face)continue;
      for(let y=2.6;y<lot.h-1;y+=3.6)for(let u=-lot.w/2+2.5;u<lot.w/2-1;u+=4.3)window(back,u,y,1.7,1.7,(Math.round(u)+Math.round(y))%3===0);
    }
    piece('metal',lot.x-lot.w/2+.25,lot.h/2,lot.z+lot.d/2+.12,.12,lot.h,.12);
    const start=parts.filter(p=>p.property===owner);
    properties.push({...lot,newBuilding:true,parts:start.length});
  }
  for(const facade of CITY_REFRONTS) {
    owner=facade.id;
    storefront(frame(facade.x,facade.z,facade.face),{...facade,projection:facade.id==='sunup-corner'?.65:1.1});
    if(facade.id==='sunup-diner') {
      // The near western apartment masks the middle of this block from spawn.
      // A stacked east-corner marquee lives in the genuinely clear sightline.
      const f=frame(facade.x,facade.z,facade.face);
      placard(f,'SUNUP',10.5,8,.38,6.8,1.8,'red');
      placard(f,'DINER',10.5,6.2,.38,6.8,1.5,'teal');
    }
    properties.push({...facade,newBuilding:false,parts:parts.filter(p=>p.property===owner).length});
  }
  // Stable diagnostic records support scene/radar/regression checks without exposing render objects.
  for(const property of properties) {
    const ps=parts.filter(p=>p.property===property.id);
    property.envelope={minX:Math.min(...ps.map(p=>p.x-p.w/2)),maxX:Math.max(...ps.map(p=>p.x+p.w/2)),
      minZ:Math.min(...ps.map(p=>p.z-p.d/2)),maxZ:Math.max(...ps.map(p=>p.z+p.d/2))};
  }
  return {solids,diagnostics:()=>({properties,signs,entrances,solids,partCount:parts.length,newBuildings:CITY_LOTS.length,refronts:CITY_REFRONTS.length})};
}
