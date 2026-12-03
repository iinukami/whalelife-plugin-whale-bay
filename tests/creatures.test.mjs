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
