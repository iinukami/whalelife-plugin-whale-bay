/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { newGame, view } from '../src/engine.mjs';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

function observeBoard() {
  window.walk = [];
  window.motion = [];
  document.addEventListener('whale-bay:motion', ({ detail }) => window.motion.push(detail.active));
  document.addEventListener('whale-bay:step', ({ detail }) => {
    const map = document.querySelector('#game-board .wb-map');
    const port = map.querySelector('.wb-viewport');
    const actor = map.querySelector('.wb-piece.wb-current');
    const pawn = actor.getBoundingClientRect(), camera = port.getBoundingClientRect();
    window.walk.push({
      ...detail, actor:Number(actor.dataset.seat), camera:map.dataset.camera,
      scroll:[port.scrollLeft, port.scrollTop],
      inView:pawn.x >= camera.left && pawn.x <= camera.right && pawn.y >= camera.top && pawn.y <= camera.bottom,
      footfall:map.querySelector('.wb-footfall')?.dataset.tile,
      owned:[...map.querySelectorAll('.wb-owned')].map(el => Number(el.dataset.tile)),
      cash:[...map.querySelectorAll('.wb-float-cash')].map(el => [Number(el.parentElement.dataset.seat), el.textContent]),
      shownActions:[...document.querySelectorAll('#notes [data-kind=action]:not([hidden]) .note-text')].map(el => el.textContent),
    });
  });
}

