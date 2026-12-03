/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, modelView, newGame, view } from '../src/engine.mjs';
import { rollDice } from '../src/forge/rules.mjs';

function whaleAt(position, cash, round = 1) {
  const state = newGame({inviteWhale:true,botCount:1}, 1);
  state.current = 1;
  state.round = round;
  Object.assign(state.players[1], {position,cash});
  state.shops[1] = {owner:0,level:1};
  state.shops[5] = {owner:1,level:2};
  return state;
}

function allFaces() {
  const pairs = new Map();
  for (let seed = 0; seed < 10000 && pairs.size < 36; seed++) {
    pairs.set(rollDice(seed).dice.join(','), seed);
  }
  assert.equal(pairs.size,36);
  return pairs;
}

function tallyActual(state, action, seeds) {
  const desk = view(state), counts = Array(9).fill(0);
  for (const [faces,seed] of seeds) {
    const after = act({...state,seed}, action).state;
    const frame = after.trail.at(-1);
    assert.equal(frame.move.dice.join(','),faces);
    const tile = desk.board[after.lastLanding];
    if (after.phase === 'route') counts[7]++;
    else if (tile.kind === 'shop') {
      if (tile.owner === null) counts[after.phase === 'buy' ? 0 : 1]++;
      else counts[tile.owner === state.current ? 3 : 2]++;
    } else counts[{event:4,market:5,pier:6}[tile.kind]]++;
    if (frame.cashSteps?.some(entry => entry.step > 0 && entry.delta > 0)) counts[8]++;
  }
  return counts;
}

test('骰面速查的每一类都与实掷全部36种等可能骰面相符', () => {
  const pairs = allFaces();
  for (const state of [whaleAt(0,320), whaleAt(6,34), whaleAt(23,26), whaleAt(14,20,2), whaleAt(23,1)]) {
    const desk = view(state), preview = modelView(desk).骰面速查;
    assert.deepEqual(preview.普通36,tallyActual(state,'roll',pairs));
    assert.deepEqual(Object.keys(preview), ['列','普通36','遥控1至6']);
    for (let step = 1; step <= 6; step++) {
      const after = act(state,'use-compass-' + step).state;
      assert.equal(preview.遥控1至6[step - 1],after.phase === 'route' ? '岔' + after.lastLanding : after.lastLanding);
    }
    assert.deepEqual(preview,modelView(view({...state,seed:3456})).骰面速查,'不读下一次实际骰点');
  }
});

test('岔口余步与船费精确处理，经过码头的营业款可用于本次判定', () => {
  const beforeFork = modelView(view(whaleAt(5,18))).骰面速查;
  assert.deepEqual(beforeFork.遥控1至6,[6,'岔6','岔6','岔6','岔6','岔6']);
  const atFork = modelView(view(whaleAt(6,34))).骰面速查;
  assert.equal(atFork.普通36[7],36);
  const afterPier = modelView(view(whaleAt(23,1))).骰面速查;
  assert.equal(afterPier.普通36[8],36);
  assert.equal(afterPier.普通36[7],15,'总点数大于7才在领款后遇到岔路');
  assert.equal(afterPier.遥控1至6[0],0);
});

test('速查仅在鲸鲸本席有实际骰子选择时呈现', () => {
  const state = whaleAt(0,320), desk = view(state);
  assert.ok(modelView(desk).骰面速查);
  for (const mode of ['chat','reflection','postgame']) assert.equal(modelView(desk,{mode}).骰面速查,undefined);
  assert.equal(modelView(desk,{seat:0}).骰面速查,undefined);
  assert.equal(modelView(view({...state,current:0})).骰面速查,undefined);
  assert.equal(modelView(view(act(state,'use-compass-2').state)).骰面速查,undefined);
  state.players[1].inventory = {compass:0,wind:1};
  assert.deepEqual(view(state).actions.map(action => [action.id,action.forced]), [['roll',true]]);
  assert.equal(modelView(view(state)).骰面速查,undefined);
});
