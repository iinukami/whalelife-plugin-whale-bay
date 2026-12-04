/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, modelView, newGame, view } from '../src/engine.mjs';
import { rollDice } from '../src/forge/rules.mjs';
import { purchaseTargetAtFork, purchaseTargetForecast } from '../src/purchase-target.mjs';

const seeds = new Map();
for (let seed = 0; seed < 10000 && seeds.size < 11; seed++) seeds.set(rollDice(seed).total, seed);
assert.equal(seeds.size, 11);

function tableAt(position, cash, round = 1) {
  const state = newGame({inviteWhale:true, botCount:1}, 1);
  state.current = 1;
  state.round = round;
  Object.assign(state.players[1], {position, cash});
  return state;
}

function outcome(before, after) {
  const player = after.players[before.current];
  return {tileId:player.position, cashChange:player.cash - before.players[before.current].cash};
}

// Generate independent receipts by playing every total, including both choices
// at a junction. Only the current seat's recorded position and balance enter.
function actualForecast(state, tileId) {
  const desk = view(state), player = desk.players[state.current];
  if (state.phase === 'route') {
    const landings = ['street', state.routeId].map(id => outcome(state, act(state, id).state));
    return purchaseTargetAtFork(desk, player, tileId, landings);
  }
  const rows = Array.from({length:12}, (_, i) => {
    const steps = i + 1;
    if (steps === 1 && !player.inventory.compass) return [];
    const after = steps === 1 ? act(state, 'use-compass-1').state : act({...state, seed:seeds.get(steps)}, 'roll').state;
    if (after.phase !== 'route') return [outcome(state, after)];
    return ['street', after.routeId].map(id => outcome(state, act(after, id).state));
  });
  return purchaseTargetForecast(desk, player, tileId, rows);
}

test('同一目标按不同路线分别报价，普通骰列点数，遥控骰只列手里可用的步数', () => {
  const state = tableAt(6, 154);
  const street = {路线:'沿街', 落地余:154, 买后余:39, 普通点数:[10]};
  const ferry = {路线:'横湾渡船', 落地余:136, 买后余:21, 普通点数:[2], 遥控步数:[2]};
  assert.deepEqual(actualForecast(state, 16), {格:16, 店:'灯影茶馆', 开店价:115, 走法:[ferry, street]});
  assert.deepEqual(actualForecast(state, 7).走法, [{路线:'沿街', 落地余:154, 买后余:74, 遥控步数:[1]}]);
  assert.deepEqual(actualForecast(state, 5), {格:5, 店:'水手面包房', 开店价:85, 本次:'够不到'});
  const fork = act(state, 'use-compass-2').state;
  assert.deepEqual(actualForecast(fork, 16).走法, [{路线:'横湾渡船', 落地余:136, 买后余:21}]);
  assert.deepEqual(actualForecast(fork, 7).本次, '够不到');
  state.players[1].inventory.compass = 0;
  assert.deepEqual(actualForecast(state, 7).本次, '够不到');
  const noCompass = actualForecast(state, 16);
  assert.ok(noCompass.走法.every(way => !('遥控步数' in way)));
  assert.deepEqual(noCompass.走法.map(way => way.普通点数), [[2], [10]]);
});

test('收购先结整段租金和本席券，余额刚好、差一币、落地出局都可分辨', () => {
  const state = tableAt(8, 358);
  for (const id of [9,10,11]) state.shops[id] = {owner:0, level:id === 10 ? 2 : 1};
  Object.assign(state.players[1], {rentCredit:20});
  const target = actualForecast(state, 10);
  assert.equal(target.收购价, 300);
  assert.deepEqual(target.走法, [{路线:'直达', 落地余:300, 买后余:0, 付清将出局:true, 普通点数:[2], 遥控步数:[2]}]);
  const entered = act(state, 'use-compass-2').state;
  assert.equal(act(entered, 'buyout').state.players[1].eliminated, true);
  state.players[1].cash--;
  assert.equal(actualForecast(state, 10).走法[0].还差, 1);
  state.players[1].cash = 20;
  assert.equal(actualForecast(state, 10).走法[0].落地即出局, true);
  assert.equal(actualForecast(state, 10).走法[0].买后余, undefined);
});

