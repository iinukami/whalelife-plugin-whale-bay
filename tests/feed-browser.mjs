/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('综合按时间呈现全部消息，结算后按原桌的公开能力发言', {timeout:90000}, () =>
  withIsolatedHost(async ({ origin, json }) => {
    await json(api, {op:'start', gameId, seating:{inviteWhale:false, botCount:0}});
    let match = (await json(api)).active;
    await json(api, {op:'chat', id:match.id, text:'码头见！', requestId:randomUUID()});
    for (let i = 0; !match.finished; i++) {
      assert.ok(i < 70, '隔离对局应能正常打烊');
      await json(api, {op:'action', id:match.id, version:match.version, action:match.view.actions[0].id});
      match = (await json(api)).active;
    }
    const snapshot = await json(api);
    const events = snapshot.active.events;
    for (const kind of ['system','chat','action']) assert.ok(events.some(event => event.kind === kind));
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1280,height:720}, locale:'zh-CN', reducedMotion:'reduce'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const url = origin + api;
      // The real platform supplies the finished game and its events. The route models only
      // the optional postgame chat contract so both states stay testable on older hosts.
      delete snapshot.active.chat;
      const sent = [];
      await page.route(url, async route => {
        const request = route.request();
        if (request.method() === 'GET') return route.fulfill({json:snapshot});
        const body = request.postDataJSON();
        sent.push(body);
        if (!snapshot.active.chat?.canSendAfterFinish || body.op !== 'chat' || body.id !== match.id) {
          return route.fulfill({status:400, json:{error:'此桌不能发言'}});
        }
        events.push({kind:'chat', phase:'postgame', seat:0, round:match.view.round,
          seq:events.length + 1, at:new Date().toISOString(), text:body.text, requestId:body.requestId});
        return route.fulfill({json:{ok:true}});
      });
      await page.goto(origin + table);
      const notes = page.locator('#notes'), all = page.locator('#notes-all');
      const input = page.getByRole('textbox', {name:'本桌公开消息'});
      await page.waitForFunction(() => document.querySelector('#notes .note-chat') || !document.querySelector('#notice').hidden,
        undefined, {timeout:10000}).catch(error => { throw Error(errors.join('\n') || error.message); });
      assert.deepEqual(errors, []);
      assert.equal(await page.locator('#notice').textContent(), '');
      assert.equal(await all.getAttribute('aria-pressed'), 'true');
      assert.deepEqual(await notes.locator('.note-text').allTextContents(), events.map(event => event.text));
      assert.ok(await input.isDisabled());
      await page.getByRole('button', {name:'查看结算'}).click();
      await page.locator('#desk-dialog .wb-ledger').waitFor();
      await page.locator('#close-dialog').click();
      await page.getByRole('button', {name:'再开一桌'}).click();
      const nextGame = page.locator('#desk-dialog #start-form');
      assert.equal(await nextGame.locator('[data-pawn-option]').count(), 6);
      await nextGame.locator('[data-pawn-role=whale]').click();
      await nextGame.locator('[data-pawn-option=turtle]').click();
      assert.equal((await json(api)).active.id, match.id);
      assert.equal(sent.length, 0, '挑下一桌的棋子不会开始新局');
      await page.locator('#close-dialog').click();
      await page.locator('#chat-only').click();
      assert.deepEqual(await notes.locator('.note-text').allTextContents(), ['码头见！']);
      await page.locator('#activity-only').click();
      assert.deepEqual(await notes.locator('.note-text').allTextContents(),
        events.filter(event => event.kind !== 'chat').map(event => event.text));

      snapshot.active.chat = {canSendAfterFinish:true};
      await page.waitForFunction(() => !document.querySelector('#chat-input').disabled);
      await all.click();
      const text = '打烊了，我们下次还走渡口吗？';
      await input.fill(text);
      await page.locator('#chat-submit').click();
      const postgame = notes.locator('.note-chat').filter({hasText:text});
      await postgame.getByText('局后', {exact:true}).waitFor();
      assert.equal(await all.getAttribute('aria-pressed'), 'true', '从综合发言后仍能看到行动和聊天');
      assert.equal(sent.length, 1);
      assert.deepEqual([sent[0].op, sent[0].id, sent[0].text], ['chat', match.id, text]);
      assert.match(sent[0].requestId, /^[a-f0-9]{32}$/);
      assert.deepEqual((await json(api)).active.view, match.view);
      snapshot.active.chat = {canSendAfterFinish:false};
      await page.waitForFunction(() => document.querySelector('#chat-input').disabled);
      assert.ok(await postgame.isVisible());
    } finally {
      await browser.close();
    }
  }));
