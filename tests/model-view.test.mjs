/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, modelView, newGame, view } from '../src/engine.mjs';

test('岔路只展示实际能落到的地点，逐项核对两图的报价和跨公共格连铺', () => {
  for (const [mapId, from, streetId, shortcutId, neighbors] of [
    ['harbor',6,7,15,[5,9]], ['island',3,4,12,[2,5]],
  ]) {
    for (const phase of ['buy','upgrade','buyout']) {
      const state = newGame({inviteWhale:true, botCount:0, mapId},1);
      state.current = 1;
      Object.assign(state.players[1],{position:from,cash:800});
      for (const id of neighbors) state.shops[id] = {owner:1,level:1};
      if (phase !== 'buy') state.shops[streetId] = {owner:phase === 'upgrade' ? 1 : 0,level:2};
      if (phase !== 'upgrade') state.players[1].purchaseTarget = streetId;
      const fork = act(state,'use-compass-1').state;
      const desk = view(fork);
      const info = modelView(desk,{recentActionTexts:[desk.message]});
      assert.equal(info.phase,'route');
      assert.equal(info.本席现金,800);
      assert.equal(info.地图,undefined);
      assert.equal(info.最近动态,undefined);
      assert.deepEqual(info.目的地.map(site => site.格),[streetId,shortcutId]);
      const arrived = act(fork,'street').state;
      assert.equal(arrived.phase,phase);
      const settled = view(act(arrived,phase).state);
      const shop = settled.board[streetId], quote = info.目的地[0];
      assert.equal(quote.地点,shop.name);
      assert.deepEqual(quote.连铺,shop.chain.map(id => settled.board[id].name));
      assert.equal(quote.成交后整段租金,shop.chainRent);
      assert.ok(info.路线收支[0].includes('→余' + settled.players[1].cash));
      if (phase !== 'upgrade') assert.equal(info.购地心愿.格,streetId);
      assert.equal(modelView(desk,{mode:'chat'}).地图.length,24);
    }
    const poor = newGame({inviteWhale:true, botCount:0, mapId},1);
    poor.current = 1;
    Object.assign(poor.players[1],{position:from,cash:22});
    const short = modelView(view(act(poor,'use-compass-1').state)).目的地[0];
    assert.equal(short.沿街到店还差,view(poor).board[streetId].price - 22);
    assert.equal(short.成交后整段租金,undefined);
  }
});

test('两次选骰之间只有棋子移动时，地图和规则说明保持共同前缀', () => {
  const state = newGame({inviteWhale:true,botCount:0}, 1);
  state.current = 1;
  const before = modelView(view(state));
  const whalePasses = act(act(state,'use-compass-2').state,'pass').state;
  const humanPasses = act(act(whalePasses,'use-compass-1').state,'pass').state;
  const after = modelView(view(humanPasses));

  assert.equal(before.phase, 'roll');
  assert.equal(after.phase, 'roll');
  assert.equal(before.席况[1][0], 0);
  assert.equal(after.席况[1][0], 2);
  const encoded = JSON.stringify(before);
  const mapField = '"地图":' + JSON.stringify(before.地图);
  const mapStart = encoded.indexOf(mapField);
  assert.ok(mapStart > 0);
  const prefix = encoded.slice(0, mapStart + mapField.length);
  assert.ok(prefix.includes('"席况字段"') && prefix.includes('"地图字段"'));
  assert.ok(JSON.stringify(after).startsWith(prefix));
});

test('续玩上一版的缓存棋盘时，鲸鲸看到待确认的新价，原快照保留旧价', () => {
  const state = newGame({inviteWhale:true,botCount:0}, 1);
  state.current = 1;
  state.shops[1] = {owner:0,level:2};
  const cached = view(act(state,'use-compass-1').state);
  const currentQuote = cached.board[1].buyoutPrice;
  const oldQuote = Math.ceil(currentQuote * 0.75);
  cached.board[1].buyoutPrice = oldQuote;
  cached.items.push({id:'wind'});
  assert.equal(modelView(cached).地图[1][4],currentQuote);
  assert.match(modelView(cached).旧桌续玩, /确认才付款/);
  assert.equal(cached.board[1].buyoutPrice,oldQuote);
});

test('开店、收购和扩建的交易首屏按真实付款和整段租金报价', () => {
  for (const action of ['buy','buyout','upgrade']) {
    const state = newGame({inviteWhale:true}, 1);
    state.current = 1;
    Object.assign(state.players[1], {position:9, cash:400, rentCredit:8, purchaseTarget:13});
    // This shop joins two frontages and completes the whale's four-shop district.
    for (const id of [7,9,11]) state.shops[id] = {owner:1,level:1};
    if (action === 'buyout') state.shops[10] = {owner:0,level:2};
    if (action === 'upgrade') state.shops[10] = {owner:1,level:1};
    const arrived = act(state,'use-compass-1').state, desk = view(arrived);
    assert.equal(desk.phase,action);
    const summary = modelView(desk);
    const offer = summary.当前交易;
    assert.equal(summary.地图,undefined);
    assert.equal(summary.席况,undefined);
    assert.ok(summary.rules.length > 0 && summary.rules.length < desk.rules.length);
    assert.equal(summary.本席现金,arrived.players[1].cash);
    assert.equal(summary.购地心愿.店,'海图书局');
    assert.equal(offer.店,'小满酱园');
    if (action === 'buyout') {
      assert.equal(offer.业主,'0号玩家');
      assert.equal(offer.入账资产,150);
      assert.equal(offer.租金已结清,true);
      assert.equal(summary.本席现金,370,'38 租金已有本席券抵 8，付给卖家 30');
    }
    if (action === 'upgrade') assert.equal(offer.当前整段租金,152);
    const after = act(arrived,action).state, plot = view(after).board[10];
    assert.equal(offer.现价,arrived.players[1].cash - after.players[1].cash);
    assert.equal(offer.交易后余额,after.players[1].cash);
    assert.equal(offer.成交后.等级,plot.level);
    assert.equal(offer.成交后.连铺数,plot.chain.length);
    assert.equal(offer.成交后.整段租金,plot.chainRent);
    assert.equal(offer.成交后收租范围,plot.chain.map(id => desk.board[id].name).join('、'));
    assert.equal(plot.chainRent,action === 'buy' ? 152 : 150);
    assert.deepEqual(desk,view(arrived),'试算不会改动快照、产权或合法行动');
    assert.equal(modelView(desk,{mode:'chat'}).地图.length,24,'在同一地点桌聊仍可谈全图');
  }
});

