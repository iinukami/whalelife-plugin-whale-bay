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
import { readModelTable, requestModelTable } from './model-table.mjs';

test('independent package loads, plays, survives reload, and releases its registration', {timeout:120000}, () =>
  withIsolatedHost(async ({app, request, json}) => {
    const catalog = () => json('/plugins/games/catalog');
    assert.deepEqual((await catalog()).games.map(game => [game.id, game.title]), [[gameId, '鲸湾商街']]);
    assert.match(await (await request(table)).text(), /data-game="whale-bay-shops"/);
    assert.equal((await request('/plugins/games/whale-bay/table')).status, 404);
    for (const [name, mime] of [
      ['table.js','javascript'],['table.css','text/css'],['board.js','javascript'],['board.css','text/css'],
      ['sound.js','javascript'],['feedback.js','javascript'],['pawns.js','javascript'],['pawns.css','text/css'],['harbour-atlas.webp','image/webp'],
      ['table-window.js','javascript'],['atlas-layout.js','javascript'],['harbour-clear.webp','image/webp'],['harbour-island.webp','image/webp'],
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
      modelCalls++;
      const result = readModelTable(request.messages);
      if (!result) return requestModelTable();
      if (result.viewIsSummary) {
        assert.equal(result.seats[result.seat].role, 'whale');
        assert.equal(result.view.current, result.seat);
        if (['buy','buyout','upgrade','market','route','event'].includes(result.view.phase)) {
          assert.equal(result.view.地图,undefined);
          assert.ok(Number.isFinite(result.view.本席现金));
        } else assert.equal(result.view.地图.length, 24);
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

test('按当前人格开桌，同名机器人和已归档的席位各自保留身份', {timeout:60000}, () =>
  withIsolatedHost(async ({app, root, json}) => {
    const sessionPath = '/api/session/current';
    const firstSession = (await json(sessionPath)).id;
    const catalog = () => json('/plugins/games/catalog');
    const named = typeof (await catalog()).inviteeName === 'string';
    const openTable = async expected => {
      const available = await catalog();
      if (named) {
        assert.equal(available.inviteeName, expected);
        assert.equal((await json(api)).inviteeName, expected);
      }
      const {id} = await json(api, {op:'start',gameId,seating:{inviteWhale:true,botCount:1}});
      const saved = JSON.parse(await readFile(join(root,'plugins/games/data/matches',id+'.json'),'utf8'));
      const name = named ? expected : '本地 AI';
      if (named) assert.equal(saved.personaName, name);
      for (const board of [saved.state,saved.view,saved.moves[0].view]) {
        assert.deepEqual(board.players.map(p=>[p.role,p.name]), [['human','你'],['whale',name],['bot','阿帆']]);
      }
      return id;
    };
    const first = await openTable('鲸鲸');
    const {revision} = await json('/api/model-config');
    const second = await json('/api/persona/config', {
      configRevision:revision, name:'阿帆', prompt:'隔离测试人格。', activate:true,
    });
    await json(sessionPath, {create:true});
    const namesake = await openTable('阿帆');
    await json('/api/persona/config', {
      ...second.persona, configRevision:second.config.revision, name:'海星', activate:true,
    });
    if (named) assert.equal((await json(api)).inviteeName, '海星');
    await app.runtime.action('games','reload');
    const replay = async id => (await json(api+'?id='+id)).match;
    assert.deepEqual((await replay(namesake)).view.players.map(p=>p.name), ['你',named ? '阿帆' : '本地 AI','阿帆']);
    await json(sessionPath, {create:true});
    await openTable('海星');
    await json(sessionPath, {id:firstSession});
    assert.equal((await replay(first)).moves[0].view.players[1].name, named ? '鲸鲸' : '本地 AI');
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

test('从 0.7.1 已缓存的合法行动续局：重报收购价与下架按钮均不扣款，重试不能重复执行', {timeout:120000}, () =>
  withIsolatedHost(async ({app, root, json, request}) => {
    // Complete state and public views from the published 0.7.1 engine. The
    // purchase quote follows an actual one-step roll onto a level-two shop.
    const fixtures = JSON.parse(await readFile(new URL('fixtures/table-0.7.1.json', import.meta.url), 'utf8'));
    async function resume(snapshot) {
      await json('/api/session/current', {create:true});
      const {id:sessionId} = await json('/api/session/current');
      const {state, view} = snapshot;
      const id = randomUUID();
      const match = {
        id, sessionId, gameId, title:'鲸湾商街', startedAt:'2026-01-01T00:00:00Z', version:1,
        roles:['human','bot'], state, view, finished:false, keepReflection:false, contextMode:'off',
        reflectionStatus:'off', seenChat:0, events:[],
        moves:[{seq:0,round:view.round,seat:null,action:'保存棋盘',view}],
      };
      const file = join(root,'plugins/games/data/matches',id + '.json');
      await writeFile(file, JSON.stringify(match), {flag:'wx'});
      await app.runtime.action('games','reload');
      const active = (await json(api)).active;
      assert.equal(active.id,id);
      assert.deepEqual(active.view,view);
      return {id, active, file};
    }
    const submit = (active, action) => json(api,{op:'action',id:active.id,version:active.version,action});
    const archive = async id => (await json(api+'?id='+id)).match;
    const balances = view => view.players.map(player => player.cash);

    const quote = await resume(fixtures.buyout);
    assert.equal(quote.active.view.actions[0].label, '收购船票小亭 · 131 贝币');
    await submit(quote.active,'buyout');
    const updated = (await json(api)).active;
    assert.equal(updated.view.actions[0].label, '收购船票小亭 · 174 贝币');
    assert.equal(updated.view.current,0);
    assert.deepEqual(balances(updated.view),[300,340]);
    assert.deepEqual([updated.view.board[1].owner,updated.view.board[1].level],[1,2]);
    assert.match(updated.view.message,/174 贝币.*本次未扣款/);
    assert.deepEqual((await archive(quote.id)).moves[0].view,fixtures.buyout.view);
    const retry = await request(api,{op:'action',id:quote.id,version:quote.active.version,action:'buyout'});
    assert.equal(retry.status,400);
    assert.equal((await json(api)).active.version,updated.version);
    await submit(updated,'buyout');
    const completed = await archive(quote.id);
    const trade = completed.moves.find(move => move.seat === 0 && move.action === updated.view.actions[0].label);
    assert.ok(trade);
    assert.deepEqual(balances(trade.view),[126,514]);
    assert.deepEqual([trade.view.board[1].owner,trade.view.board[1].level],[0,2]);
    assert.deepEqual(completed.moves[0].view,fixtures.buyout.view);

    for (const retired of ['stock-compass','stock-wind','use-wind']) {
      const stale = await resume(fixtures.roll);
      assert.ok(stale.active.view.actions.some(action => action.id === retired));
      await submit(stale.active,retired);
      const changed = (await json(api)).active;
      assert.equal(changed.id,stale.id);
      assert.equal(changed.version,stale.active.version+1);
      assert.deepEqual(balances(changed.view),[320,320]);
      assert.deepEqual(changed.view.players.map(player => player.position),[0,0]);
      assert.deepEqual(changed.view.players[0].inventory,{compass:1});
      assert.equal(changed.view.lastMove,null);
      assert.equal(changed.view.current,0);
      assert.ok(!changed.view.actions.some(action => action.id.startsWith('stock-') || action.id === 'use-wind'));
      assert.match(changed.view.message,/重新选择/);
      const rejected = await request(api,{op:'action',id:changed.id,version:changed.version,action:retired});
      assert.equal(rejected.status,400);
      const saved = JSON.parse(await readFile(stale.file,'utf8'));
      assert.equal(saved.state.seed,fixtures.roll.state.seed);
      assert.deepEqual(saved.moves[0].view,fixtures.roll.view);
    }
  }));
