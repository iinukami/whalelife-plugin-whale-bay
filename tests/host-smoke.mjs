/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

test('independent package loads, plays, survives reload, and releases its registration', {timeout:120000}, () =>
  withIsolatedHost(async ({app, request, json}) => {
    const catalog = () => json('/plugins/games/catalog');
    assert.deepEqual((await catalog()).games.map(game => [game.id, game.title]), [[gameId, '鲸湾商街']]);
    assert.match(await (await request(table)).text(), /data-game="whale-bay-shops"/);
    assert.equal((await request('/plugins/games/whale-bay/table')).status, 404);
    for (const [name, mime] of [
      ['table.js','javascript'],['table.css','text/css'],['board.js','javascript'],['board.css','text/css'],
      ['sound.js','javascript'],['pawns.js','javascript'],['pawns.css','text/css'],['harbour-atlas.webp','image/webp'],
    ]) {
      const response = await request('/plugins/games/' + gameId + '/' + name);
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('content-type').includes(mime));
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    const preview = await json('/plugins/games/' + gameId + '/preview.json');
    assert.equal((preview.view ?? preview).board.length, 24);
    assert.equal((await catalog()).active, null, '看地图预览不会开桌');
    let modelCalls = 0;
    app.llm.chat = async request => {
      const last = request.messages.at(-1);
      if (last.role !== 'tool') return {text:'', usage:{}, toolCalls:[
        {id:'table-read-' + ++modelCalls, name:'games_table_now', arguments:'{}'},
      ]};
      const {result} = JSON.parse(last.content);
      if (result.viewIsSummary) {
        assert.equal(result.seats[result.seat].role, 'whale');
        assert.equal(result.view.current, result.seat);
        assert.equal(result.view.地图.length, 24);
        assert.ok(!Object.hasOwn(result.view, 'trail'));
      } else {
        assert.equal(result.view.players[result.view.current].role, 'whale');
        assert.equal(result.view.board.length, 24);
      }
      assert.ok(result.view.actions.some(action => typeof action.id === 'string'));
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
    await post({op:'start', gameId, seating:{inviteWhale:false,botCount:1}});
    let match = await settled();
    assert.deepEqual(match.roles, ['human','bot']);
    const move = active => post({op:'action',id:active.id,version:active.version,action:active.view.actions[0].id});
    await move(match);
    const stale = await request(api, {op:'action',id:match.id,version:match.version,action:'roll'});
    assert.equal(stale.status, 400);
    match = await settled();
    await app.runtime.action('games/' + gameId, 'reload');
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
    await post({op:'start',gameId,keepReflection:false,seating:{inviteWhale:true,botCount:0}});
    for (let i = 0; i < 3 && !modelCalls; i++) await move(await settled());
    const invited = await settled();
    assert.deepEqual(invited.roles, ['human','whale']);
    assert.ok(modelCalls > 0 && invited.events.some(event => event.kind === 'action' && event.seat === 1));
    await app.runtime.action('games/' + gameId, 'stop');
    assert.equal((await catalog()).games.length, 0);
    assert.equal(app.runtime.records.get('games').status,'active');
    assert.equal((await json(api + '?id=' + match.id)).match.finished, true);
  }));

test('旧局保留原游戏身份与快照，新游戏只接管自己的对局', {timeout:120000}, () =>
  withIsolatedHost(async ({app, root, json}) => {
    const sessionPath = '/api/session/current';
    const { id: sessionId } = await json(sessionPath);
    const id = randomUUID();
    const view = { round:2, current:0, players:[{ role:'human' }], actions:[{ id:'roll', label:'掷骰' }] };
    const legacy = { id, sessionId, gameId:'whale-bay', title:'鲸湾开店', startedAt:'2025-01-01T00:00:00Z',
      version:1, roles:['human'], finished:false, state:{ schema:'whale-bay/shopfront-v1' },
      view, events:[], moves:[{ seq:0, round:2, seat:null, action:'保存棋盘', view }] };
    const path = join(root, 'plugins/games/data/matches', id + '.json');
    const saved = JSON.stringify(legacy);
    await writeFile(path, saved, {flag:'wx'});
    await app.runtime.action('games', 'reload');

    const catalogPath = '/plugins/games/catalog';
    const catalog = await json(catalogPath);
    assert.deepEqual(catalog.games.map(game => game.id), [gameId]);
    assert.equal(catalog.active.gameId, legacy.gameId);
    assert.equal(catalog.history[0].title, legacy.title);
    const replay = await json(api + '?id=' + id);
    assert.equal(replay.renderer, null);
    assert.equal(replay.match.gameId, legacy.gameId);
    assert.deepEqual(replay.match.moves, legacy.moves);

    // The platform owns the active table per session. Leave the unfinished old table in place.
    await json(sessionPath, { create:true });
    const { id: newMatchId } = await json(api, { op:'start', gameId, seating:{ inviteWhale:false, botCount:0 } });
    const fresh = await json(api + '?id=' + newMatchId);
    assert.equal(fresh.match.gameId, gameId);
    assert.equal(fresh.match.title, '鲸湾商街');
    assert.equal(fresh.renderer, '/plugins/games/' + gameId + '/board.js');
    assert.deepEqual((await json(catalogPath)).history.map(item => item.id), [newMatchId]);

    await app.runtime.action('games/' + gameId, 'stop');
    await json(sessionPath, { id:sessionId });
    assert.equal((await json(api + '?id=' + id)).match.gameId, legacy.gameId);
    assert.equal(await readFile(path, 'utf8'), saved);
  }));
