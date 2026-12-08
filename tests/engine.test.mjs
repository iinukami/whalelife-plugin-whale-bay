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
const duel = { inviteWhale: true, botCount: 0, personaName:'鲸鲸' };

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
  assert.deepEqual(ids(first), ['roll', ...[1,2,3,4,5,6].map(n => 'use-compass-' + n), 'end-season']);
  assert.doesNotThrow(() => JSON.stringify(first));
  assert.throws(() => newGame({ inviteWhale: 'yes' }), /开桌人数无效/);
  assert.throws(() => newGame({ botCount: 5 }), /开桌人数无效/);
  const copy = structuredClone(first);
  const result = act(first, 'roll');
  assert.deepEqual(first, copy);
  assert.deepEqual(act(JSON.parse(JSON.stringify(copy)), 'roll'), result);
  assert.equal(other.players[0].position, 0);
});

test('新桌绑定受邀人格，旧桌回放沿用归档名，同名买卖依席位记账', () => {
  const invite = {inviteWhale:true, botCount:1, personaName:'泡泡'};
  const first = newGame(invite, 2);
  first.current = 1;
  const saved = JSON.stringify(first);
  invite.personaName = '阿帆';
  const next = newGame(invite, 2);
  assert.deepEqual(view(next).players.map(p => [p.role,p.name]), [['human','你'],['whale','阿帆'],['bot','阿帆']]);
  assert.match(act(JSON.parse(saved),'use-compass-1').state.message, /^泡泡用遥控骰/);
  const historical = JSON.parse(saved);
  historical.players[1].name = '鲸鲸';
  assert.match(act(historical,'use-compass-1').state.message, /^鲸鲸用遥控骰/);
  for (const personaName of [undefined,null,'  ']) {
    assert.equal(view(newGame({...invite,personaName},2)).players[1].name, '本地 AI');
  }
  assert.deepEqual(newGame({...invite,inviteWhale:false},2).players.map(p => p.name), ['你','阿帆']);

  next.current = 1;
  next.shops[1] = {owner:2,level:1};
  const landed = act(next,'use-compass-1').state;
  assert.match(landed.message, /阿帆（1号席）用遥控骰.*向阿帆（2号席）实付/);
  const bought = act(landed,'buyout').state;
  assert.match(bought.message, /阿帆（1号席）支付 .*给阿帆（2号席）/);
  assert.equal(bought.shops[1].owner,1);
  assert.equal(bought.trail.at(-1).seat,1);
});

