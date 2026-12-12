import * as THREE from 'three';
import { SHOP_SITES } from './shop-layout.js';
import { makeShopInteriorModels } from './shop-interior-models.js';

// Rooms are instanced above their existing footprints, isolated from street AI.
// Exterior buildings, roads, vehicle ownership and the v1 save schema stay intact.
export function makeShopInteriors(scene, world, g, motion, action, {supply=()=>{},onTransition=()=>{}}={}) {
  const models = makeShopInteriorModels(scene);
  let active = null;
  const originalSurface = world.surfaceAt.bind(world), originalQuery = world.querySolids.bind(world);
  const near = (p,r) => Math.hypot(g.pos.x-p.x,g.pos.z-p.z)<=r && Math.abs(g.pos.y-p.y)<.65;
  const worldPoint = (site, p) => new THREE.Vector3(site.origin.x+p.x,site.origin.y+(p.y??0),site.origin.z+p.z);
  const roomContains = (site,x,z,margin=0) => Math.abs(x-site.origin.x)<=site.room.w/2-margin && Math.abs(z-site.origin.z)<=site.room.d/2-margin;
  world.surfaceAt = (x,z,hint) => active && Number.isFinite(hint) && hint>=active.origin.y-.5 && hint<active.origin.y+active.room.h+1 && roomContains(active,x,z)
    ? active.origin.y : originalSurface(x,z,hint);
  world.querySolids = (x,z,r=0) => {
    const exterior = originalQuery(x,z,r);
    if (!active) return exterior;
    return exterior.concat(models.solidsFor(active.id).filter(b=>Math.abs(x-b.x)<=b.w/2+r && Math.abs(z-b.z)<=b.d/2+r));
  };
  function activate(site) { active=site; g.shopInterior=site?.id??null; models.setActive(g.shopInterior); }
  function enter(site,position=worldPoint(site,site.entry),yaw=0,pitch=.035) {
    if (g.vehicle || g.hp<=0 || active) return false;
    activate(site);
    if (!motion.placeOnFoot(position,yaw,pitch)) { activate(null);return false; }
    onTransition();g.sfx?.('door');g.notify?.(`${site.name}　·　WASD 移動，收銀機旁按 F 搶劫，門口按 F 返回街頭。`);
    return true;
  }
  function exit(announce=true) {
    if (!active) return false;
    const site=active;activate(null);
    motion.placeOnFoot(new THREE.Vector3(site.exterior.x,site.exterior.y,site.exterior.z),-Math.PI/2);
    onTransition();g.sfx?.('door');if(announce)g.notify?.(`已離開${site.name}。`);return true;
  }
  function hint() {
    if (active) {
      if (near(worldPoint(active,active.exit),1.4)) return 'F　返回街頭';
      if (near(worldPoint(active,active.register),active.registerReach)) {
        const left=action.shopRobberyInfo(active.id).remaining;
        return left>0?`收銀機已清空　·　補款倒數 ${Math.ceil(left)} 秒`:'F　搶劫收銀機　·　$2,000–$5,000／2 星通緝';
      }
      if (active.id==='cove-mart' && near(worldPoint(active,{x:-3,z:0}),1.6)) return 'F　彈藥補給';
      return `${active.name}　·　WASD 移動；收銀機與門口按 F 互動`;
    }
    if (g.vehicle || g.hp<=0) return '';
    const site=SHOP_SITES.find(s=>near(s.exterior,2));return site?`F　進入${site.name}`:'';
  }
  function interact() {
    if (active) {
      if (g.hp<=0 || g.vehicle) return true;
      if (near(worldPoint(active,active.exit),1.4)) exit();
      else if (near(worldPoint(active,active.register),active.registerReach)) action.robRegister(active.id);
      else if (active.id==='cove-mart' && near(worldPoint(active,{x:-3,z:0}),1.6)) supply();
      else g.notify?.('靠近收銀機按 F，或回到門口按 F 離開。');
      g.save?.();return true;
    }
    if (g.vehicle || g.hp<=0) return false;
    const site=SHOP_SITES.find(s=>near(s.exterior,2));if(!site)return false;
    enter(site);g.save?.();return true;
  }
  function state() {
    if (!active) return {version:1,location:null};
    const h=motion.state();
    return {version:1,location:{id:active.id,hero:g.hero,pos:[g.pos.x-active.origin.x,g.pos.y-active.origin.y,g.pos.z-active.origin.z],yaw:h.yaw,pitch:h.pitch}};
  }
  function exteriorMotionState(data) {
    if (!active) return data;
    // Older releases know only motion.pos/heroes. Give them a safe real doorstep,
    // not the private room's height. The optional location resumes here on new builds.
    const pos=[active.exterior.x,active.exterior.y,active.exterior.z],heading=-Math.PI/2;
    return {...data,pos:[...pos],yaw:heading,pitch:.035,vehicle:null,speed:0,
      heroes:data.heroes.map((h,i)=>i===g.hero?{...h,pos:[...pos],yaw:heading,pitch:.035,vehicle:null,vel:[0,0,0],parachute:false,falling:0}:h)};
  }
  function restore(data) {
    const loc=data?.version===1?data.location:null;
    if (!loc || loc.hero!==g.hero || g.vehicle || g.hp<=0 || !Array.isArray(loc.pos) || loc.pos.length!==3 || !loc.pos.every(Number.isFinite)) return false;
    const site=SHOP_SITES.find(s=>s.id===loc.id);if(!site)return false;
    const pos=worldPoint(site,{x:loc.pos[0],y:loc.pos[1],z:loc.pos[2]});
    if (!roomContains(site,pos.x,pos.z,.4) || pos.y<site.origin.y || pos.y+1.85>site.origin.y+site.room.h) return false;
    const blocked=models.solidsFor(site.id).some(b=>pos.y+1.85>b.y+.025 && pos.y<b.y+b.h-.025 && Math.abs(pos.x-b.x)<b.w/2+.37 && Math.abs(pos.z-b.z)<b.d/2+.37);
    if (blocked) return false;
    return enter(site,pos,Number.isFinite(loc.yaw)?loc.yaw:0,Number.isFinite(loc.pitch)?loc.pitch:.035);
  }
  function info() {
    return {active:active?.id??null,position:g.pos.toArray(),sites:SHOP_SITES,register:active?action.shopRobberyInfo(active.id):null,models:models.diagnostics()};
  }
  return {interact,hint,state,exteriorMotionState,restore,exit,info,clear:()=>activate(null),dispose(){activate(null);world.surfaceAt=originalSurface;world.querySolids=originalQuery;models.dispose();}};
}
