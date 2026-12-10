import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeMotion} from '../src/motion.js';

const wall={x:20,z:35,w:14,d:12,y:0,h:9,roadsideBuilding:true};
const oldWall={x:60,z:35,w:14,d:12,y:0,h:9};
function setup(){
  const world={bounds:25000,solids:[],onWater:()=>false,groundAt:()=>.18,surfaceAt:()=>.18,ensureAt(){},querySolids:()=>[wall,oldWall]};
  const g={pos:new T.Vector3(),hp:100,hero:0};return {g,m:makeMotion(new T.Scene(),new T.PerspectiveCamera(60,1,.1,5000),world,g)};
}
function outside(p,s,r){return Math.abs(p.x-s.x)>=s.w/2+r||Math.abs(p.z-s.z)>=s.d/2+r;}

test('A grounded legacy player in a new storefront returns to nearby clear ground without resetting the save',()=>{
  const {g,m}=setup(),save=m.state();save.heroes[0].pos=[20,.18,35];save.heroes[0].vehicle=null;save.radio=2;
  assert.ok(m.restore(save,'1.3.3'));assert.equal(g.pos.y,.18);assert.ok(outside(g.pos,wall,.4));assert.ok(g.pos.distanceTo(new T.Vector3(20,.18,35))<20);assert.equal(m.state().radio,2);
  for(const pos of [[10,.18,22],[60,.18,35],[20,24,35]]){save.heroes[0].pos=pos;assert.ok(m.restore(save,'1.3.3'));assert.deepEqual(g.pos.toArray(),pos);}
});

test('An owned car retains ownership, custom paint, hull and nitro when the parked ground lot becomes a new building',()=>{
  const {g,m}=setup(),save=m.state(),c=save.vehicles.find(v=>v.id==='v0');Object.assign(c,{pos:[20,.18,35],ai:false,paint:'#62aabb',hull:71,nitro:true});Object.assign(save.heroes[0],{pos:c.pos,vehicle:c.id});
  assert.ok(m.restore(save,'1.3.3'));assert.ok(outside(g.pos,wall,1.25));assert.deepEqual(g.vehicle.pos.toArray(),g.pos.toArray());assert.equal(g.vehicle.id,c.id);assert.equal(g.vehicle.paint,c.paint);assert.equal(g.vehicle.nitro,true);assert.equal(g.vehicle.hull,71);
  const resaved=m.state(),position=g.pos.toArray();assert.ok(m.restore(resaved,'1.3.4'));assert.deepEqual(g.pos.toArray(),position);
});
