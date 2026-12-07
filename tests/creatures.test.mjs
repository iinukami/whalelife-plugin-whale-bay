/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { attachSound, creatureReaction } from '../web/sound.js';

test('六种棋子按实际收支发不同的拟声，投资不触发哀叫', () => {
  const banks = new Set();
  for (const species of ['gull','octopus','crab','whale','turtle','seahorse']) {
    const calls = [
      creatureReaction(species, 18, 120, 'rent'),
      creatureReaction(species, -16, 75, 'cost'),
      creatureReaction(species, -70, 200, 'rent'),
    ];
    assert.deepEqual(calls.map(call => call.mood), ['gain','loss','alarm']);
    assert.equal(new Set(calls.map(call => call.call)).size, 3);
    banks.add(calls.map(call => call.call).join('/'));
    assert.equal(creatureReaction(species, -3, 0, 'rent').mood, 'alarm');
    for (const investment of ['buy','upgrade','buyout','supplies'])
      assert.equal(creatureReaction(species, -75, 100, investment), null);
    assert.equal(creatureReaction(species, 0, 100, 'rent'), null);
  }
  assert.equal(banks.size, 6);
});

test('动物叫声通过本地游戏音效开关，页面隐藏时保持安静', t => {
  const doc = new EventTarget();
  const tones = [];
  const parameter = { setValueAtTime() {}, exponentialRampToValueAtTime() {} };
  class AudioContext {
    state = 'running';
    currentTime = 0;
    createGain() { return { gain:{...parameter}, connect:node => node }; }
    createOscillator() {
      const node = {frequency:parameter, connect:out => out, start:() => tones.push(node.type), stop() {}};
      return node;
    }
  }
  globalThis.document = doc;
  globalThis.window = {AudioContext};
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  const button = new EventTarget();
  const attrs = new Map();
  button.setAttribute = (name, value) => attrs.set(name, value);
  button.getAttribute = name => attrs.get(name);
  button.querySelector = () => null;
  attachSound(button);
  doc.dispatchEvent(new Event('pointerdown'));
  const call = (species, delta) => doc.dispatchEvent(new CustomEvent('whale-bay:sound', {
    detail:{cue:'creature', ...creatureReaction(species, delta, 75, 'rent')},
  }));
  call('gull', -16);
  call('octopus', 24);
  assert.deepEqual(tones, ['triangle','sine','sine']);
  button.dispatchEvent(new Event('click'));
  call('octopus', -68);
  assert.equal(tones.length, 3);
  button.dispatchEvent(new Event('click'));
  const resumed = tones.length;
  doc.hidden = true;
  call('octopus', -68);
  assert.equal(tones.length, resumed);
  doc.hidden = false;
  call('octopus', -68);
  assert.equal(tones.length, resumed + 2);
});

test('回看按经过码头和落地分两笔计算，净额为零也能还原，浮条避开资料窗', async t => {
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; });
  const { createCallHistory, placeCallCard } = await import('../web/feedback.js');
  const match = {id:'call-test',view:{players:[
    {name:'你',role:'human',cash:290},{name:'鲸鲸',role:'whale',cash:0},{name:'阿帆',role:'bot',cash:50},
  ]}};
  const frames = [
    {seq:1,cashSteps:[{seat:1,step:1,delta:30}],cashChanges:[{seat:2,delta:30}],event:{kind:'rent'}},
    {seq:2,cashChanges:[{seat:0,delta:-30},{seat:2,delta:20}],event:{kind:'rent'}},
  ];
  const history = createCallHistory();
  history.remember(match,match.view,frames);
  const calls = history.bySeq.get(1);
  assert.deepEqual(calls.map(c => [c.seat,c.delta,c.mood]),[[1,30,'gain'],[2,30,'gain'],[1,-30,'alarm']]);
  assert.deepEqual(history.bySeq.get(2).map(c => c.seat),[2]);
  history.remember(match,match.view,frames);
  assert.equal(history.bySeq.get(1),calls,'重复轮询不重建历史项');
  const area = {left:10,top:110,right:1100,bottom:670};
  const small = {left:630,right:1090,top:120,bottom:545};
  assert.deepEqual(placeCallCard(area,204,85,small),{left:886,top:575});
  assert.deepEqual(placeCallCard(area,204,145,small),{left:416,top:515});
  assert.deepEqual(placeCallCard(area,204,110,{...small,top:360,bottom:665}),{left:886,top:240});
  const tools = {left:740,right:1090,top:626,bottom:660};
  assert.deepEqual(placeCallCard(area,250,63,{...small,bottom:538},tools),{left:840,top:553},'字幕可排在聊天窗与缩放工具之间');
  assert.deepEqual(placeCallCard(area,380,74,{...small,bottom:538},tools),{left:710,top:548},'较矮桌面上的双行字幕仍留在右侧');
});
