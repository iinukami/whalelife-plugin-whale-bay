/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { news } from '../src/board.mjs';
import { act, modelView, newGame, view } from '../src/engine.mjs';

function drawEvent(card, {cash = 73, limit = 18, round = 3} = {}) {
  for (let seed = 0; seed < 50; seed++) {
    const state = newGame({inviteWhale:true,botCount:0,roundLimit:limit},seed);
    state.current = 1;
    state.round = round;
    state.shops[1] = {owner:0,level:1};
    Object.assign(state.players[0],{rentCredit:99,marketBonus:95,pierBonus:91});
    Object.assign(state.players[1],{position:card.tile - 1,cash,purchaseTarget:2,rentCredit:4,marketBonus:6,pierBonus:8});
    const drawn = act(state,'use-compass-1').state;
    if (drawn.phase === 'event' && drawn.eventId === card.id) return drawn;
  }
  assert.fail('未抽到事件 ' + card.title);
}

test('事件首读与实际收款、券累计一致，保留故事、购地心愿和本桌赛程', () => {
  for (const card of news.filter(item => item.offer && item.bonus !== 'race')) {
    const state = drawEvent(card,{round:18});
    const desk = view(state);
    const quote = modelView(desk, {recentActionTexts:[desk.message]});
    assert.equal(quote.地图,undefined);
    assert.ok(quote.rules.length < desk.rules.length);
    assert.equal(quote.缘由,undefined);
    assert.equal(modelView(desk).缘由,card.body);
    assert.equal(quote.事件,card.title);
    assert.equal(quote.购地心愿.店,desk.board[2].name);
    assert.equal(quote.本席后续最多行动轮数,0);
    assert.equal(quote.领取后现金,act(state,'collect').state.players[1].cash);
    const after = act(state,'accept').state.players[1];
    assert.equal(quote.接受.付款后现金,after.cash);
    assert.equal(quote.接受.本席券.已有,state.players[1][card.bonus]);
    assert.equal(quote.接受.本席券.接受后,after[card.bonus]);
    if (card.bonus === 'rentCredit') assert.equal(quote.接受.对手名下店数,1);
    assert.deepEqual(quote.各席当前净资产,desk.players.map(p => p.netWorth));
    const oldView = {...desk, lastEvent:null};
    assert.equal(modelView(oldView).地图.length,24);
  }
});

test('纸帆赛只报已知胜负概率和两种余额；押光即时出局，付不起只展示领取', () => {
  const card = news.find(item => item.bonus === 'race');
  const state = drawEvent(card,{limit:null});
  const desk = view(state);
  const quote = modelView(desk);
  assert.match(quote.rules,/无限生存/);
  assert.equal(quote.本席后续最多行动轮数,undefined);
  const balances = new Set();
  for (let seed = 0; seed < 20; seed++) {
    const before = {...state,seed};
    assert.deepEqual(modelView(view(before)),quote);
    balances.add(act(before,'accept').state.players[1].cash);
  }
  const result = quote.接受.赛后现金;
  assert.equal(balances.size,2);
  assert.deepEqual(balances,new Set([result.五成获胜,result.五成落败]));
  assert.equal(result.平均,(result.五成落败 + result.五成获胜) / 2);
  const empty = drawEvent(card,{cash:card.cost});
  assert.deepEqual(modelView(view(empty)).接受,{付款后现金:0,结果:'当场出局，名下地产清空。'});
  assert.equal(act(empty,'accept').state.players[1].eliminated,true);
  const short = drawEvent(card,{cash:card.cost - 1});
  assert.deepEqual(view(short).actions.map(a => a.id),['collect']);
  assert.equal(modelView(view(short)).接受,undefined);
});
