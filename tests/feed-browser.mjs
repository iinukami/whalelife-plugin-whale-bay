/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';
import { readModelTable, requestModelTable } from './model-table.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('结算后在原桌发言，由安装的父插件登记、回复并在刷新后回读', {timeout:120000}, () =>
  withIsolatedHost(async ({ app, origin, json, request }) => {
    const answer = '面包房和船票小亭都值得回去看看。';
    app.llm.chat = async req => {
      const result = readModelTable(req.messages);
      if (!result) return requestModelTable();
      if (result.结果) return {text:'打烊了，下桌见！',usage:{},toolCalls:[]};
      const reply = result.mode === 'turn' ? {action:result.view.actions[0].id} : {say:answer};
      return {text:JSON.stringify(reply), usage:{}, toolCalls:[]};
    };
    async function idle() {
      for (let attempt=0; attempt<250; attempt++) {
        const state = await json(api);
        if (!state.busy) { assert.ok(!state.error, state.error); return state.active; }
        await delay(35);
      }
      assert.fail('隔离游戏平台未回到空闲状态');
    }
    await json(api, {op:'start', gameId, contextMode:'off', seating:{inviteWhale:true,botCount:0}});
    let match = await idle();
    for (let i=0; !match.finished; i++) {
      assert.ok(i<80);
      const action = match.view.actions[0].id;
      await json(api, {op:'action',id:match.id,version:match.version,action});
      match = await idle();
    }
    const text = '打烊了，你最想再去哪一家店？';
    if (match.chat?.canSendAfterFinish !== true) {
      assert.notEqual(process.env.WHALELIFE_EXPECT_POSTGAME,'1','本轮联调要求父插件实际开放原桌续聊');
      const rejected = await request(api, {op:'chat',id:match.id,text,requestId:randomUUID()});
      assert.equal(rejected.status,400);
      assert.equal((await idle()).events.length,match.events.length);
      return;
    }
    const browser = await chromium.launch({headless:true,executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      await page.goto(origin + table);
      await page.locator('#game-board .wb-full-label').click();
      await page.locator('#desk-dialog.wb-floating').waitFor();
      assert.equal(await page.locator('#desk-dialog iframe, #desk-dialog .wb-map').count(),0);
      await page.getByRole('textbox',{name:'本桌公开消息'}).fill(text);
      await page.getByRole('button',{name:'发送',exact:true}).click();
      const notes = page.locator('#notes');
      await notes.getByText(answer,{exact:true}).waitFor();
      const speech=page.locator('.wb-speech-card');
      await speech.getByText(answer,{exact:true}).waitFor();
      const after = await idle();
      assert.equal(after.id,match.id);
      assert.deepEqual(after.view,match.view);
      const outgoing = after.events.find(event => event.text === text);
      assert.ok(outgoing?.requestId);
      assert.equal(outgoing.phase,'postgame');
      assert.equal(after.events.find(event => event.text === answer)?.phase,'postgame');
      await json(api, {op:'chat',id:match.id,text,requestId:outgoing.requestId});
      await page.reload();
      await notes.getByText(text,{exact:true}).waitFor();
      await notes.getByText(answer,{exact:true}).waitFor();
      assert.equal(await speech.count(),0,'刷新已结束的对局不会再次弹出之前的回复');
      assert.equal((await idle()).events.length,after.events.length);
    } finally { await browser.close(); }
  }));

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
      // Exercise optional display fields on parents from before they were introduced.
      snapshot.active.view.players.push({...snapshot.active.view.players[0], seat:1, role:'whale', name:'老港'});
      snapshot.active.roles.push('whale');
      events.push({kind:'action',automatic:'plan',seat:1,round:match.view.round,seq:events.length+1,
        text:'老港按开局报价购下了水手面包房。'});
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
      await notes.getByText('按老港的计划',{exact:true}).waitFor();
      const input = page.getByRole('textbox', {name:'本桌公开消息'});
      await page.waitForFunction(() => document.querySelector('#notes .note-chat') || !document.querySelector('#notice').hidden,
        undefined, {timeout:10000}).catch(error => { throw Error(errors.join('\n') || error.message); });
      assert.deepEqual(errors, []);
      assert.equal(await page.locator('#notice').textContent(), '');
      assert.equal(await all.getAttribute('aria-pressed'), 'true');
      assert.deepEqual(await notes.locator('.note-text').allTextContents(), events.map(event => event.text));
      assert.ok(await input.isDisabled());
      await page.locator('#chat-tools').click();
      const info = page.getByRole('dialog', {name:'对局信息'});
      await info.locator('#notes').waitFor();
      assert.equal(await info.locator('iframe, #game-board, .wb-map').count(), 0);
      assert.equal(await info.locator('#info-turn').textContent(), '已结算');
      assert.match(await info.locator('#info-round').textContent(), /第 \d+ \/ \d+ 轮/);
      await info.locator('#info-seats-label').click();
      assert.equal(await info.locator('#info-roster li').count(), snapshot.active.view.players.length);
      assert.ok(await info.locator('#voice-tools').isHidden());
      assert.ok(await info.locator('#chat-input').isDisabled());
      await page.keyboard.press('Escape');
      await page.locator('#playing #chat-panel').waitFor();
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
      snapshot.hearing = true;
      await page.waitForFunction(() => !document.querySelector('#chat-input').disabled);
      await all.click();
      await input.fill('打烊了，');
      await page.setViewportSize({width:390,height:720});
      await page.locator('#chat-tools').click();
      await info.locator('#voice-upload').waitFor();
      assert.equal(await info.locator('#chat-input').inputValue(), '打烊了，');
      assert.equal(await info.locator('#notes-all').getAttribute('aria-pressed'),'true');
      assert.ok(await info.locator('#notes').evaluate(el => el.clientHeight >= 90 && el.scrollWidth === el.clientWidth));
      assert.ok(await info.evaluate(el => el.scrollWidth <= el.clientWidth));
      await info.locator('#voice-file').setInputFiles({name:'损坏的录音.wav',mimeType:'audio/wav',buffer:Buffer.from('bad')});
      await info.getByText(/浏览器读不到这段声音/).waitFor();
      assert.equal(await input.inputValue(), '打烊了，');
      const recognized = '我们下次还走渡口吗？';
      let uploads = 0;
      await page.route(origin + '/plugins/games/hearing?**', async route => {
        const request = route.request();
        assert.equal(request.method(), 'POST');
        assert.equal(new URL(request.url()).searchParams.get('id'), match.id);
        assert.equal(request.headers()['content-type'], 'audio/wav');
        const audio = request.postDataBuffer();
        assert.equal(audio.toString('ascii',0,4), 'RIFF');
        assert.equal(audio.readUInt32LE(24), 16000);
        uploads++;
        return route.fulfill({json:{text:recognized}});
      });
      // One hundred milliseconds of silence in an 8 kHz mono PCM WAV.
      const sample = Buffer.from('524946466406000057415645666d74201000000001000100401f0000803e0000020010006461746140060000', 'hex');
      await info.locator('#voice-file').setInputFiles({name:'桌边录音.wav', mimeType:'audio/wav', buffer:Buffer.concat([sample,Buffer.alloc(1600)])});
      await info.getByText('文字已放入输入框，请核对后发送。').waitFor();
      const text = '打烊了，' + recognized;
      assert.equal(await input.inputValue(), '打烊了， ' + recognized);
      assert.equal(uploads, 1);
      assert.equal(sent.length, 0, '转写只改草稿，需店主确认后才发送');
      await input.fill(text);
      await page.locator('#close-dialog').click();
      await page.locator('#playing #chat-input').waitFor();
      assert.equal(await input.inputValue(),text);
      await page.locator('#chat-tools').click();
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
      assert.ok(await info.locator('#voice-tools').isHidden());
      assert.ok(await postgame.isVisible());
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }));
