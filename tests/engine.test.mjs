/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, view, act, bot } from '../src/engine.mjs';
import { board, rounds, soloTarget, startingCash } from '../src/board.mjs';
import { rollDice } from '../src/forge/rules.mjs';

const solo = { inviteWhale: false, botCount: 0 };
const duel = { inviteWhale: true, botCount: 0 };

function landOn(state, position) {
  const distance = rollDice(state.seed).total;
  state.players[state.current].position = (position - distance + board.length) % board.length;
  return act(state, 'roll');
}

function ids(state) {
  return view(state).actions.map(action => action.id);
}

test('只有受邀的鲸鲸入座，各桌各自保存，公开局面不携带随机状态', () => {
  assert.deepEqual(view(newGame(undefined, 0)).players.map(p => p.role), ['human', 'bot']);
  assert.deepEqual(view(newGame(duel, 0)).players.map(p => p.role), ['human', 'whale']);
  const first = newGame({ inviteWhale: true, botCount: 4 }, 10);
  const other = newGame(solo, 11);
  assert.equal(first.schema, 'whale-bay-shops/shopfront-v1');
  assert.equal(view(other).soloTarget, soloTarget);
  assert.deepEqual(view(first).players.map(p => p.role), ['human', 'whale', 'bot', 'bot', 'bot', 'bot']);
  assert.equal(view(first).board.length, 24);
  assert.equal(view(first).soloTarget, null);
  assert.equal(JSON.stringify(view(first)).includes('"seed"'), false);
  assert.deepEqual(ids(first), ['roll']);
  assert.doesNotThrow(() => JSON.stringify(first));
  assert.throws(() => newGame({ inviteWhale: 'yes' }), /开桌人数无效/);
  assert.throws(() => newGame({ botCount: 5 }), /开桌人数无效/);
  const copy = structuredClone(first);
  const result = act(first, 'roll');
  assert.deepEqual(first, copy);
  assert.deepEqual(act(JSON.parse(JSON.stringify(copy)), 'roll'), result);
  assert.equal(other.players[0].position, 0);
});

test('购铺、拒买与回店扩建，购买成本计入净资产，扩建封顶', () => {
  let state = newGame(duel, 70);
  state.players[0].cash = 999;
  const tile = board[16];
  const offer = landOn(state, tile.id).state;
  assert.deepEqual(ids(offer), ['buy', 'pass']);
  assert.throws(() => act(offer, 'upgrade'), /不可用/);
  assert.throws(() => act(offer, { id: 'buy' }), /不可用/);
  assert.deepEqual(act(offer, 'pass').state.shops[tile.id], null);
  const price = view(offer).players[0].netWorth;
  state = act(offer, 'buy').state;
  assert.equal(state.current, 1);
  assert.deepEqual(state.shops[tile.id], { owner: 0, level: 1 });
  assert.equal(view(state).players[0].netWorth, price);
  for (const expectedLevel of [2, 3]) {
    state.current = 0;
    state = landOn(state, tile.id).state;
    assert.deepEqual(ids(state), ['upgrade', 'pass']);
    const cash = state.players[0].cash;
    const cost = view(state).board[tile.id].upgradeCost;
    state = act(state, 'upgrade').state;
    assert.equal(state.shops[tile.id].level, expectedLevel);
    assert.equal(state.players[0].cash, cash - cost);
  }
  state.current = 0;
  state = landOn(state, tile.id).state;
  assert.deepEqual(ids(state), ['roll']);
  assert.equal(view(state).board[tile.id].upgradeCost, null);
});

test('差钱时不会开出买铺选项，支付店费不产生负数或凭空入账', () => {
  const state = newGame(duel, 35);
  state.players[0].cash = 3;
  const tile = board[19];
  const noPurchase = landOn(state, tile.id).state;
  assert.deepEqual(ids(noPurchase), ['roll']);
  assert.equal(noPurchase.current, 1);
  state.shops[tile.id] = { owner: 1, level: 2 };
  const initialOwnerCash = state.players[1].cash;
  const move = landOn(state, tile.id);
  assert.equal(move.state.players[0].cash, 0);
  assert.equal(move.state.players[1].cash, initialOwnerCash + 3);
  assert.match(move.events.join(''), /余款免收/);
});

test('街区成套时基础店费翻倍，码头和集市按经营等级付款', () => {
  const state = newGame(duel, 66);
  for (const tile of board.filter(t => t.group === '码头街')) state.shops[tile.id] = { owner: 0, level: 1 };
  assert.equal(view(state).board[1].rent, board[1].rents[0] * 2);
  state.shops[2].level = 2;
  assert.equal(view(state).board[2].rent, board[2].rents[1]);
  const atPier = landOn(state, 0).state;
  assert.equal(atPier.players[0].cash, startingCash + 75 + 5 * 8);
  const atMarket = landOn(state, 18).state;
  assert.equal(atMarket.players[0].cash, startingCash + 18 + 5 * 10);
});

test('同一张存档重掷或碰到事件时结果一致', () => {
  const state = newGame(solo, 2026);
  const first = landOn(state, 15);
  const second = act(JSON.parse(JSON.stringify(state)), 'roll');
  assert.deepEqual(second, first);
  assert.equal(first.state.round, 2);
  assert.equal(first.state.dice.length, 2);
  assert.notEqual(first.state.seed, state.seed);
  assert.deepEqual(view(first.state).rankings, [{ seat: 0, rank: 1, worth: first.state.players[0].cash }]);
});

test('已结束对局及不属于这版的存档不会被操作', () => {
  const state = newGame(duel, 35);
  state.phase = 'finished';
  assert.deepEqual(view(state).rankings.map(p => p.rank), [1, 1]);
  assert.deepEqual(ids(state), []);
  assert.throws(() => act(state, 'roll'), /不可用/);
  assert.throws(() => bot(state), /结束/);
  const previousRelease = { ...newGame(duel, 35), schema: 'whale-bay/shopfront-v1' };
  for (const method of [view, bot, old => act(old, 'roll')]) {
    assert.throws(() => method({ phase: 'buy', players: [] }), /不适用于鲸湾商街/);
    assert.throws(() => method(previousRelease), /不适用于鲸湾商街/);
  }
});

test('固定种子的整局：所有角色能完成 18 轮，机器策略只选合法行动，单人有成败', () => {
  const soloOutcomes = new Set();
  for (const seats of [solo, duel, { inviteWhale: true, botCount: 4 }]) {
    for (let seed = 0; seed < 32; seed++) {
      let state = newGame(seats, seed);
      let rolls = 0;
      let steps = 0;
      while (state.phase !== 'finished') {
        const action = bot(state);
        assert.ok(ids(state).includes(action));
        if (action === 'roll') rolls++;
        state = act(state, action).state;
        assert.ok(state.players.every(p => p.cash >= 0 && Number.isInteger(p.cash)));
        assert.ok(++steps <= rounds * state.players.length * 2);
      }
      assert.equal(rolls, rounds * state.players.length);
      assert.equal(state.round, rounds);
      if (state.players.length === 1) {
        const won = view(state).rankings[0].worth >= soloTarget;
        soloOutcomes.add(won);
        assert.match(state.message, won ? /，达成/ : /未达成/);
      }
    }
  }
  assert.equal(soloOutcomes.size, 2);
});