test('购铺、拒买与回店扩建，购买成本计入净资产，扩建封顶', () => {
  let state = newGame(duel, 70);
  state.players[0].cash = 999;
  const tile = board[16];
  const offer = landOn(state, tile.id).state;
  assert.deepEqual(ids(offer), ['buy', 'pass', 'end-season']);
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
    assert.deepEqual(ids(state), ['upgrade', 'pass', 'end-season']);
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
  assert.deepEqual(ids(atFork), ['street', 'bridge', 'end-season']);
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
  assert.deepEqual(ids(ferry), ['street','ferry','end-season']);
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
    assert.deepEqual(ids(offer), ['collect','accept','end-season']);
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
  assert.deepEqual(ids(cannotAfford), ['collect','end-season']);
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
  delete old.rulesVersion;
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

test('固定种子的整局：在场店主能走到结算，机器策略只选合法行动，单人有成败', () => {
  const soloOutcomes = new Set();
  for (const seats of [solo, duel, { inviteWhale: true, botCount: 4 }]) {
    for (let seed = 0; seed < 32; seed++) {
      let state = newGame(seats, seed);
      const played = new Set();
      let steps = 0;
      while (state.phase !== 'finished') {
        const action = bot(state);
        assert.ok(ids(state).includes(action));
        assert.ok(!state.players[state.current].eliminated);
        if (state.phase === 'roll') {
          const turn = state.round + '/' + state.current;
          assert.ok(!played.has(turn));
          played.add(turn);
        }
        state = act(state, action).state;
        assert.ok(state.players.every(p => p.cash >= 0 && Number.isInteger(p.cash)));
        assert.ok(++steps <= rounds * state.players.length * 3);
      }
      for (const [seat, player] of state.players.entries()) {
        if (player.eliminated) {
          assert.equal(player.cash, 0);
          assert.ok(!state.shops.some(shop => shop?.owner === seat));
        } else {
          for (let round = 1; round < state.round; round++) assert.ok(played.has(round + '/' + seat));
        }
      }
      assert.ok(state.round === rounds || state.players.filter(p => !p.eliminated).length <= 1);
      if (state.players.length === 1) {
        const won = view(state).rankings[0].worth >= soloTarget;
        soloOutcomes.add(won);
        assert.match(state.message, won ? /，达成/ : /未达成/);
      }
    }
  }
  assert.equal(soloOutcomes.size, 2);
});

test('同一业主的店跨公共格、跨码头合收，收购向原主交足溢价并即刻拆分连铺', () => {
  const state = newGame(duel, 9);
  for (const id of [7,9,10,11,23,1]) state.shops[id] = {owner:1, level:id === 10 ? 2 : 1};
  state.players[0].cash = 1000;
  state.players[0].position = 8;
  const tiles = view(state).board;
  assert.deepEqual(tiles[7].chain, [7,9,10,11]);
  assert.deepEqual(tiles[1].chain, [23,1]);
  assert.deepEqual(tiles[23].chain, [23,1]);
  assert.deepEqual(tiles[10].chain, [7,9,10,11]);
  const fee = 2*16 + 2*18 + 38 + 2*22;
  assert.equal(tiles[10].chainRent, fee);
  assert.equal(tiles[10].buyoutPrice, 300);

  const insufficient = structuredClone(state);
  insufficient.players[0].cash = 37;
  const poor = act(insufficient,'use-compass-2').state;
  assert.equal(poor.players[0].cash,0);
  assert.equal(poor.players[1].cash,startingCash+37);
  assert.ok(!ids(poor).includes('buyout'));
  assert.match(poor.message,/余款免收/);
  insufficient.players[0].cash = fee + tiles[10].buyoutPrice - 1;
  const afterFee = act(insufficient,'use-compass-2').state;
  assert.equal(afterFee.players[0].cash,299);
  assert.equal(afterFee.current,1);
  assert.throws(()=>act(afterFee,'buyout'),/不可用/);

  const land = act(state,'use-compass-2').state;
  assert.deepEqual(land.trail.at(-1).cashChanges, [{seat:0,delta:-fee},{seat:1,delta:fee}]);
  assert.equal(land.phase,'buyout');
  assert.deepEqual(ids(land),['buyout','pass','end-season']);
  assert.deepEqual(land.shops[10],{owner:1,level:2});
  assert.deepEqual(act(land,'pass').state.shops,land.shops);

  const sold = act(JSON.parse(JSON.stringify(land)),'buyout').state;
  assert.equal(sold.players[0].cash,1000-fee-300);
  assert.equal(sold.players[1].cash,startingCash+fee+300);
  assert.deepEqual(sold.shops[10],{owner:0,level:2});
  const frame = sold.trail.at(-1), end = view(sold);
  assert.equal(frame.event.kind,'buyout');
  assert.deepEqual(frame.cashChanges,[{seat:0,delta:-300},{seat:1,delta:300}]);
  assert.deepEqual(frame.shop,{id:10,owner:0,level:2});
  assert.deepEqual(frame.shopUpdates.map(plot=>plot.id),[7,9,10,11]);
  assert.deepEqual(frame.shopUpdates.find(plot=>plot.id === 11).chain,[11]);
  assert.equal(end.board[10].buyoutPrice,300);
  assert.equal(end.board[9].rent,18);
  assert.equal(end.board[10].chainRent,undefined);
  assert.equal(end.players[0].netWorth, sold.players[0].cash+150);
  assert.equal(end.players[0].netWorth+end.players[1].netWorth,view(land).players.reduce((sum,p)=>sum+p.netWorth,0));
});

test('落到集市才可买一枚遥控骰，收入先结、买完换席，经过和岔路均不进货', () => {
  const state = newGame(duel, 29);
  assert.deepEqual(state.players.map(player => player.inventory), [{compass:1},{compass:1}]);
  assert.deepEqual(view(state).items.map(item => [item.id,item.name,item.price]), [['compass','遥控骰',24],['barrier','路障',48]]);
  assert.throws(() => act(state,'stock-compass'), /不可用/);
  assert.throws(() => act(state,'use-wind'), /不可用/);
  const landed = act(state,'use-compass-6').state;
  assert.equal(landed.phase,'market');
  assert.deepEqual(ids(landed),['stock-compass','stock-barrier','pass','end-season']);
  assert.equal(landed.players[0].cash,startingCash+18);
  assert.equal(landed.players[0].inventory.compass,0);
  const bought = act(landed,'stock-compass').state;
  assert.deepEqual(bought.players[0].inventory,{compass:1});
  assert.equal(bought.players[0].cash,startingCash+18-24);
  assert.equal(bought.current,1);
  assert.equal(bought.trail.at(-1).move,undefined);
  assert.throws(() => act(bought,'stock-compass'), /不可用/);
  const passed = act(landed,'pass').state;
  assert.equal(passed.current,1);
  assert.deepEqual(passed.players[0],landed.players[0]);
  state.players[0].position = 5;
  const fork = act(state,'use-compass-2').state;
  assert.deepEqual(ids(fork), ['street','ferry','end-season']);
  assert.equal(act(fork,'street').state.phase, 'buy');
  assert.equal(fork.players[0].cash,startingCash);
  state.players[0].cash = 5;
  const poor = act(state,'use-compass-1').state;
  assert.equal(poor.players[0].cash,23);
  assert.equal(poor.current,1);
});

test('旧桌回送的旧道具操作只更新行动列表，旧收购价必须确认，回放原样保存', () => {
  const legacy = newGame(duel, 29);
  delete legacy.rulesVersion;
  legacy.players[0].inventory = {wind:1,compass:0};
  legacy.trail = [{seq:1,seat:0,round:1,move:{from:22,path:[23,0],kind:'roll',roll:true,dice:[1,2,3]}}];
  legacy.seq = 1;
  const original = structuredClone(legacy);
  for (const id of ['use-wind','stock-wind','stock-compass']) {
    const refreshed = act(legacy,id).state;
    assert.deepEqual(legacy,original);
    assert.equal(refreshed.seed,legacy.seed);
    assert.equal(refreshed.current,0);
    assert.equal(refreshed.players[0].cash,startingCash);
    assert.deepEqual(refreshed.players[0].inventory,{compass:0});
    assert.deepEqual(refreshed.trail[0],legacy.trail[0]);
    assert.deepEqual(view(refreshed).actions,[{id:'roll',label:'掷骰子',forced:true},{id:'end-season',label:'提前结束本局'}]);
    assert.throws(() => act(refreshed,id),/不可用/);
  }
  legacy.phase = 'buyout';
  legacy.players[0].position = 1;
  legacy.shops[1] = {owner:1,level:2};
  const quote = act(legacy,'buyout').state;
  assert.match(quote.message,/174 贝币/);
  assert.deepEqual(quote.shops,legacy.shops);
  assert.equal(quote.players[0].cash,startingCash);
  assert.equal(act(quote,'buyout').state.players[0].cash,startingCash-174);
  legacy.players[0].cash = 140;
  const unaffordable = act(legacy,'buyout').state;
  assert.deepEqual(ids(unaffordable),['pass','end-season']);
  assert.equal(unaffordable.players[0].cash,140);
});

test('租金耗尽现金，当步释放全桌各街区的产权和等级，后续轮次跳过出局席', () => {
  const state = newGame({inviteWhale:true,botCount:1},9);
  state.current = 1;
  state.players[1].cash = 10;
  state.shops[1] = {owner:2,level:1};
  for (const id of [7,9,10,11,23]) state.shops[id] = {owner:1,level:2};
  const rented = act(state,'use-compass-1').state;
  const frame = rented.trail.at(-1);
  assert.equal(rented.current,2);
  assert.equal(rented.round,1);
  assert.equal(rented.players[1].eliminated,true);
  assert.equal(rented.players[2].cash,startingCash+10);
  assert.deepEqual(frame.eliminatedSeats,[1]);
  assert.deepEqual(frame.shopUpdates.map(({id,owner,level}) => [id,owner,level]),
    [7,9,10,11,23].map(id => [id,null,0]));
  assert.deepEqual(view(rented).players.map(player => [player.seat,player.eliminated,player.shopCount]),
    [[0,false,0],[1,true,0],[2,false,1]]);
  assert.deepEqual(modelView(view(rented)).出局席,[1]);
  let turn = act(rented,'use-compass-1').state;
  assert.equal(turn.phase,'upgrade');
  turn = act(turn,'pass').state;
  assert.equal(turn.current,0);
  assert.equal(turn.round,2);
  turn.players[0].position = 8;
  turn = act(turn,'use-compass-1').state;
  assert.equal(turn.phase,'buy');
  assert.deepEqual(view(turn).board[9].level,0);
  turn = act(turn,'buy').state;
  assert.deepEqual(turn.shops[9],{owner:0,level:1});
  assert.equal(turn.current,2);
  assert.equal(turn.round,2);
});

test('只有一个席位存活就提前结算；单人精确花光立即失败；满价收购仍然给原业主全款', () => {
  const buy = newGame(solo,1);
  buy.players[0].cash = board[1].price;
  buy.players[0].position = 1;
  buy.phase = 'buy';
  assert.match(view(buy).actions[0].label,/出局/);
  const failed = act(buy,'buy').state;
  assert.equal(failed.phase,'finished');
  assert.equal(failed.round,1);
  assert.match(failed.message,/未达成/);
  assert.ok(failed.shops.every(slot => slot === null));
  assert.equal(view(failed).players[0].netWorth,0);
  const duelTable = newGame(duel,1);
  duelTable.phase = 'buyout';
  duelTable.players[0].position = 1;
  duelTable.players[0].cash = 2 * (board[1].price + board[1].upgradeCosts[0]);
  duelTable.shops[1] = {owner:1,level:2};
  duelTable.shops[2] = {owner:1,level:1};
  const sale = act(duelTable,'buyout').state;
  assert.equal(sale.phase,'finished');
  assert.equal(sale.current,1);
  assert.equal(sale.players[0].cash,0);
  assert.equal(sale.players[1].cash,startingCash+174);
  assert.equal(sale.shops[1],null);
  assert.deepEqual(sale.shops[2],duelTable.shops[2]);
  assert.deepEqual(sale.trail.at(-1).shop,{id:1,owner:null,level:0});
  assert.match(sale.message,/鲸鲸.*提前获胜/);
  assert.deepEqual(view(sale).rankings.map(row => [row.seat,row.rank]),[[1,1],[0,2]]);
  assert.deepEqual(ids(sale),[]);
});

test('集市采购、扩建、船费以及事件每次扣款到零都即时退场，出局后不能再领沿途收益或奖金', () => {
  const market = newGame(duel,1);
  market.players[0].cash = 6;
  const reached = act(market,'use-compass-6').state;
  assert.equal(reached.players[0].cash,24);
  const purchased = act(reached,'stock-compass').state;
  assert.equal(purchased.players[0].eliminated,true);
  assert.equal(purchased.phase,'finished');

  const shop = newGame(duel,1);
  shop.phase = 'upgrade';
  shop.shops[1] = {owner:0,level:1};
  shop.players[0].position = 1;
  shop.players[0].cash = board[1].upgradeCosts[0];
  const upgraded = act(shop,'upgrade').state;
  assert.equal(upgraded.shops[1],null);
  assert.equal(upgraded.players[0].eliminated,true);

  const ferry = newGame(duel,seedFor(dice => dice.total >= 10));
  ferry.players[0].cash = 18;
  ferry.players[0].position = 6;
  const choice = act(ferry,'roll').state;
  assert.deepEqual(ids(choice),['street','ferry','end-season']);
  assert.equal(bot(choice),'street');
  const broke = act(choice,'ferry').state;
  assert.equal(broke.phase,'finished');
  assert.equal(broke.players[0].position,6);
  assert.equal(broke.players[0].cash,0);
  assert.equal(broke.trail.at(-1).move,undefined);
  assert.deepEqual(broke.trail.at(-1).cashSteps,[{step:0,seat:0,delta:-18}]);
  const event = newGame(duel,9);
  event.phase = 'event';
  event.eventId = 'regatta';
  event.players[0].position = 15;
  event.players[0].cash = 12;
  const lost = act(event,'accept').state;
  assert.equal(lost.phase,'finished');
  assert.equal(lost.seed,event.seed);
  assert.equal(lost.players[0].cash,0);
  assert.deepEqual(lost.trail.at(-1).eliminatedSeats,[0]);
  assert.ok(!lost.message.includes('奖金'));
});

test('旧桌迁移及时释放零余额席位，保留存活玩家的待选事件与历史', () => {
  const state = newGame({inviteWhale:true,botCount:1},19);
  delete state.rulesVersion;
  state.phase = 'event';
  state.eventId = 'radio';
  state.players[0].position = 3;
  state.players[1].cash = 0;
  state.shops[11] = {owner:1,level:3};
  const migrated = act(state,'collect').state;
  assert.equal(migrated.phase,'event');
  assert.equal(migrated.eventId,'radio');
  assert.equal(migrated.current,0);
  assert.equal(migrated.players[0].cash,startingCash);
  assert.equal(migrated.shops[11],null);
  assert.equal(act(migrated,'collect').state.current,2);
  const fromRetired = act({...state,current:1},'collect').state;
  assert.equal(fromRetired.current,2);
  assert.equal(fromRetired.phase,'roll');
  assert.equal(fromRetired.eventId,undefined);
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
  assert.deepEqual(summary.地图[1], ['船票小亭',0,2,20,174]);
  assert.deepEqual(summary.地图[22], ['潮纹陶社',1,2,50,388]);
  assert.deepEqual(summary.地图[4], ['海盐冰室',75,14]);
  assert.deepEqual(summary.连铺.街段, [[[1,2],32]]);
  assert.deepEqual(summary.席况[1], [0,700,894,1,{'1号鲸鲸（本席）':{'可抵店费':10}}]);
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
    assert.doesNotMatch(packed, /"seed"|私有内容|"trail"|"lastMove"|"shopUpdates"|"board"|"current"|"actions"/);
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
  assert.deepEqual(modelView(legacy).席况[1][3],0);
  for (const mode of ['postgame','reflection']) {
    const finished = modelView({...first, finished:true, phase:'finished'}, {seat:1,mode});
    assert.equal(finished.地图, undefined);
    assert.equal(finished.最终持铺.length,3);
    assert.deepEqual(finished.最终持铺.at(-1), {格:22,店:'潮纹陶社',席:1,级:2});
  }
});

test('唯一的掷骰、保留现金和领款可自动执行，有额外选项时由玩家决定', () => {
  const state = newGame(duel, 6);
  state.current = 1;
  state.players[1].cash = 0;
  assert.ok(view(state).actions.every(action => !action.forced));
  delete state.players[1].inventory;
  assert.deepEqual(view(state).actions,[{id:'roll', label:'掷骰子', forced:true}]);
  state.players[1].cash = 16;
  assert.deepEqual(view(state).actions,[{id:'roll',label:'掷骰子',forced:true}]);
  state.players[1].position = 1;
  state.phase = 'buy';
  assert.deepEqual(view(state).actions,[{id:'pass', label:'保留现金', forced:true}]);
  state.players[1].cash = 120;
  assert.ok(view(state).actions.every(action => !action.forced));
  state.phase = 'buyout';
  state.shops[1] = {owner:0,level:1};
  assert.deepEqual(ids(state),['buyout','pass','pass@1']);
  assert.ok(view(state).actions.every(action => !action.forced));
  state.phase = 'event';
  state.eventId = 'radio';
  state.players[1].cash = 7;
  assert.deepEqual(ids(state),['collect']);
  assert.equal(view(state).actions[0].forced, true);
  state.players[1].cash = 8;
  assert.deepEqual(ids(state),['collect','accept']);
  assert.ok(view(state).actions.every(action => !action.forced));
});

test('鲸鲸自选骰子和开店条件，计划只办理同一回合的下一次普通买入', () => {
  const plan = {kind:'buy-empty', tiles:[2,5], maxPrice:85, keepCash:235};
  for (const [seed,action,position] of [[1,'roll',5], [0,'use-compass-2',2]]) {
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

test('遥控骰可选定紧接的沿街或捷径，普通骰和未授权的岔口仍分步决定', () => {
  for (const [round,from,junction,shortcut] of [[5,6,6,'ferry'],[11,4,6,'ferry'],[6,15,18,'bridge']]) {
    const state = newGame(duel,1);
    Object.assign(state,{current:1,round});
    state.players[1].position = from;
    const before = view(state), offered = turnPlanSpec(before,{seat:1});
    const eligible = [1,2,3,4,5,6].filter(n => from + n > junction);
    assert.deepEqual(offered.compassRoute.steps,eligible);
    assert.deepEqual(before.actions.filter(a => !a.id.includes('@')).map(a => a.id),
      ['roll', ...[1,2,3,4,5,6].map(n => `use-compass-${n}`)]);
    if (round === 11) assert.ok(offered.eligibleTiles.includes(5),'不同骰法可选择已有的空铺买入授权');
    for (const action of before.actions.map(a => a.id)) {
      const fork = act(state,action).state, after = view(fork);
      for (const route of ['street',shortcut]) {
        const plan = {kind:'compass-route',route};
        const decision = resolveTurnPlan(before,after,{seat:1,action,plan});
        if (!eligible.some(n => action.split('@')[0] === `use-compass-${n}`)) assert.equal(decision,null);
        else {
          assert.equal(decision,route);
          const landing = act(fork,decision).state;
          const target = route === 'street' ? after.routeChoice.streetTo : after.routeChoice.shortcutTo;
          assert.equal(landing.players[1].position,target);
          assert.equal(resolveTurnPlan(before,view(landing),{seat:1,action,plan}),null);
        }
      }
      assert.equal(resolveTurnPlan(before,after,{seat:1,action}),null);
    }
    const legacy = {...before,items:[{id:'wind'},{id:'compass'}]};
    assert.equal(turnPlanSpec(legacy,{seat:1})?.compassRoute,undefined);
    state.players[1].inventory.compass = 0;
    assert.equal(turnPlanSpec(view(state),{seat:1})?.compassRoute,undefined);
    state.players[1].inventory.compass = 1;
    state.players[1].cash = 5;
    assert.equal(turnPlanSpec(view(state),{seat:1})?.compassRoute,undefined);
  }
});

test('遥控选路授权须匹配真实骰点、岔口、可选落点及当前财产', () => {
  const state = newGame(duel,1);
  state.current = 1;
  state.players[1].position = 5;
  const action = 'use-compass-4', plan = {kind:'compass-route',route:'ferry'};
  const before = view(state), after = view(act(state,action).state);
  const resolve = (to, changes) => resolveTurnPlan(before,to,{seat:1,action,plan,...changes});
  assert.equal(resolve(after),'ferry');
  for (const changes of [{seat:0},{action:'roll'},{action:'use-compass-2'},{plan:{}},
    {plan:{...plan,route:'bridge'}},{plan:{...plan,route:'pass'}},{plan:{...plan,alsoBuy:true}}]) {
    assert.equal(resolve(after,changes),null);
  }
  for (const alter of [d => {d.seq++;}, d => {d.round++;}, d => {d.routeChoice.remaining--;},
    d => {d.routeChoice.shortcutTo++;}, d => {d.routes[0].fare++;}, d => {d.actions.pop();},
    d => {d.trail.at(-1).move.path=[];}, d => {d.trail.at(-1).event={};}, d => {d.dice=[2];},
    d => {d.players[1].cash++;}, d => {d.players[0].marketBonus=75;}, d => {d.players[1].inventory.compass++;},
    d => {d.board[18].kind='event';}]) {
    const changed = structuredClone(after);
    alter(changed);
    assert.equal(resolve(changed),null);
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

test('岔路、收购、事件、途中收款及集市保留重新决策的机会', () => {
  const plan = {kind:'buy-empty', tiles:'any', maxPrice:320, keepCash:0};
  const cases = [
    {from:5, action:'use-compass-3', phase:'route'},
    {from:0, action:'use-compass-2', owner:0, phase:'buyout'},
    {from:0, action:'use-compass-2', owner:1, phase:'upgrade'},
    {from:0, action:'use-compass-3'},
    {from:23, action:'use-compass-3', phase:'buy'},
    {from:0, action:'use-compass-6', phase:'market'},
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
  let markets = 0;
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
      if (state.phase === 'market') markets++;
    }
    state = act(state, action).state;
  }
  assert.equal(rolls,18);
  assert.ok(markets > 0);
  assert.ok(forced > 0);
  assert.ok(summaryChars < fullChars / 4);
  t.diagnostic(`种子 1，共 ${turns} 次鲸鲸行动、${rolls} 次开骰，机械动作 ${forced} 次。局面 JSON 完整 ${fullChars} 字符，摘要连同平台控制字段和席位 ${summaryChars} 字符。`);
});
