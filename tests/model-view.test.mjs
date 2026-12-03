/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, modelView, newGame, view } from '../src/engine.mjs';

test('只移动棋子时，模型首读中的规则和地图保留共同前缀', () => {
  const state = newGame({inviteWhale:true,botCount:0}, 1);
  state.current = 1;
  const before = modelView(view(state));
  const after = modelView(view(act(state,'use-compass-2').state));

  assert.equal(before.phase, 'roll');
  assert.equal(after.phase, 'buy');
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
