/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {act, modelActions, newGame, view} from '../src/engine.mjs';

function atWhaleTurn(position, compass) {
  const state = newGame({inviteWhale:true, botCount:0},1);
  state.current = 1;
  Object.assign(state.players[1], {position, inventory:{compass}});
  return state;
}

function checkNotes(desk) {
  const original = structuredClone(desk);
  const spec = modelActions(desk, {seat:1});
  assert.equal(spec.parameter,'购地心愿');
  assert.deepEqual(spec.variants.map(item => item.id),desk.actions.filter(item => item.id.includes('@')).map(item => item.id));
  for (const {id,base,value,label} of spec.variants) {
    assert.ok(desk.actions.some(item => item.id === base),id);
    assert.equal(id,base + '@' + value);
    assert.equal(label,value === 'clear' ? '放下心愿' : '想买' + desk.board[Number(value)].name);
  }
  assert.deepEqual(desk,original);
  return spec.variants;
}

test('普通骰和各个遥控步数分别列出可附的心愿，店名、岔路与价格仍可核对', () => {
  const state = atWhaleTurn(6,1);
  Object.assign(state.players[1],{cash:154, purchaseTarget:13});
  const desk = view(state);
  const notes = checkNotes(desk);
  const options = base => notes.filter(note => note.base === base).map(note => note.value);
  assert.ok(options('roll').includes('clear'));
  assert.ok(!options('roll').includes('13'),'沿用原目标只需选择基础动作');
  assert.ok(options('roll').includes('16'));
  assert.ok(options('use-compass-2').includes('16'));
  assert.ok(!options('use-compass-1').includes('16'));
  const quoted = desk.actions.find(action => action.id === 'use-compass-2@16');
  assert.match(quoted.label,/渡船.*灯影茶馆.*余21/);
  assert.equal(act(state,quoted.id).state.players[1].purchaseTarget,16);
  assert.equal(modelActions(desk,{seat:0}),null);
  assert.equal(modelActions({...desk,finished:true},{seat:1}),null);
  assert.equal(modelActions({...desk,actions:desk.actions.filter(action => !action.id.includes('@'))},{seat:1}),null);
});

test('离开集市可选择任意可记的店，当场放弃买店只提供原动作允许的心愿', () => {
  const deskAt = (position,phase,shop) => {
    const state = atWhaleTurn(position,0);
    state.phase = phase;
    state.players[1].purchaseTarget = 13;
    if (shop) state.shops[position] = shop;
    return view(state);
  };
  const market = checkNotes(deskAt(6,'market'));
  assert.ok(market.length > 1 && market.every(note => note.base === 'pass'));
  assert.ok(market.some(note => note.value === 'clear'));
  assert.deepEqual(checkNotes(deskAt(2,'buy')).map(note => note.id),['pass@2']);
  assert.deepEqual(checkNotes(deskAt(13,'buyout',{owner:0,level:1})).map(note => note.id),['pass@clear']);
});
