/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {newGame, act, view, modelView, bot, turnPlanSpec, resolveTurnPlan} from '../src/engine.mjs';

function table(position = 0, mapId = 'harbor') {
  const state = newGame({inviteWhale:true, botCount:1, mapId},1);
  state.current = 1;
  state.players[1].position = position;
  state.players[1].inventory.barrier = 1;
  return state;
}
function choiceTiles(state) {
  return view(state).actions.filter(option => option.id.startsWith('place-barrier-')).map(option => option.tileId);
}

test('集市卖一个路障收双倍骰价，旧背包可首次补货，付清会出局', () => {
  const state = table(6);
  delete state.players[1].inventory.barrier;
  state.phase = 'market';
  const [die,barrier] = view(state).items;
  assert.equal(barrier.price, die.price * 2);
  state.players[1].cash = barrier.price - 1;
  assert.throws(() => act(state,'stock-barrier'), /不可用/);
  state.players[1].cash++;
  const exact = view(state);
  assert.equal(modelView(exact).路障补货.付清将出局,true);
  assert.equal(act(state,'stock-barrier').state.players[1].eliminated,true);
  state.players[1].cash = 100;
  const bought = act(state,'stock-barrier').state;
  assert.equal(bought.players[1].cash,52);
  assert.equal(bought.players[1].inventory.barrier,1);
  assert.equal(bought.current,2);
  assert.equal(state.players[1].cash,100);
});

test('只列自身和沿街前后三格，跨零点、排除已有路障，自身停留无掷骰及过码头款', () => {
  const state = table();
  assert.deepEqual(choiceTiles(state), [21,22,23,0,1,2,3]);
  state.barriers = [{tile:2,seat:0}];
  assert.deepEqual(choiceTiles(state), [21,22,23,0,1,3]);
  for (const id of ['place-barrier-4','place-barrier-2','place-barrier-24']) assert.throws(() => act(state,id),/不可用/);
  const rest = act(state,'place-barrier-0').state;
  assert.deepEqual(rest.barriers,state.barriers);
  assert.deepEqual(rest.trail.at(-1).move.path,[]);
  assert.deepEqual(rest.trail.at(-1).barrierHit,{tile:0,seat:1});
  assert.equal(rest.diceSeat,null);
  assert.equal(rest.players[1].cash,state.players[1].cash);
  assert.deepEqual(rest.dice,[]);
  assert.equal(rest.seed,state.seed);
  assert.equal(rest.current,2);
  assert.equal(rest.players[1].inventory.barrier,0);
});

test('原地停留照常开店或结算；走到的首位触发者也可以是自己', () => {
  const state = table(1);
  const rest = act(state,'place-barrier-1').state;
  assert.equal(rest.phase,'buy');
  assert.equal(act(rest,'buy').state.shops[1].owner,1);
  state.players[1].position = 6;
  const market = act(state,'place-barrier-6').state;
  assert.equal(market.phase,'market');
  assert.equal(market.players[1].cash,338);
  state.players[1].position = 0;
  state.shops[1] = {owner:0,level:1};
  state.barriers = [{tile:2,seat:0}];
  const hit = act(state,'place-barrier-1').state;
  assert.equal(hit.dice.length,2);
  assert.deepEqual(hit.trail.at(-1).move.path,[1]);
  assert.deepEqual(hit.trail.at(-1).barrierPlaced,hit.trail.at(-1).barrierHit);
  assert.deepEqual(hit.barriers,state.barriers);
  assert.equal(hit.players[1].cash,310);
  assert.equal(hit.players[0].cash,330);
  assert.equal(hit.phase,'buyout');
  assert.throws(() => act(hit,'use-compass-1'),/不可用/);
});

test('放在后方会留到其他玩家首度经过，恢复存档还在，截停后下回合可继续走', () => {
  let state = table(10);
  state.players[2].position = 7;
  state = act(state,'place-barrier-9').state;
  assert.deepEqual(view(state).barriers,[{tile:9,seat:1}]);
  while (state.current === 1) state = act(state,bot(state)).state;
  state = JSON.parse(JSON.stringify(state));
  const hit = act(state,'use-compass-6').state;
  assert.equal(hit.current,2);
  assert.equal(hit.phase,'buy');
  assert.deepEqual(hit.trail.at(-1).move.path,[8,9]);
  assert.deepEqual(hit.barriers,[]);
  assert.equal(hit.players[2].position,9);
  let bought = act(hit,'buy').state;
  assert.equal(bought.shops[9].owner,2);
  while (bought.current !== 2) {
    bought = act(bought,bot(bought)).state;
  }
  assert.ok(act(bought,'roll').state.trail.at(-1).move.path.length > 0);
});

