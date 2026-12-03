/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, view, modelView, turnPlanSpec, resolveTurnPlan, act, bot } from '../src/engine.mjs';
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
  assert.deepEqual(ids(first), ['roll', ...[1,2,3,4,5,6].map(n => 'use-compass-' + n), 'use-wind', 'stock-compass', 'stock-wind']);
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
  assert.equal(state.phase, 'roll');
  assert.ok(!ids(state).includes('upgrade'));
  assert.equal(view(state).board[tile.id].upgradeCost, null);
});

test('差钱时不会开出买铺选项，支付店费不产生负数或凭空入账', () => {
  const state = newGame(duel, 35);
  state.players[0].cash = 3;
  const tile = board[19];
  const noPurchase = landOn(state, tile.id).state;
  assert.equal(noPurchase.phase, 'roll');
  assert.ok(!ids(noPurchase).includes('buy'));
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
        state = act(state, action).state;
        if (state.trail.at(-1).move?.roll) rolls++;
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

test('同一业主相邻的店合收一次，公共格隔断；收购向原主交足溢价并即刻拆分连铺', () => {
  const state = newGame(duel, 9);
  for (const id of [7,9,10,11,23,1]) state.shops[id] = {owner:1, level:id === 10 ? 2 : 1};
  state.players[0].cash = 1000;
  state.players[0].position = 8;
  const tiles = view(state).board;
  assert.equal(tiles[7].chain, undefined);
  assert.equal(tiles[1].chain, undefined);
  assert.equal(tiles[23].chain, undefined);
  assert.deepEqual(tiles[10].chain, [9,10,11]);
  const fee = 2*18 + 38 + 2*22;
  assert.equal(tiles[10].chainRent, fee);
  assert.equal(tiles[10].buyoutPrice, 225);

  const insufficient = structuredClone(state);
  insufficient.players[0].cash = 37;
  const poor = act(insufficient,'use-compass-2').state;
  assert.equal(poor.players[0].cash,0);
  assert.equal(poor.players[1].cash,startingCash+37);
  assert.ok(!ids(poor).includes('buyout'));
  assert.match(poor.message,/余款免收/);
  insufficient.players[0].cash = fee + tiles[10].buyoutPrice - 1;
  const afterFee = act(insufficient,'use-compass-2').state;
  assert.equal(afterFee.players[0].cash,224);
  assert.equal(afterFee.current,1);
  assert.throws(()=>act(afterFee,'buyout'),/不可用/);

  const land = act(state,'use-compass-2').state;
  assert.deepEqual(land.trail.at(-1).cashChanges, [{seat:0,delta:-fee},{seat:1,delta:fee}]);
  assert.equal(land.phase,'buyout');
  assert.deepEqual(ids(land),['buyout','pass']);
  assert.deepEqual(land.shops[10],{owner:1,level:2});
  assert.deepEqual(act(land,'pass').state.shops,land.shops);

  const sold = act(JSON.parse(JSON.stringify(land)),'buyout').state;
  assert.equal(sold.players[0].cash,1000-fee-225);
  assert.equal(sold.players[1].cash,startingCash+fee+225);
  assert.deepEqual(sold.shops[10],{owner:0,level:2});
  const frame = sold.trail.at(-1), end = view(sold);
  assert.equal(frame.event.kind,'buyout');
  assert.deepEqual(frame.cashChanges,[{seat:0,delta:-225},{seat:1,delta:225}]);
  assert.deepEqual(frame.shop,{id:10,owner:0,level:2});
  assert.deepEqual(frame.shopUpdates.map(plot=>plot.id),[7,9,10,11]);
  assert.deepEqual(frame.shopUpdates.find(plot=>plot.id === 11).chain,[11]);
  assert.equal(end.board[10].buyoutPrice,225);
  assert.equal(end.board[9].rent,18);
  assert.equal(end.board[10].chainRent,undefined);
  assert.equal(end.players[0].netWorth, sold.players[0].cash+150);
  assert.equal(end.players[0].netWorth+end.players[1].netWorth,view(land).players.reduce((sum,p)=>sum+p.netWorth,0));
});

test('背包购买与用骰按回合校验，三骰可重放，旧桌能买新道具，鲸鲸采购时同步掷骰', () => {
  const state = newGame(duel, 29);
  assert.deepEqual(state.players[0].inventory,{compass:1,wind:1});
  const legacy = structuredClone(state);
  delete legacy.players[0].inventory;
  assert.deepEqual(view(legacy).players[0].inventory,{compass:0,wind:0});
  assert.throws(()=>act(legacy,'use-wind'),/不可用/);
  legacy.players[0].cash = 15;
  assert.deepEqual(ids(legacy),['roll']);
  legacy.players[0].cash = 50;
  const stocked = act(legacy,'stock-compass').state;
  assert.equal(stocked.players[0].cash,26);
  assert.deepEqual(stocked.players[0].inventory,{compass:1,wind:0});
  assert.equal(stocked.phase,'roll');
  assert.equal(stocked.current,0);
  assert.equal(stocked.trail.at(-1).move, undefined);
  assert.ok(!ids(stocked).some(id=>id.startsWith('stock-')));
  assert.throws(()=>act(stocked,'stock-wind'),/不可用/);
  assert.throws(()=>act(stocked,'use-compass-7'),/不可用/);
  const used = act(stocked,'use-compass-1').state;
  assert.equal(used.players[0].inventory.compass,0);
  assert.deepEqual(used.dice,[1]);
  assert.equal(used.seed,stocked.seed);
  assert.deepEqual(used.trail.at(-1).move.path,[1]);
  assert.equal(used.current,1);
  const whale = act(used,'stock-wind').state;
  assert.equal(whale.players[1].inventory.wind,2);
  assert.equal(whale.trail.at(-1).move.roll,true);
  assert.deepEqual(whale.trail.at(-1).cashSteps[0],{step:0,seat:1,delta:-16});
  const gust = act(state,'use-wind').state;
  assert.deepEqual(act(JSON.parse(JSON.stringify(state)),'use-wind').state,gust);
  assert.equal(gust.dice.length,3);
  assert.ok(gust.dice.every(die=>die >= 1 && die <= 6));
  const steps = gust.dice.reduce((sum,n)=>sum+n,0);
  assert.equal(gust.trail.at(-1).move.path.length + (gust.remaining ?? 0),steps);
  assert.equal(gust.players[0].inventory.wind,0);
});

test('码头和船费在经过的那一步结算，落店租金独立即刻到账', () => {
  const state = newGame(duel, 19);
  state.players[0].position = 23;
  state.shops[1] = {owner:1,level:1};
  state.shops[2] = {owner:1,level:1};
  const moved = act(state,'use-compass-3').state;
  const frame = moved.trail.at(-1);
  assert.deepEqual(frame.cashSteps,[{step:1,seat:0,delta:75}]);
  assert.deepEqual(frame.cashChanges,[{seat:0,delta:75-22},{seat:1,delta:22}]);
  assert.equal(frame.event.kind,'rent');
  assert.equal(moved.players[1].cash,startingCash+22);
  const fork = newGame(duel,29);
  fork.players[0].position = 6;
  const onBoat = act(act(fork,'use-compass-1').state,'ferry').state;
  assert.deepEqual(onBoat.trail.at(-1).cashSteps,[{step:0,seat:0,delta:-18}]);
});

test('交给鲸鲸的局面保留近处选择、远处地产、真实收购与连铺，不携带动画或私有字段', () => {
  const state = newGame(duel, 9);
  state.shops[1] = {owner:0, level:2};
  state.shops[2] = {owner:0, level:1};
  state.shops[22] = {owner:1, level:2};
  state.current = 1;
  state.players[1].cash = 700;
  state.players[1].rentCredit = 10;
  const first = view(state);
  first.seed = '私有内容';
  const summary = modelView(first, {seat:1, mode:'turn'});
  assert.deepEqual(summary.地图[1], ['船票小亭',0,2,20,131]);
  assert.deepEqual(summary.地图[22], ['潮纹陶社',1,2,50,291]);
  assert.deepEqual(summary.地图[4], ['海盐冰室',75,14]);
  assert.deepEqual(summary.连铺.街段, [[1,2,32]]);
  assert.deepEqual(summary.席况[1], [0,700,894,1,1,{'可抵店费':10}]);
  assert.deepEqual(summary.本席收入, {经过码头:91, 落在集市:38});
  assert.deepEqual(summary.捷径, {名:'横湾渡船',从:6,到:15,费:18});
  assert.deepEqual(first, {...view(state),seed:'私有内容'});
  const rented = act(state, 'use-compass-1').state;
  const offer = modelView(view(rented), {seat:1, mode:'chat'});
  assert.equal(offer.phase, 'buyout');
  assert.equal(offer.当前交易.入账资产, 87);
  assert.match(offer.最近动态,/实付 22/);
  assert.deepEqual(offer.席况[0].slice(0,2), [0,352]);
  assert.deepEqual(offer.席况[1].slice(0,2), [1,678]);
  for (const source of [first, view(rented)]) {
    const packed = JSON.stringify(modelView(source, {seat:1}));
    assert.doesNotMatch(packed, /"seed"|私有内容|"trail"|"lastMove"|"shopUpdates"|"board"|"current"|"actions"|"rules"/);
  }

  state.round = 2;
  state.players[1].position = 17;
  state.seed = seedFor(dice => dice.total === 9);
  const fork = modelView(view(act(state, 'roll').state), {seat:1});
  assert.deepEqual(fork.岔路落点, {余步:8, 沿街:2, 捷径:11, 沿街经过码头:true, 捷径经过码头:false});
  const legacy = view(state);
  delete legacy.items;
  delete legacy.routes;
  delete legacy.trail;
  delete legacy.players[1].inventory;
  delete legacy.board[22].buyoutPrice;
  assert.equal(modelView(legacy).地图[22].at(-1),null);
  assert.deepEqual(modelView(legacy).席况[1].slice(3,5),[0,0]);
  for (const mode of ['postgame','reflection']) {
    const finished = modelView({...first, finished:true, phase:'finished'}, {seat:1,mode});
    assert.equal(finished.地图, undefined);
    assert.equal(finished.最终持铺.length,3);
    assert.deepEqual(finished.最终持铺.at(-1), {格:22,店:'潮纹陶社',席:1,级:2});
  }
});

test('只给唯一的普通骰或保留现金标明机械动作，背包、购买及事件照常交给玩家', () => {
  const state = newGame(duel, 6);
  state.current = 1;
  state.players[1].cash = 0;
  assert.ok(view(state).actions.every(action => !action.forced));
  delete state.players[1].inventory;
  assert.deepEqual(view(state).actions,[{id:'roll', label:'掷骰子', forced:true}]);
  state.players[1].cash = 16;
  assert.deepEqual(ids(state),['roll','stock-wind']);
  assert.ok(view(state).actions.every(action => !action.forced));
  state.players[1].position = 1;
  state.phase = 'buy';
  assert.deepEqual(view(state).actions,[{id:'pass', label:'保留现金', forced:true}]);
  state.players[1].cash = 100;
  assert.ok(view(state).actions.every(action => !action.forced));
  state.phase = 'buyout';
  state.shops[1] = {owner:0,level:1};
  assert.deepEqual(ids(state),['buyout','pass']);
  assert.ok(view(state).actions.every(action => !action.forced));
  state.phase = 'event';
  state.eventId = 'radio';
  state.players[1].cash = 0;
  assert.deepEqual(ids(state),['collect']);
  assert.equal(view(state).actions[0].forced, undefined);
});

test('鲸鲸自选骰子和开店条件，计划只办理同一回合的下一次普通买入', () => {
  const plan = {kind:'buy-empty', tiles:[2,5], maxPrice:85, keepCash:235};
  for (const [seed,action,position] of [[1,'roll',5], [0,'use-wind',5], [0,'use-compass-2',2]]) {
    const state = newGame(duel,seed);
    state.current = 1;
    const before = view(state);
    assert.deepEqual(turnPlanSpec(before,{seat:1}).eligibleTiles,[1,2,4,5]);
    assert.equal(turnPlanSpec(before,{seat:0}),null);
    const landed = act(state,action).state;
    const after = view(landed);
    assert.equal(after.players[1].position,position);
    const next = resolveTurnPlan(before,after,{seat:1,action,plan});
    assert.equal(next,'buy');
    assert.equal(resolveTurnPlan(before,after,{seat:1,action,plan:{...plan,tiles:'any'}}),'buy');
    assert.equal(turnPlanSpec(after,{seat:1}),null);
    assert.equal(landed.shops[position],null, '评估条件本身没有花钱');
    const bought = act(landed,next).state;
    assert.equal(bought.shops[position].owner,1);
    assert.equal(bought.players[1].cash,startingCash-board[position].price);
    assert.equal(resolveTurnPlan(before,view(bought),{seat:1,action,plan}),null);
    assert.throws(() => act(bought,next), /当前不可用/);
  }
});

test('不猜测鲸鲸的预算、目标或拒买意图，任何不匹配都回到真实选择', () => {
  const state = newGame(duel,0);
  state.current = 1;
  const before = view(state), action = 'use-compass-2';
  const after = view(act(state,action).state);
  const plan = {kind:'buy-empty', tiles:[2], maxPrice:65, keepCash:255};
  const resolve = (value, changed = after) => resolveTurnPlan(before,changed,{seat:1,action,plan:value});
  assert.equal(resolve(plan),'buy');
  for (const value of [
    null, {}, {kind:'buy-empty',tiles:[2]}, {...plan,kind:'pass'}, {...plan,maxPrice:64},
    {...plan,keepCash:256}, {...plan,tiles:[1]}, {...plan,tiles:'all'}, {...plan,tiles:[2,'1']},
    {...plan,tiles:[2,3]}, {...plan,maxPrice:'65'}, {...plan,keepCash:-1}, {...plan,alwaysBuy:true},
  ]) assert.equal(resolve(value),null);
  assert.equal(resolve(plan,{...after,round:2}),null);
  assert.equal(resolve(plan,{...after,current:0}),null);
  assert.equal(resolve(plan,{...after,seq:after.seq+1}),null);
  assert.equal(resolve(plan,{...after,actions:[...after.actions,{id:'new-choice'}]}),null);
  const repriced = structuredClone(after);
  repriced.board[2].price--;
  assert.equal(resolve(plan,repriced),null);
  assert.equal(resolveTurnPlan(before,after,{seat:0,action,plan}),null);
  assert.equal(resolveTurnPlan(before,after,{seat:1,action:'stock-wind',plan}),null);
  for (const differentRoll of ['roll','use-wind','use-compass-1']) {
    assert.equal(resolveTurnPlan(before,after,{seat:1,action:differentRoll,plan}),null);
  }
  for (const seed of [1,2,3,4]) {
    assert.deepEqual(turnPlanSpec(view({...state,seed}),{seat:1}),turnPlanSpec(before,{seat:1}),
      '可达店面仅由公开资料推算，不取决于未掷的点数');
  }
});

test('岔路、收购、事件、途中收款及备货后掷骰保留重新决策的机会', () => {
  const plan = {kind:'buy-empty', tiles:'any', maxPrice:320, keepCash:0};
  const cases = [
    {from:5, action:'use-compass-3', phase:'route'},
    {from:0, action:'use-compass-2', owner:0, phase:'buyout'},
    {from:0, action:'use-compass-2', owner:1, phase:'upgrade'},
    {from:0, action:'use-compass-3'},
    {from:23, action:'use-compass-3', phase:'buy'},
    {from:0, action:'stock-wind', phase:'buy'},
  ];
  for (const {from,action,owner,phase} of cases) {
    const state = newGame(duel,1);
    state.current = 1;
    state.players[1].position = from;
    if (owner !== undefined) state.shops[2] = {owner,level:1};
    const before = view(state), landed = act(state,action).state;
    if (phase) assert.equal(landed.phase,phase);
    else assert.ok(landed.trail.at(-1).event);
    assert.equal(resolveTurnPlan(before,view(landed),{seat:1,action,plan}),null);
    if (phase === 'route') {
      const continued = view(act(landed,'street').state);
      assert.equal(resolveTurnPlan(before,continued,{seat:1,action,plan}),null);
    }
  }
});

test('同一场四席十八轮逐步对比公开局面与模型摘要，统计鲸鲸实际可跳过的步骤', t => {
  let state = newGame({inviteWhale:true, botCount:2}, 1);
  let turns = 0, rolls = 0, forced = 0, fullChars = 0, summaryChars = 0;
  let boughtOut = false;
  while (state.phase !== 'finished') {
    const action = bot(state);
    if (state.current === 1) {
      const snapshot = view(state);
      const { current, round, rounds, finished, actions } = snapshot;
      const summary = modelView(snapshot, {seat:1, mode:'turn'});
      const seats = snapshot.players.map(({name,role}) => ({name,role}));
      fullChars += JSON.stringify({view:snapshot}).length;
      summaryChars += JSON.stringify({
        view:{...summary, current, round, rounds, finished, actions}, seats, viewIsSummary:true,
      }).length;
      turns++;
      if (actions.length === 1 && actions[0].forced) forced++;
      if (state.phase === 'roll') rolls++;
      if (action === 'buyout') boughtOut = true;
    }
    state = act(state, action).state;
  }
  assert.equal(rolls,18);
  assert.equal(boughtOut,true);
  assert.equal(forced,0);
  assert.ok(summaryChars < fullChars / 4);
  t.diagnostic(`种子 1，共 ${turns} 次鲸鲸行动、${rolls} 次开骰，机械动作 ${forced} 次。局面 JSON 完整 ${fullChars} 字符，摘要连同平台控制字段和席位 ${summaryChars} 字符。`);
});