test('四席连续掷骰、购铺与付租按实步播放，镜头可暂停跟随并定位自己的店', {timeout:70000}, () =>
  withIsolatedHost(async ({ app, origin, root, json }) => {
    // This seed makes the human buy the bakery, then the third seat lands there and pays rent.
    const state = newGame({inviteWhale:true, botCount:2}, 6);
    const session = await json('/api/session/current');
    const id = randomUUID();
    await writeFile(join(root, 'plugins/games/data/matches', id + '.json'), JSON.stringify({
      id, gameId, sessionId:session.id, title:'鲸湾商街', startedAt:new Date().toISOString(),
      state, view:view(state), roles:state.players.map(p => p.role), version:1, events:[], moves:[],
      finished:false, contextMode:'off', reflectionStatus:'off', keepReflection:false, seenChat:0,
    }), {flag:'wx'});
    await app.runtime.action('games', 'reload');
    app.llm.chat = async request => {
      const last = request.messages.at(-1);
      if (last.role !== 'tool') return {text:'', usage:{}, toolCalls:[
        {id:randomUUID(), name:'games_table_now', arguments:'{}'},
      ]};
      const { result } = JSON.parse(last.content);
      return {text:JSON.stringify({action:result.view.actions[0].id}), toolCalls:[], usage:{}};
    };

    const initial = await json(api);
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1280,height:760}, reducedMotion:'no-preference'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      await page.addInitScript(observeBoard);
      // Hold the browser at an actual host response while all four seats use the real game.
      // Releasing the next poll delivers several actions at once, like a slow network.
      let hold = true;
      await page.route(origin + api, route => hold && route.request().method() === 'GET'
        ? route.fulfill({json:initial}) : route.continue());
      await page.goto(origin + table);
      await page.getByRole('button', {name:'掷骰子', exact:true}).waitFor();
      const map = page.locator('#game-board .wb-map');
      assert.equal(await map.getAttribute('data-camera'), 'follow');

      await json(api, {op:'action', id, version:initial.active.version, action:'roll'});
      const buy = (await json(api)).active;
      assert.equal(buy.view.phase, 'buy');
      await json(api, {op:'action', id, version:buy.version, action:'buy'});
      let status = await json(api);
      for (let i = 0; status.busy && i < 150; i++) { await delay(40); status = await json(api); }
      assert.ok(!status.busy && !status.error, status.error);
      const final = status.active;
      assert.equal(final.view.round, 2);
      const frames = final.view.trail;
      assert.deepEqual(frames.filter(f => f.move?.roll).map(f => f.seat), [0,1,2,3]);
      assert.equal(frames.filter(f => f.shop).length, 2);
      assert.ok(frames.some(f => f.event?.kind === 'rent'));

      const port = await map.locator('.wb-viewport').boundingBox();
      const x = port.x + port.width / 2, y = port.y + port.height / 2;
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(x - 75,y + 40,{steps:6});
      await page.mouse.up();
      assert.equal(await map.getAttribute('data-camera'), 'browse');
      hold = false;
      await page.waitForFunction(() => window.walk.filter(e => e.phase === 'step').length >= 2);
      const browsed = await page.evaluate(() => window.walk.filter(e => e.phase === 'step').slice(0,2));
      assert.ok(browsed.every(e => e.camera === 'browse'));
      assert.deepEqual(browsed[1].scroll, browsed[0].scroll, '手动查看时不抢镜头');
      await map.getByRole('button', {name:'回到行动者'}).click();
      await page.waitForFunction(() => window.motion.includes(false), undefined, {timeout:35000});
      assert.equal(await map.getAttribute('data-camera'), 'follow');

      const {walk, motion} = await page.evaluate(() => ({walk:window.walk,motion:window.motion}));
      assert.deepEqual(motion, [true,false], '一次批量更新完整播完才交回操作');
      const steps = walk.filter(e => e.phase === 'step');
      const actionNotes = final.events.filter(event => event.kind === 'action').map(event => event.text);
      for (const step of steps)
        assert.deepEqual(step.shownActions, actionNotes.slice(0, step.seq - 1), '抵达前，综合消息只显示已经演完的行动');
      assert.deepEqual(await page.locator('#notes [data-kind=action]:visible .note-text').allTextContents(), actionNotes);
      const expected = frames.flatMap(f => (f.move?.path ?? []).map((tile, i) => [f.seat,tile,i+1,f.move.path.length]));
      assert.deepEqual(steps.map(e => [e.seat,e.tile,e.step,e.total]), expected);
      assert.ok(steps.every(e => e.actor === e.seat && Number(e.footfall) === e.tile));
      const followed = steps.filter(e => e.camera === 'follow');
      assert.ok(followed.length && followed.every(e => e.inView), '跟随时每步均能看到行动棋子');
      assert.ok(new Set(followed.map(e => e.scroll.join(','))).size > 2, '镜头随路线移动');

      const purchased = [];
      for (const frame of frames.filter(f => f.event)) {
        const receipt = walk.find(e => e.phase === 'event' && e.seat === frame.seat && e.tile === frame.event.tile);
        assert.ok(receipt, frame.event.title);
        if (frame.shop) {
          const landing = walk.find(e => e.phase === 'land' && e.seat === frame.seat && e.tile === frame.shop.id);
          assert.ok(landing && !landing.owned.includes(frame.shop.id), '抵达空铺时还未挂牌');
          purchased.push(frame.shop.id);
        }
        assert.deepEqual(receipt.owned, [...purchased].sort((a,b) => a-b), '逐家挂牌');
        for (const {seat,delta} of frame.cashChanges ?? []) {
          const signed = (delta > 0 ? '＋' : '−') + Math.abs(delta);
          assert.ok(receipt.cash.some(([index,text]) => index === seat && text === signed), '对应席位收到 ' + signed);
        }
      }

      const ownShop = final.view.board.find(tile => tile.owner === 0);
      const sign = map.locator('.wb-tile[data-tile="' + ownShop.id + '"]');
      assert.match(await sign.locator('.wb-owner').textContent(), /我的/);
      await page.getByRole('button', {name:'在地图上查看你的 1 家店铺'}).click();
      await page.locator('.wb-property-menu').getByRole('button', {name:ownShop.name, exact:true}).click();
      assert.equal(await map.getAttribute('data-camera'), 'browse');
      assert.equal(await sign.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.wb-detail-title').textContent(), ownShop.name);
      assert.equal((await json(api)).active.version, final.version);
    } finally {
      await browser.close();
    }
  }));