test('先入码头券再买，路费耗尽不会报出后续目标，自家店和公共格不可作为购地目标', () => {
  const state = tableAt(23, 1);
  state.players[1].pierBonus = 58;
  state.players[1].rentCredit = 8;
  state.shops[1] = {owner:0, level:1};
  const target = actualForecast(state, 1);
  assert.equal(target.收购价, 110);
  const entered = act(state, 'use-compass-2').state;
  const bought = act(entered, 'buyout').state;
  assert.equal(target.走法[0].落地余, entered.players[1].cash);
  assert.equal(target.走法[0].买后余, bought.players[1].cash);
  assert.equal(target.走法[0].买后余, 22);
  assert.equal(actualForecast({...bought, current:1}, 1), null);
  assert.equal(actualForecast(state, 3), null);
  const atFerry = tableAt(6, 18);
  const fork = act(atFerry, 'use-compass-2').state;
  assert.equal(actualForecast(fork, 16).本次, '够不到');
});

test('鲸鲸实际收到的目标报价与逐点运行引擎一致，含无遥控骰、两处岔口和所有可作目标的店', () => {
  for (const [position, cash, round, stepsToFork] of [[6,18,1,2], [18,122,2,3], [23,1,1,9]]) {
    for (const compass of [0,1]) {
      const state = tableAt(position, cash, round);
      Object.assign(state.players[1], {pierBonus:58, rentCredit:20, inventory:{compass}});
      state.shops[5] = {owner:1, level:2};
      for (const id of [9,10,11]) state.shops[id] = {owner:0, level:id === 10 ? 2 : 1};
      const fork = act({...state, seed:seeds.get(stepsToFork)}, 'roll').state;
      assert.equal(fork.phase, 'route');
      for (const fixture of [state, fork]) {
        for (const shop of view(fixture).board.filter(tile => tile.kind === 'shop' && tile.owner !== 1)) {
          const noted = structuredClone(fixture);
          noted.players[1].purchaseTarget = shop.id;
          const quote = modelView(view(noted)).购地心愿;
          assert.deepEqual(quote, actualForecast(noted, shop.id),
            `从${position}出发，遥控骰${compass}，${fixture.phase}，目标${shop.name}`);
        }
      }
    }
  }
});

test('到目标店后报价沿用已结算的钱和券，记心愿并走到店门口仍可拒绝收购', () => {
  const state = tableAt(23, 1);
  Object.assign(state.players[1], {pierBonus:58, rentCredit:8});
  state.shops[1] = {owner:0, level:1};
  const arrived = act(state, 'use-compass-2@1').state;
  assert.equal(arrived.phase, 'buyout');
  assert.equal(arrived.shops[1].owner, 0);
  assert.equal(arrived.players[1].cash, 132);
  assert.equal(arrived.players[1].rentCredit, 0);
  assert.equal(arrived.players[1].pierBonus, undefined);
  assert.deepEqual(modelView(view(arrived)).购地心愿,
    {格:1, 店:'船票小亭', 已到店:true, 现价:110, 买后余:22});
  const kept = act(arrived, 'pass').state;
  assert.equal(kept.shops[1].owner, 0);
  assert.equal(kept.players[1].cash, 132);
  assert.equal(kept.players[1].purchaseTarget, 1);
});

test('其他席位开店或扩建后沿用鲸鲸原先选的店并重算收购报价', () => {
  const state = newGame({inviteWhale:true, botCount:0}, seeds.get(2));
  state.current = 1;
  const noted = act(state, 'roll@1').state;
  assert.equal(noted.players[1].purchaseTarget, 1);
  const humanTurn = act(noted, 'pass').state;
  const atTarget = act(humanTurn, 'use-compass-1').state;
  const owned = act(atTarget, 'buy').state;
  assert.equal(owned.current, 1);
  assert.equal(modelView(view(owned)).购地心愿.收购价, 110);
  // On a later visit the other owner chooses to upgrade that same property.
  const improved = act({...owned, current:0, phase:'upgrade'}, 'upgrade').state;
  assert.equal(improved.current, 1);
  assert.equal(improved.players[1].purchaseTarget, 1);
  assert.equal(modelView(view(improved)).购地心愿.收购价, 174);
  assert.deepEqual(improved.shops[1], {owner:0, level:2});
});
