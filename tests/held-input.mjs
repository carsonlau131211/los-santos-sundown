import test from 'node:test';
import assert from 'node:assert/strict';
import {makeHeldInput} from '../src/held-input.js';

test('keyDown adds a keyboard key to the supplied union set',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.keyDown('Shift');
  assert.deepEqual([...keys],['Shift']);
});

test('keyUp removes a key only after its keyboard hold ends',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.keyDown('Shift');
  input.keyUp('Shift');
  assert.deepEqual([...keys],[]);
});

test('two pointers holding the same key keep it held when one releases',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  assert.equal(input.press(1,'ArrowUp'),true);
  assert.equal(input.press(2,'ArrowUp'),true);
  input.release(1);
  assert.deepEqual([...keys],['ArrowUp']);
  input.release(2);
  assert.deepEqual([...keys],[]);
});

test('two fire pointers keep firing after either one releases',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press('left','fire');
  input.press('right','fire');
  assert.equal(input.firing,true);
  input.release('left');
  assert.equal(input.firing,true);
  input.release('right');
  assert.equal(input.firing,false);
});

test('fire is excluded from the keyboard and pointer key union',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press(1,'fire');
  assert.deepEqual([...keys],[]);
  assert.equal(input.firing,true);
  input.release(1);
  assert.deepEqual([...keys],[]);
});

test('keyboard Shift and touch Shift are independent and releasing either retains Shift',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.keyDown('Shift');
  input.press(7,'Shift');
  input.keyUp('Shift');
  assert.deepEqual([...keys],['Shift']);
  input.release(7);
  assert.deepEqual([...keys],[]);
});

test('releasing touch Shift first retains the keyboard Shift hold',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.keyDown('Shift');
  input.press(7,'Shift');
  input.release(7);
  assert.deepEqual([...keys],['Shift']);
  input.keyUp('Shift');
  assert.deepEqual([...keys],[]);
});

test('different ordinary keys are isolated from each other',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press(1,'ArrowLeft');
  input.press(2,'ArrowRight');
  input.release(1);
  assert.deepEqual([...keys],['ArrowRight']);
  input.release(2);
  assert.deepEqual([...keys],[]);
});

test('ordinary keys and fire are isolated from each other',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press(1,'ArrowLeft');
  input.press(2,'fire');
  input.release(1);
  assert.equal(input.firing,true);
  assert.deepEqual([...keys],[]);
  input.release(2);
  assert.equal(input.firing,false);
});

test('duplicate pointer ids return false and do not overwrite their original key',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  assert.equal(input.press(3,'ArrowUp'),true);
  assert.equal(input.press(3,'ArrowDown'),false);
  assert.deepEqual([...keys],['ArrowUp']);
  input.release(3);
  assert.deepEqual([...keys],[]);
});

test('unknown release returns false and does not affect held state',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press(4,'ArrowUp');
  assert.equal(input.release(99),false);
  assert.deepEqual([...keys],['ArrowUp']);
  assert.equal(input.firing,false);
});

test('clear stops keyboard, ordinary pointer, and fire holds',()=>{
  const keys=new Set(['preexisting']),input=makeHeldInput(keys);
  input.keyDown('Shift');
  input.press(1,'ArrowUp');
  input.press(2,'fire');
  input.clear();
  assert.deepEqual([...keys],[]);
  assert.equal(input.firing,false);
  assert.equal(input.release(1),false);
  assert.equal(input.release(2),false);
});

test('clear permits previously occupied pointer ids to be reused',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press(5,'ArrowLeft');
  input.clear();
  assert.equal(input.press(5,'ArrowRight'),true);
  assert.deepEqual([...keys],['ArrowRight']);
  input.release(5);
  assert.deepEqual([...keys],[]);
});

test('pointers can be released in any order without losing remaining keys',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.press('a','ArrowUp');
  input.press('b','ArrowDown');
  input.press('c','ArrowUp');
  input.release('b');
  assert.deepEqual([...keys],['ArrowUp']);
  input.release('c');
  assert.deepEqual([...keys],['ArrowUp']);
  input.release('a');
  assert.deepEqual([...keys],[]);
});

test('mixed keyboard and pointer holds preserve the union through arbitrary releases',()=>{
  const keys=new Set(),input=makeHeldInput(keys);
  input.keyDown('Shift');
  input.press(1,'ArrowLeft');
  input.press(2,'fire');
  input.press(3,'Shift');
  input.release(2);
  assert.equal(input.firing,false);
  assert.deepEqual([...keys],['Shift','ArrowLeft']);
  input.keyUp('Shift');
  assert.deepEqual([...keys],['Shift','ArrowLeft']);
  input.release(3);
  assert.deepEqual([...keys],['ArrowLeft']);
  input.release(1);
  assert.deepEqual([...keys],[]);
});
