/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, bot, modelView, newGame, view } from '../src/engine.mjs';
import { tableSetup } from '../src/table-setup.mjs';

const duel = {inviteWhale:true, botCount:0};

test('两张地图在同一进程交错走棋，各自实走、预测和心愿采用本图捷径', () => {
  const island = newGame({...duel, mapId:'island'}, 4);
  const harbor = newGame(duel, 4);
  for (const state of [island, harbor]) {
    state.current = 1;
    state.players[1].position = 2;
    state.players[1].purchaseTarget = 13;
  }
  const desk = view(island);
  assert.equal(desk.mapName,'环岛商路');
  assert.equal(view(harbor).routes.find(r => r.open).from,6);
  assert.deepEqual(modelView(desk).捷径, {名:'灯塔邮船',从:3,到:12,费:10});
  assert.match(JSON.stringify(modelView(desk).购地心愿), /灯塔邮船/);
  const fork = act(island,'use-compass-3').state;
  assert.deepEqual(view(fork).routeChoice, {routeId:'ferry', remaining:2, streetTo:5, shortcutTo:13});
  const arrived = act(fork,'ferry').state;
  assert.equal(arrived.players[1].cash,310);
  assert.equal(arrived.players[1].position,13);
  assert.equal(arrived.phase,'buy');
  const ordinary = act(harbor,'use-compass-3').state;
  assert.equal(ordinary.players[1].position,5);
  assert.equal(ordinary.players[1].cash,320);
  island.round = 2;
  island.players[1].position = 19;
  const bridge = act(island,'use-compass-2').state;
  assert.ok(view(bridge).actions.some(action => action.id === bot(bridge)));
  const crossed = act(bridge,'bridge').state;
  assert.equal(crossed.players[1].position,7);
  assert.equal(crossed.players[1].cash,304);
});

test('每图可打一轮、跑到第19轮及在生存赛最后一人时收桌；旧局仍按18轮', () => {
  for (const mapId of ['harbor','island']) {
    for (const limit of [1,19,null]) {
      const state = newGame({...duel, mapId, roundLimit:limit}, 5);
      state.current = 1;
      state.round = limit === 1 ? 1 : 18;
      state.phase = 'buy';
      state.players[1].position = 1;
      let ended = act(state,'pass').state;
      if (limit === 1) {
        assert.equal(ended.phase,'finished');
        assert.equal(ended.round,1);
      } else {
        assert.equal(ended.round,19);
        assert.equal(ended.phase,'roll');
        assert.equal(view(JSON.parse(JSON.stringify(ended))).rounds,limit);
        ended.players[0].position = 1;
        ended.players[0].cash = 55;
        ended.phase = 'buy';
        if (limit === null) assert.match(modelView(view(ended)).胜负,/最后/);
        ended = act(ended,'buy').state;
        assert.equal(ended.phase,'finished');
        assert.equal(ended.current,1);
        assert.equal(view(ended).rankings[0].seat,1);
        assert.equal(ended.shops[1],null);
      }
    }
  }
  const old = newGame(duel,6);
  delete old.mapId; delete old.roundLimit;
  old.current = 1; old.round=18; old.phase='buy'; old.players[1].position=1;
  assert.equal(view(old).rounds,18);
  assert.equal(view(old).mapId,'harbor');
  assert.equal(act(old,'pass').state.phase,'finished');
  for (const limit of [0,1.5,-3,Number.MAX_SAFE_INTEGER+1]) assert.throws(() => newGame({...duel,roundLimit:limit}), /正整数/);
  assert.throws(() => newGame({botCount:0,roundLimit:null}), /两位/);
});

test('首个真人动作绑定单桌的设置，并发重试、过期和进入游戏后均不串桌', () => {
  let now = 0;
  const setup = tableSetup(() => now);
  const first = setup.newGame(duel), second = setup.newGame(duel);
  const selected = {key:first.setupKey, mapId:'island', roundLimit:987654};
  setup.stage(selected);
  setup.stage(selected);
  assert.throws(() => setup.stage({...selected,roundLimit:18}), /另一个窗口/);
  const action = 'configure-' + first.setupKey;
  assert.ok(view(first).actions.some(option => option.id === action));
  assert.throws(() => setup.act(second,action), /不可用/);
  const started = setup.act(first,action).state;
  assert.deepEqual(setup.act(first,action).state,started);
  assert.equal(view(started).rounds,987654);
  assert.equal(view(started).mapId,'island');
  assert.equal(started.current,0);
  assert.equal(started.seed,first.seed);
  assert.deepEqual(started.players,first.players);
  assert.throws(() => setup.act(started,action), /不可用/);
  assert.equal(view(setup.act(second,'roll').state).actions.some(a => a.id.startsWith('configure-')),false);
  now += 16 * 60_000;
  assert.throws(() => setup.act(first,action), /重新确认/);
  setup.stage({...selected,roundLimit:null});
  assert.equal(view(setup.act(first,action).state).rounds,null);
});

