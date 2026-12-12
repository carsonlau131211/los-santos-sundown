import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeAction} from '../src/action.js';
import {makeMotion} from '../src/motion.js';
import {makeShopInteriors} from '../src/shop-interiors.js';
import {SHOP_SITES} from '../src/shop-layout.js';

function world() { return {bounds:25000,solids:[],groundAt:()=>.18,surfaceAt:()=>.18,onWater:()=>false,ensureAt(){},querySolids:()=>[]}; }
function player() { return {pos:new T.Vector3(0,.18,24),hero:0,hp:100,weapon:1,ammo:[0,96,150,150,20,6],vehicle:null,skill:0,cash:50000,addCash(n){this.cash+=n;},notify(){},sfx(){}}; }
function atRegister(g,s) { g.shopInterior=s.id;g.pos.set(s.origin.x,s.origin.y,s.origin.z+s.register.z+1.2); }

test('Register rewards are integers $2000–$5000, raise two stars, and never alter bank mission or double-pay',()=>{
  const scene=new T.Scene(),g=player(),a=makeAction(scene,world(),g),site=SHOP_SITES[0];
  a.restore({mission:'vault',hacks:2,clock:123,stars:0});atRegister(g,site);
  const money=g.cash,old=a.state();assert.equal(a.robRegister(site.id),true);const state=a.state();
  assert.equal(state.stars,2);assert.equal(state.mission,old.mission);assert.equal(state.hacks,old.hacks);assert.equal(state.paid,old.paid);
  const gain=g.cash-money;assert.ok(Number.isInteger(gain)&&gain>=2000&&gain<=5000);assert.equal(state.shopRobberies[site.id].amount,gain);
  for(let i=0;i<10;i++)assert.equal(a.robRegister(site.id),true);assert.equal(g.cash,money+gain);
  a.restore(state);assert.equal(a.robRegister(site.id),true);assert.equal(g.cash,money+gain);assert.equal(a.state().shopRobberies[site.id].count,1);
  assert.ok(a.shopRobberyInfo(site.id).remaining>599);
  a.restore({...state,clock:state.clock+600});assert.equal(a.robRegister(site.id),true);assert.ok(g.cash>=money+gain+2000);assert.equal(a.state().shopRobberies[site.id].count,2);
});

test('Stores have independent persistent registers; higher wanted stars, invalid IDs and distant/vehicle use are protected',()=>{
  const g=player(),a=makeAction(new T.Scene(),world(),g);a.restore({mission:'done',paid:true,stars:5,heat:40,clock:50});
  for(const s of SHOP_SITES){atRegister(g,s);assert.equal(a.robRegister(s.id),true);assert.equal(a.state().stars,5);}
  const money=g.cash;assert.equal(a.state().mission,'done');assert.equal(Object.keys(a.state().shopRobberies).length,2);
  assert.equal(a.robRegister('unknown'),false);g.vehicle={};assert.equal(a.robRegister(g.shopInterior),false);g.vehicle=null;g.hp=0;assert.equal(a.robRegister(g.shopInterior),false);g.hp=100;
  g.pos.x+=10;assert.equal(a.robRegister(g.shopInterior),false);g.pos.x-=10;g.pos.y=0;assert.equal(a.robRegister(g.shopInterior),false);assert.equal(g.cash,money);
  a.restore({mission:'ready',stars:0,clock:0});assert.deepEqual(a.state().shopRobberies,{});assert.equal(a.state().stars,0);
  a.restore({clock:10,shopRobberies:{'lark-bakery':{readyAt:Infinity,amount:4000,count:1},'cove-mart':{readyAt:1e12,amount:999999,count:10000000}}});
  assert.equal(a.state().shopRobberies['lark-bakery'],undefined);assert.deepEqual(a.state().shopRobberies['cove-mart'],{readyAt:610,amount:5000,count:1000000});
});

test('Real motion walks in a bounded room, stops at its counter, and saves a safe exterior v1 fallback without mutating car state',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(64,1,.24,35000),w=world(),g=player(),m=makeMotion(scene,camera,w,g);
  const action={shopRobberyInfo:()=>({remaining:0}),robRegister(){return true;}};
  const shops=makeShopInteriors(scene,w,g,m,action),site=SHOP_SITES[0];
  const before=m.state();m.placeOnFoot(new T.Vector3(site.exterior.x,site.exterior.y,site.exterior.z),Math.PI/2);
  assert.equal(shops.interact(),true);assert.equal(g.shopInterior,site.id);assert.equal(g.pos.y,site.origin.y);assert.equal(m.nearVehicle(),null);
  for(let i=0;i<180;i++)m.update(1/60,1/60,i/60,{z:1});
  assert.ok(g.pos.z<site.origin.z-1);assert.ok(g.pos.z>site.origin.z-2.5);assert.equal(g.pos.y,site.origin.y);assert.ok(camera.position.distanceTo(g.pos)<1.5);
  const actual=m.state(),saved=shops.exteriorMotionState(actual),location=shops.state();
  assert.deepEqual(saved.pos,[site.exterior.x,site.exterior.y,site.exterior.z]);assert.deepEqual(saved.heroes[0].pos,saved.pos);assert.equal(actual.pos[1],site.origin.y);assert.equal(g.pos.y,site.origin.y);
  for(const v of before.vehicles.filter(v=>!v.ai)){const now=saved.vehicles.find(n=>n.id===v.id);for(const f of ['paint','nitro','hull','type'])assert.equal(now[f],v[f]);}
  shops.clear();assert.equal(m.restore(saved,'1.3.5'),true);assert.equal(shops.restore(location),true);assert.ok(g.pos.distanceTo(new T.Vector3(...actual.pos))<.001);
  assert.equal(shops.exit(),true);assert.equal(g.shopInterior,null);assert.deepEqual(g.pos.toArray(),saved.pos);
  assert.equal(shops.restore(undefined),false);assert.equal(shops.restore({version:1,location:{...location.location,pos:[Infinity,0,0]}}),false);
  assert.equal(shops.restore({version:1,location:{...location.location,hero:1}}),false);assert.equal(shops.restore({version:1,location:{...location.location,pos:[0,0,-2.6]}}),false);
  const query=w.querySolids,surface=w.surfaceAt;shops.dispose();assert.notEqual(w.querySolids,query);assert.notEqual(w.surfaceAt,surface);
});