test('花铺和隔街的自家店分开收租，唱片行扩建按结算口径显示资金变化', () => {
  const state = newGame({inviteWhale:true}, 1);
  state.current = 1;
  state.phase = 'buy';
  Object.assign(state.players[1], {position:7,cash:239});
  state.shops[19] = {owner:1,level:1};
  state.shops[22] = {owner:1,level:1};
  const flower = modelView(view(state)).当前交易;
  assert.equal(flower.店,'贝壳花铺');
  assert.equal(flower.成交后收租范围,'仅本店，单独收租');
  assert.equal(flower.成交后.整段租金,16);

  state.phase = 'upgrade';
  Object.assign(state.players[1], {position:19,cash:160});
  const before = view(state), offer = modelView(before).当前交易;
  const after = view(act(state,'upgrade').state);
  assert.equal(offer.店,'浪花唱片行');
  assert.equal(offer.交易后余额,104);
  assert.equal(offer.成交后.整段租金,42);
  assert.deepEqual(offer.本次扩建,{现金变化:-56,店产变化:56,净资产变化:0});
  assert.equal(after.players[1].cash,offer.交易后余额);
  assert.equal(after.players[1].netWorth,before.players[1].netWorth);

  state.players[1].cash = 56;
  const last = modelView(view(state)).当前交易;
  const eliminated = view(act(state,'upgrade').state).players[1];
  assert.equal(eliminated.eliminated,true);
  assert.equal(last.付清将出局,true);
  assert.equal(last.成交后收租范围,undefined);
  assert.equal(last.本次扩建.店产变化,-240);
  assert.equal(last.本次扩建.净资产变化,eliminated.netWorth - view(state).players[1].netWorth);

  state.players[1].cash = 55;
  const short = modelView(view(state)).当前交易;
  assert.equal(short.还差,1);
  assert.equal(short.本次扩建,undefined);
  assert.equal(short.成交后收租范围,undefined);
});

test('报价提醒付清会出局，完整盘面保留原规则和动作', () => {
  const state = newGame({inviteWhale:true}, 1);
  state.current = 1;
  state.players[1].cash = 65;
  const arrived = act(state,'use-compass-2@2').state, desk = view(arrived);
  const summary = modelView(desk);
  assert.equal(summary.当前交易.交易后余额,0);
  assert.equal(summary.当前交易.付清将出局,true);
  assert.equal(summary.当前交易.成交后,undefined,'付清出局后不会持有这家店或持续收租');
  assert.equal(act(arrived,'buy').state.players[1].eliminated,true);
  assert.equal(act(arrived,'pass').state.players[1].cash,65);
  assert.deepEqual(desk.actions.map(choice => choice.id),['buy','pass','pass@clear']);
});

test('集市的收入已结清，补货按眼前余额报价并保留店铺心愿', () => {
  const state = newGame({inviteWhale:true}, 1);
  state.current = 1;
  Object.assign(state.players[1], {position:5,cash:6,purchaseTarget:13});
  const arrived = act(state,'use-compass-1').state, desk = view(arrived);
  const summary = modelView(desk);
  assert.equal(summary.phase,'market');
  assert.equal(summary.地图,undefined);
  assert.equal(summary.购地心愿.店,'海图书局');
  assert.equal(summary.所在集市,desk.board[6].name);
  assert.equal(summary.本席现金,24);
  assert.equal(summary.集市补货.买后现金,0);
  assert.equal(summary.付清将出局,true);
  assert.equal(act(arrived,'stock-compass').state.players[1].eliminated,true);
  assert.equal(act(arrived,'pass@clear').state.players[1].cash,24);
});

test('只省略父平台实际发送且逐字相同的行动消息，棋盘和结算数据完整保留', () => {
  const state = newGame({inviteWhale:true,botCount:0}, 7);
  state.shops[1] = {owner:1,level:2};
  const current = view(act(state,'use-compass-1').state);
  assert.match(current.message, /实付/);
  for (const mode of ['turn','chat','postgame','reflection']) {
    const original = modelView(current, {mode});
    assert.equal(original.最近动态, current.message);
    const {最近动态, ...rest} = original;
    assert.deepEqual(modelView(current, {mode,recentActionTexts:['先前的行动',最近动态]}), rest);
    for (const recentActionTexts of [[], ['更早还有一条行动'], [最近动态 + ' '], [最近动态.slice(0,-1)]]) {
      assert.deepEqual(modelView(current, {mode,recentActionTexts}), original);
    }
  }
});