test('真人可在任一步提前收桌，保留当时盘面并按原记录回放', () => {
  const setup = tableSetup();
  const opening = setup.newGame(duel);
  const ready = newGame({...duel, roundLimit:null}, 4);
  const fork = structuredClone(ready);
  fork.players[0].position = 5;
  const event = {...ready, phase:'event', eventId:'radio'};
  const atShop = (owner) => {
    const state = structuredClone(ready);
    state.shops[1] = {owner,level:1};
    return act(state,'use-compass-1').state;
  };
  const states = [opening, act(fork,'use-compass-2').state, event, act(ready,'use-compass-6').state,
    act(ready,'use-compass-1').state, atShop(0), atShop(1)];
  assert.deepEqual(states.map(s => s.phase), ['roll','route','event','market','buy','upgrade','buyout']);
  for (const state of states) {
    const original = structuredClone(state);
    const before = view(state);
    assert.ok(before.actions.some(action => action.id === 'end-season'));
    const result = setup.act(state, 'end-season');
    assert.deepEqual(state, original);
    assert.deepEqual(result, setup.act(JSON.parse(JSON.stringify(original)), 'end-season'));
    const after = view(result.state);
    assert.equal(after.finished, true);
    assert.equal(after.endReason, 'restart');
    assert.deepEqual(after.actions, []);
    assert.deepEqual(after.players, before.players);
    assert.deepEqual(after.board, before.board);
    assert.deepEqual(after.rankings, before.rankings);
    assert.equal(after.round, before.round);
    assert.equal(result.state.seed, state.seed);
    assert.deepEqual(after.lastMove, before.lastMove);
    assert.deepEqual(after.trail.at(-1), {seq:before.seq+1, seat:before.current, round:before.round});
    assert.match(result.events.join(' '), /提前结束.*未判定胜负/);
    assert.equal(result.state.setupKey, undefined);
    assert.throws(() => setup.act(result.state,'end-season'), /不可用/);
    assert.match(modelView(after,{seat:1, mode:'reflection', recentActionTexts:result.events}).结束原因, /未判定胜负/);
    assert.deepEqual(view(JSON.parse(JSON.stringify(result.state))), after);
  }
});

test('重开属于真人；旧桌结束时不改写资产或触发旧版迁移', () => {
  const old = newGame({inviteWhale:true,botCount:1}, 6);
  delete old.rulesVersion;
  old.players[0].inventory = {wind:1,compass:1};
  old.players[1].cash = 0;
  old.shops[1] = {owner:1,level:2};
  const ended = act(old,'end-season').state;
  assert.deepEqual(ended.players, old.players);
  assert.deepEqual(ended.shops, old.shops);
  assert.equal(ended.endReason, 'restart');
  for (const seat of [1,2]) {
    const state = {...old,current:seat};
    assert.ok(view(state).actions.every(a => !a.id.includes('end-season')));
    assert.throws(() => act(state,'end-season'), /不可用/);
  }
  old.players[0].eliminated = true;
  assert.ok(view(old).actions.every(a => a.id !== 'end-season'));
  assert.throws(() => act(old, 'end-season'), /不可用/);
});

test('整圈同主的每家只收一次，空店、其他业主隔断；捷径不能建立连铺', () => {
  const state = newGame(duel,9);
  const all = view(state).board.filter(tile => tile.kind === 'shop').map(tile => tile.id);
  for (const id of all) state.shops[id] = {owner:0,level:1};
  const tiles = view(state).board;
  for (const id of all) {
    assert.deepEqual(tiles[id].chain,all);
    assert.equal(tiles[id].chainRent,all.reduce((sum, other) => sum + tiles[other].rent,0));
  }
  state.shops[2]=null;
  state.shops[22]={owner:1,level:1};
  assert.deepEqual(view(state).board[1].chain,[23,1]);
  state.shops = state.shops.map(() => null);
  for (const id of [5,16]) state.shops[id]={owner:0,level:1};
  assert.equal(view(state).board[5].chain,undefined);
  assert.equal(view(state).board[16].chain,undefined);
});
