/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, view, act, bot } from '../src/engine.mjs';
import { board, rounds, soloTarget, startingCash } from '../src/board.mjs';
import { drawInt, rollDice } from '../src/forge/rules.mjs';

const solo = { inviteWhale: false, botCount: 0 };
const duel = { inviteWhale: true, botCount: 0 };

function landOn(state, position) {
  const distance = rollDice(state.seed).total;
  state.players[state.current].position = (position - distance + board.length) % board.length;
  const roll = act(state, 'roll');
  return roll.state.phase === 'route' ? act(roll.state, 'street') : roll;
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
  assert.deepEqual(state.trail.at(-1).shop, { id:tile.id, owner:0, level:1 });
  assert.deepEqual(state.trail.at(-1).cashChanges, [{ seat:0, delta:-tile.price }]);
  assert.equal(view(state).players[0].netWorth, price);
  for (const expectedLevel of [2, 3]) {
    state.current = 0;
    state = landOn(state, tile.id).state;
    assert.deepEqual(ids(state), ['upgrade', 'pass']);
    const cash = state.players[0].cash;
    const cost = view(state).board[tile.id].upgradeCost;
    state = act(state, 'upgrade').state;
    assert.equal(state.shops[tile.id].level, expectedLevel);
    assert.equal(state.trail.at(-1).shop.level, expectedLevel);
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
  assert.deepEqual(move.state.trail.at(-1).cashChanges, [{seat:0, delta:-3}, {seat:1, delta:3}]);
  assert.equal(move.state.trail.at(-1).round, state.round);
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
  const second = landOn(JSON.parse(JSON.stringify(state)), 15);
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

function seedFor(predicate) {
  for (let seed = 0; seed < 1000; seed++) if (predicate(rollDice(seed))) return seed;
  assert.fail('未找到测试用骰子');
}

test('岔口展示两个可计算的落点，步数守恒，桥上跨过码头不会领营业款', () => {
  const state = newGame(duel, seedFor(dice => dice.total === 9));
  state.round = 2;
  state.players[0].position = 17;
  const atFork = act(state, 'roll').state;
  assert.equal(atFork.current, 0);
  assert.equal(atFork.phase, 'route');
  assert.equal(atFork.players[0].cash, startingCash);
  assert.deepEqual(ids(atFork), ['street', 'bridge']);
  assert.deepEqual(view(atFork).routeChoice, { routeId:'bridge', streetTo:2, shortcutTo:11, remaining:8 });
  assert.deepEqual(view(atFork).lastMove, {seq:1, seat:0, from:17, path:[18], kind:'roll', roll:true, dice:atFork.dice});
  assert.throws(() => act(atFork, 'ferry'), /不可用/);
  const crossed = act(JSON.parse(JSON.stringify(atFork)), 'bridge').state;
  assert.equal(crossed.players[0].cash, startingCash - 12);
  assert.deepEqual(view(crossed).lastMove.path, [4,5,6,7,8,9,10,11]);
  assert.equal(view(crossed).lastMove.roll, false);
  assert.equal(crossed.phase, 'buy');
  const walked = act(atFork, 'street').state;
  assert.equal(walked.players[0].cash, startingCash + 75);
  assert.deepEqual(view(walked).lastMove.path, [19,20,21,22,23,0,1,2]);

  // At a dock with no dice steps left, earn market income immediately. With no fare, stay on the road.
  state.players[0].cash = 0;
  const noFare = act(state, 'roll').state;
  assert.deepEqual(view(noFare).lastMove.path, [18,19,20,21,22,23,0,1,2]);
  const landed = landOn(state, 18).state;
  assert.equal(landed.phase, 'roll');
  assert.equal(view(landed).lastEvent.kind, 'market');

  state.round = 1;
  state.players[0].cash = startingCash;
  state.players[0].position = 6;
  const ferry = act(state, 'roll').state;
  assert.deepEqual(view(ferry).lastMove.path, []);
  assert.deepEqual(ids(ferry), ['street','ferry']);
  const tookFerry = act(ferry, 'ferry').state;
  assert.equal(view(tookFerry).lastMove.path[0], 15);
  assert.equal(view(tookFerry).lastMove.path.length, 9);
  assert.equal(tookFerry.players[0].cash, startingCash - 18);
});

test('港湾委托等待本人选择，额外收益在真正抵达市集或码头时才兑现', () => {
  const choiceSeed = seedFor(dice => drawInt(dice.seed, 0, 1).value === 0);
  for (const [site, counter, value, cost, delivery, base] of [
    [3,'marketBonus',70,8,6,18], [8,'pierBonus',58,6,0,75],
  ]) {
    const offer = landOn(newGame(duel, choiceSeed), site).state;
    assert.equal(offer.phase, 'event');
    assert.equal(offer.current, 0);
    assert.equal(offer.players[0][counter], undefined);
    assert.equal(view(offer).lastEvent.kind, 'choice');
    assert.deepEqual(ids(offer), ['collect','accept']);
    const collected = act(offer, 'collect').state;
    assert.equal(collected.players[0][counter], undefined);
    assert.ok(collected.players[0].cash > offer.players[0].cash);
    const accepted = act(JSON.parse(JSON.stringify(offer)), 'accept').state;
    assert.equal(accepted.players[0][counter], value);
    assert.equal(accepted.players[0].cash, offer.players[0].cash - cost);
    assert.equal(accepted.current, 1);
    const balance = accepted.players[0].cash;
    accepted.current = 0;
    // This roll reaches the chosen destination by the ordinary street.
    accepted.seed = seedFor(dice => dice.total === 2);
    const delivered = landOn(accepted, delivery).state;
    assert.equal(delivered.players[0][counter], undefined);
    assert.equal(delivered.players[0].cash, balance + base + value);
  }
  const cannotAfford = landOn(newGame(duel, choiceSeed), 3).state;
  cannotAfford.players[0].cash = 0;
  assert.deepEqual(ids(cannotAfford), ['collect']);
  assert.throws(() => act(cannotAfford, 'accept'), /不可用/);
});

test('互助券支付真实店费，竞赛押注只在报名后用新的随机结果结算', () => {
  const choiceSeed = seedFor(dice => drawInt(dice.seed, 0, 1).value === 0);
  const booth = landOn(newGame(duel, choiceSeed), 12).state;
  const subscribed = act(booth, 'accept').state;
  subscribed.current = 0;
  subscribed.players[0].cash = 2;
  subscribed.shops[2] = { owner:1, level:1 };
  subscribed.seed = seedFor(dice => dice.total === 2);
  const rented = landOn(subscribed, 2).state;
  assert.equal(rented.players[0].cash, 2);
  assert.equal(rented.players[0].rentCredit, 68 - 12);
  assert.equal(rented.players[1].cash, startingCash + 12);
  assert.equal(view(rented).lastEvent.kind, 'rent');
  const race = landOn(newGame(duel, choiceSeed), 15).state;
  assert.equal(act(race, 'collect').state.seed, race.seed);
  const accepted = act(race, 'accept');
  assert.notEqual(accepted.state.seed, race.seed);
  assert.deepEqual(act(JSON.parse(JSON.stringify(race)), 'accept'), accepted);
  assert.ok([-12,52].includes(accepted.state.players[0].cash - race.players[0].cash));
});

test('0.3.1 已有桌可从原行动续玩，旧快照不补造事件，新动作时间轴有界', () => {
  const old = newGame(duel, 50);
  delete old.seq;
  delete old.trail;
  old.players[0].position = 1;
  old.phase = 'buy';
  assert.equal(view(old).lastMove, null);
  assert.deepEqual(view(old).trail, []);
  let state = act(old, 'buy').state;
  assert.equal(old.shops[1], null);
  assert.equal(view(state).lastEvent.kind, 'buy');
  while (state.seq < 30) state = act(JSON.parse(JSON.stringify(state)), bot(state)).state;
  const snapshot = view(state);
  assert.deepEqual(snapshot.trail.map(frame => frame.seq), Array.from({length:16}, (_, i) => i + 15));
  assert.ok(snapshot.trail.every(frame => Number.isInteger(frame.seat) && !('view' in frame)));
  assert.equal(JSON.stringify(snapshot).includes('"seed"'), false);
  snapshot.trail.pop();
  assert.equal(state.trail.length, 16);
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
        assert.ok(++steps <= rounds * state.players.length * 3);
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
