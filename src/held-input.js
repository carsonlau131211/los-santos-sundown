/** Pointer ownership is independent of keyboard ownership; no gameplay state. */
export function makeHeldInput(keys=new Set()){
  const keyboard=new Set(),held=new Map();
  const sync=key=>{if(key==='fire')return;if(keyboard.has(key)||[...held.values()].includes(key))keys.add(key);else keys.delete(key);};
  return {
    keyDown(key){keyboard.add(key);sync(key);},
    keyUp(key){keyboard.delete(key);sync(key);},
    press(id,key){if(held.has(id))return false;held.set(id,key);sync(key);return true;},
    release(id){const key=held.get(id);if(key===undefined)return false;held.delete(id);sync(key);return true;},
    get firing(){return [...held.values()].includes('fire');},
    clear(){keyboard.clear();held.clear();keys.clear();}
  };
}
