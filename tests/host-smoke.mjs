/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { api, table, withIsolatedHost } from './isolated-host.mjs';

test('independent package loads, plays, survives reload, and releases its registration', {timeout:120000}, () =>
  withIsolatedHost(async ({app, request, json}) => {
    const catalog = () => json('/plugins/games/catalog');
    assert.deepEqual((await catalog()).games.map(game => game.id), ['whale-bay']);
    assert.match(await (await request(table)).text(), /data-game="whale-bay"/);
    for (const [name, mime] of [['board.js','javascript'],['board.css','text/css'],['harbour.webp','image/webp']]) {
      const response = await request('/plugins/games/whale-bay/' + name);
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('content-type').includes(mime));
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    let modelCalls = 0;
    app.llm.chat = async request => {
      const last = request.messages.at(-1);
      if (last.role !== 'tool') return {text:'', usage:{}, toolCalls:[
        {id:'table-read-' + ++modelCalls, name:'games_table_now', arguments:'{}'},
      ]};
      const {result} = JSON.parse(last.content);
      assert.equal(result.view.players[result.view.current].role, 'whale');
      assert.equal(result.view.board.length, 24);
      assert.equal(result.view.seed, undefined);
      return {text:JSON.stringify({action:result.view.actions[0].id}), toolCalls:[], usage:{}};
    };
    const post = body => json(api, body);
    const settled = async () => {
      for (let attempt = 0; attempt < 300; attempt++) {
        const {busy, error, active} = await json(api);
        if (!busy) {
          assert.ok(!error, error);
          return active;
        }
        await delay(30);
      }
      assert.fail('自动席未能交回回合');
    };
    await post({op:'start', gameId:'whale-bay', seating:{inviteWhale:false,botCount:1}});
    let match = await settled();
    assert.deepEqual(match.roles, ['human','bot']);
    const move = active => post({op:'action',id:active.id,version:active.version,action:active.view.actions[0].id});
    await move(match);
    const stale = await request(api, {op:'action',id:match.id,version:match.version,action:'roll'});
    assert.equal(stale.status, 400);
    match = await settled();
    await app.runtime.action('games/whale-bay', 'reload');
    const resumed = await settled();
    assert.deepEqual([resumed.id,resumed.view], [match.id,match.view]);
    for (let steps = 0; !match.finished; steps++) {
      assert.ok(steps < 54);
      assert.equal(match.roles[match.view.current], 'human');
      await move(match);
      match = await settled();
    }
    assert.equal(match.view.rankings.length, 2);
    const replay = await json(api + '?id=' + encodeURIComponent(match.id));
    assert.deepEqual(replay.match.view, match.view);
    assert.ok(replay.match.moves.some(move => move.seat === 1));
    assert.equal(modelCalls, 0);
    await post({op:'start',gameId:'whale-bay',keepReflection:false,seating:{inviteWhale:true,botCount:0}});
    for (let i = 0; i < 3 && !modelCalls; i++) await move(await settled());
    const invited = await settled();
    assert.deepEqual(invited.roles, ['human','whale']);
    assert.ok(modelCalls > 0 && invited.events.some(event => event.kind === 'action' && event.seat === 1));
    await app.runtime.action('games/whale-bay','stop');
    assert.equal((await catalog()).games.length, 0);
    assert.equal(app.runtime.records.get('games').status,'active');
    assert.equal((await json(api + '?id=' + match.id)).match.finished, true);
  }));