test('路障落在岔口直接结算；经过岔口后仅踩到所选路段上的障碍', () => {
  for (const [mapId,from,exit] of [['harbor',6,15],['island',3,12]]) {
    const state = table(from - 1,mapId);
    state.barriers = [{tile:from,seat:2}];
    assert.equal(turnPlanSpec(view(state),{seat:1})?.compassRoute,undefined);
    const junctionHit = act(state,'use-compass-3').state;
    assert.equal(junctionHit.players[1].position,from);
    assert.notEqual(junctionHit.phase,'route');
    assert.deepEqual(junctionHit.barriers,[]);
    for (const [id,target] of [['street',from+1],['ferry',exit]]) {
      state.barriers = [{tile:from+1,seat:2},{tile:exit,seat:0}];
      const before = view(state);
      const action = 'use-compass-5';
      const fork = act(state,action).state, atFork = view(fork);
      assert.equal(fork.phase,'route');
      assert.equal(atFork.routeChoice.streetTo,from+1);
      assert.equal(atFork.routeChoice.shortcutTo,exit);
      assert.deepEqual(modelView(atFork).岔路落点.捷径,exit);
      assert.match(modelView(atFork).路线收支[id === 'street' ? 0 : 1],/路障截停/);
      assert.equal(resolveTurnPlan(before,atFork,{seat:1,action,plan:{kind:'compass-route',route:id}}),id);
      const landing = act(fork,id).state;
      assert.deepEqual(landing.trail.at(-1).move.path,[target]);
      assert.deepEqual(landing.barriers,state.barriers.filter(block => block.tile !== target));
    }
    state.players[1].position = from;
    state.players[1].cash = view(state).routes.find(route => route.open).fare;
    const fork = act(state,'use-compass-3').state;
    const broke = act(fork,'ferry').state;
    assert.deepEqual(broke.barriers,state.barriers);
    assert.equal(broke.players[1].eliminated,true);
  }
});

test('恰好走到同样消障，只有真正走过码头才派钱，预览与实际回执一致', () => {
  for (const [tile,gain] of [[23,0],[0,75],[1,75]]) {
    const state = table(22);
    state.barriers = [{tile,seat:2}];
    const step = tile === 23 ? 1 : 5;
    const receipt = view(state).骰面速查.逐步落点[step-1];
    assert.match(receipt,/路障截停/);
    assert.equal(receipt.includes('码头+'),gain > 0);
    const result = act(state,'use-compass-' + step).state;
    assert.equal(result.players[1].cash-state.players[1].cash,gain);
    assert.equal(result.players[1].position,tile);
    assert.deepEqual(result.barriers,[]);
  }
});

test('同一盘面算清放障前后的风险，保留全部合法选项，不读种子或多问一次落点', () => {
  const state = table();
  state.players[1].inventory.compass = 0;
  state.players[2].position = 20;
  state.shops[22] = {owner:1,level:3};
  const publicDesk = view(state);
  const summary = modelView(publicDesk);
  assert.deepEqual(summary.路障选点.选点.map(row => row[0]),choiceTiles(state));
  assert.deepEqual(summary.路障选点.选点,modelView(view({...state,seed:999})).路障选点.选点);
  assert.equal(publicDesk.actions.some(a => a.id.startsWith('use-compass-')),false);
  assert.deepEqual(summary.路障选点.选点.find(row => row[0]===1),[1,36,320,0,0]);
  assert.deepEqual(summary.路障选点.选点.find(row => row[0]===22),[22,0,null,36,84]);
  assert.match(summary.路障选点.选点.find(row => row[0]===0)[2],/落地余320/);
  const trigger = act(state,'place-barrier-1').state;
  assert.equal(trigger.seq,1);
  assert.equal(trigger.phase,'buy');
  assert.deepEqual(trigger.trail.at(-1).move.path,[1]);
  const before = view({...state,barriers:[{tile:1,seat:2}]});
  assert.deepEqual(turnPlanSpec(before,{seat:1}).eligibleTiles,[1]);
  const after = view(act({...state,barriers:before.barriers},'roll').state);
  const plan = {kind:'buy-empty',tiles:[1],maxPrice:55,keepCash:100};
  assert.equal(resolveTurnPlan(before,after,{seat:1,action:'roll',plan}),'buy');
  assert.equal(resolveTurnPlan(before,{...after,barriers:before.barriers},{seat:1,action:'roll',plan}),null);
  delete state.players[1].inventory.barrier;
  assert.equal(modelView(view(state)).路障选点,undefined);
});

test('机器人会为可拦住对手的高租金店买路障再布置', () => {
  const state = table(18);
  state.current = 2;
  state.players[2].position = 18;
  state.players[0].position = 13;
  state.shops[16] = {owner:2,level:3};
  state.phase = 'market';
  assert.equal(bot(state),'stock-barrier');
  const stock = act(state,bot(state)).state;
  stock.current = 2;
  assert.equal(bot(stock),'place-barrier-16');
  assert.equal(act(stock,bot(stock)).state.trail.at(-1).barrierPlaced.tile,16);
});

test('鲸鲸可在放障时按自己的预算预授权开店，脚下或截停落点仍逐笔复核', () => {
  const state = table(1);
  state.players[1].inventory.compass = 0;
  const before = view(state);
  const spec = turnPlanSpec(before,{seat:1});
  assert.ok(spec.eligibleTiles.includes(1));
  assert.ok(spec.eligibleTiles.includes(2));
  for (const id of [1,2]) {
    const action = 'place-barrier-' + id;
    const after = view(act(state,action).state);
    const plan = {kind:'buy-empty',tiles:[id],maxPrice:100,keepCash:200};
    const check = (target,clause) => resolveTurnPlan(before,target,{action,seat:1,plan:clause});
    assert.equal(check(after,plan),'buy');
    assert.equal(check(after,{...plan,keepCash:300}),null);
    const changed = structuredClone(after);
    changed.trail.at(-1).barrierPlaced.seat = 0;
    assert.equal(check(changed,plan),null);
  }
});
