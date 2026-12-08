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
import { act, newGame, view } from '../src/engine.mjs';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';
import { readModelTable, requestModelTable } from './model-table.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

function observeBoard() {
  window.walk = [];
  window.motion = [];
  window.cries = [];
  document.addEventListener('whale-bay:sound', ({ detail }) => {
    if (detail.cue === 'creature') window.cries.push(detail);
  });
  document.addEventListener('whale-bay:motion', ({ detail }) => window.motion.push(detail.active));
  document.addEventListener('whale-bay:step', ({ detail }) => {
    const map = document.querySelector('#game-board .wb-map');
    const port = map.querySelector('.wb-viewport');
    const actor = map.querySelector('.wb-piece.wb-current');
    const pawn = actor.getBoundingClientRect(), camera = port.getBoundingClientRect();
    const info = document.querySelector('#desk-dialog #info-roster li');
    window.walk.push({
      ...detail, actor:Number(actor.dataset.seat), camera:map.dataset.camera,
      scroll:[port.scrollLeft, port.scrollTop],
      inView:pawn.x >= camera.left && pawn.x <= camera.right && pawn.y >= camera.top && pawn.y <= camera.bottom,
      footfall:map.querySelector('.wb-footfall')?.dataset.tile,
      myCash:document.querySelector('#my-cash').textContent,
      myShops:document.querySelector('#my-shops').textContent,
      owned:[...map.querySelectorAll('.wb-owned')].map(el => Number(el.dataset.tile)),
      cash:[...map.querySelectorAll('.wb-float-cash')].map(el => [Number(el.parentElement.dataset.seat), el.textContent]),
      visibleSeats:[...map.querySelectorAll('.wb-piece:not([hidden])')].map(el => Number(el.dataset.seat)),
      ...(info && {info:{
        turn:document.querySelector('#info-turn').textContent,
        funds:info.querySelector('span').textContent,
        location:info.querySelector('small').textContent,
        rosterCash:document.querySelector('#players [data-cash-seat="0"]').textContent,
        bagHidden:document.querySelector('#bag-open').hidden,
      }}),
      calls:[...map.querySelectorAll('.wb-cash-receipt .wb-creature-call')].map(el => [Number(el.parentElement.dataset.seat), el.dataset.mood]),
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
      const result = readModelTable(request.messages);
      if (!result) return requestModelTable();
      const action = result.view.phase === 'roll' ? 'roll@13' : result.view.actions[0].id;
      return {text:JSON.stringify({action}), toolCalls:[], usage:{}};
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
      assert.equal(final.view.players[1].purchaseTarget,13);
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
      await page.locator('#chat-tools').click();
      const whaleInfo = page.locator('#info-roster li').nth(1);
      assert.doesNotMatch(await whaleInfo.textContent(), /想买/, '早先的走棋画面不能提前显示鲸鲸稍后才选的目标');
      await page.waitForFunction(() => window.motion.includes(false), undefined, {timeout:35000});
      assert.match(await whaleInfo.textContent(), /想买海图书局/);
      await page.locator('#close-dialog').click();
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
      const cameraPositions = [...new Set(followed.map(e => e.scroll.join(',')))];
      assert.ok(cameraPositions.length > 2, '镜头随路线移动，逐格停靠时记录到的镜头位置：' + cameraPositions.join(' / '));

      const purchased = [];
      for (const frame of frames.filter(f => f.event)) {
        const receipt = walk.find(e => e.phase === 'event' && e.seq === frame.seq);
        assert.ok(receipt, frame.event.title);
        if (frame.shop) {
          const landing = walk.findLast(e => e.phase === 'land' && e.seq <= frame.seq && e.seat === frame.seat && e.tile === frame.shop.id);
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
      const stories = new Set();
      for (const tile of final.view.board.filter(tile => tile.kind === 'shop')) {
        await map.locator('[data-tile="' + tile.id + '"]').press('Enter');
        stories.add(await page.locator('#tile-details .wb-detail-story').innerText());
        const terms = await page.locator('#tile-details .wb-detail-terms').innerText();
        assert.match(terms, /单铺租金/);
        assert.match(terms, tile.owner == null ? /空铺.*售价/ : /的店.*级/);
      }
      assert.equal(stories.size, 16, '每家店有自己的介绍');
      assert.ok(walk.some(frame => frame.calls.some(([seat,mood]) => final.view.players[seat].role === 'bot' && mood === 'loss')));
      assert.ok(walk.every(frame => frame.calls.every(([seat]) => final.view.players[seat].role !== 'human')));
      assert.ok((await page.evaluate(() => window.cries)).some(cry => cry.species === 'gull' && cry.mood === 'loss'));
      assert.equal((await json(api)).active.version, final.version);
      await page.reload();
      await page.locator('#game-board .wb-piece').first().waitFor({state:'attached'});
      assert.deepEqual(await page.evaluate(() => window.cries), [], '刷新后静默载入盘面');
    } finally {
      await browser.close();
    }
  }));

test('静音全屏时鲸鲸付租、机器人收租各有字幕，退场后仍可查看两句拟声', {timeout:55000}, () =>
  withIsolatedHost(async ({origin,json}) => {
    const initial = newGame({inviteWhale:true,personaName:'蓝潮',botCount:1},6);
    initial.current = 1;
    initial.players[1].cash = 2;
    initial.shops[5] = {owner:2,level:1};
    const next = act(initial,'roll');
    assert.deepEqual(next.state.trail.at(-1).cashChanges,[{seat:1,delta:-2},{seat:2,delta:2}]);
    const snapshot = await json(api);
    const active = snapshot.active = {id:randomUUID(),gameId,roles:initial.players.map(p => p.role),
      view:view(initial),version:1,events:[],finished:false};
    const browser = await chromium.launch({headless:true,executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1150,height:700},locale:'zh-CN',reducedMotion:'reduce'});
      assert.ok((await context.request.post(origin+'/api/login',{data:{}})).ok());
      const page = await context.newPage();
      await page.addInitScript(() => localStorage.setItem('whale-bay-shops.sound','off'));
      await page.route(origin+api,route => route.fulfill({json:snapshot}));
      const moves = [{view:view(next.state)}];
      let archiveReads = 0;
      await page.route(origin+api+'?id=*',route => {
        archiveReads++;
        return route.fulfill({json:{match:{...active,moves}}});
      });
      await page.goto(origin+table);
      const map = page.locator('#game-board');
      await map.locator('.wb-more').click();
      await map.locator('.wb-full-label').click();
      const dlg = page.locator('#desk-dialog.wb-floating');
      await dlg.waitFor();
      assert.equal(await page.locator('#sound-button').getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator('.wb-call-card').count(),0);
      active.view = view(next.state);
      active.version++;
      active.events.push({kind:'action',seq:1,seat:1,round:1,text:next.events.join(' '),at:new Date().toISOString()});
      const card = page.locator('.wb-call-card');
      await card.waitFor({timeout:12000});
      assert.deepEqual(await card.locator('.wb-call-line').evaluateAll(lines => lines.map(el => [el.dataset.seat,el.dataset.mood])),
        [['1','alarm'],['2','gain']]);
      assert.match(await card.innerText(),/蓝潮[\s\S]*呜——呜！[\s\S]*阿帆[\s\S]*啾啾！/);
      const a = await card.boundingBox();
      assert.equal(await page.locator('#my-cash').innerText(),'320','鲸鲸出局时顶部仍显示玩家现金');
      assert.equal(await page.locator('#my-location').innerText(),'我在鲸湾码头');
      assert.ok(a.width >= 300,'桌面叫声卡应有足够宽度');
      assert.ok(await card.locator('em').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize) >= 19),'动物拟声在较小桌面也要清楚');
      for (const overlay of [dlg,map.locator('.wb-camera-tools')]) {
        const b = await overlay.boundingBox();
        assert.ok(a.y+a.height<=b.y || a.y>=b.y+b.height || a.x+a.width<=b.x || a.x>=b.x+b.width,'字幕避开聊天浮窗和缩放工具');
      }
      assert.equal(await card.evaluate(el => getComputedStyle(el).pointerEvents),'none');
      const saved = page.locator('#notes .wb-note-calls .wb-call-line');
      await saved.first().waitFor();
      if (process.env.WHALELIFE_CALL_PREVIEW) await page.screenshot({path:process.env.WHALELIFE_CALL_PREVIEW});
      assert.equal(await saved.count(),2);
      await dlg.locator('[data-filter=chat]').click();
      assert.equal(await saved.count(),0,'动物拟声不占桌聊');
      await dlg.locator('[data-filter=activity]').click();
      assert.equal(await saved.count(),2);
      await card.waitFor({state:'detached',timeout:10000});
      await page.reload();
      await saved.first().waitFor();
      assert.equal(await saved.count(),2);
      assert.equal(await page.locator('.wb-call-card').count(),0,'刷新从存档恢复记录，绝不重播气泡');
      let older = next.state;
      for (let i=0; i<18; i++) {
        const options = view(older).actions;
        const result = act(older,(options.find(a => a.id==='roll' || a.id==='pass') || options[0]).id);
        older = result.state;
        const receipt = {view:view(older)};
        moves.push(receipt);
        active.view = receipt.view;
        active.events.push({kind:'action',seq:older.seq,round:older.round,seat:older.trail.at(-1).seat,text:result.events.join(' ')});
        active.version++;
      }
      assert.ok(active.view.trail[0].seq > 1);
      await page.reload();
      await page.locator('#chat-tools').click();
      const oldCalls = page.locator('#notes [data-action-seq="1"] .wb-call-line');
      await oldCalls.first().waitFor();
      assert.equal(await oldCalls.count(),2,'超过活动视图的 16 帧仍能恢复这笔租金的双方反应');
      assert.equal(archiveReads,1);
      assert.equal(await page.locator('.wb-call-card').count(),0);
    } finally { await browser.close(); }
  }));

test('全屏逐条展示鲸鲸的桌聊原话，长发言可在一张卡片上连续阅读', {timeout:55000}, () =>
  withIsolatedHost(async ({origin,json}) => {
    const state = newGame({inviteWhale:true,personaName:'蓝潮',botCount:1},6);
    state.round=4;
    state.current=1;
    state.players[1].position=5;
    state.players[2].position=7;
    state.shops[1]={owner:0,level:1};
    const snapshot = await json(api);
    const active = snapshot.active = {id:randomUUID(),gameId,roles:state.players.map(p=>p.role),
      view:view(state),version:1,events:[],finished:false};
    const say = (seat,text) => {
      active.events.push({kind:'chat',seq:active.events.length+1,round:4,at:new Date().toISOString(),seat,text});
      return active.events.length;
    };
    say(1,'刚才我去码头看了看。');
    const browser = await chromium.launch({headless:true,executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'});
      assert.ok((await context.request.post(origin+'/api/login',{data:{}})).ok());
      const page = await context.newPage();
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.clock.install();
      await page.route(origin+api,route=>route.fulfill({json:snapshot}));
      await page.goto(origin+table);
      const notes=page.locator('#notes'), card=page.locator('.wb-speech-card');
      const map=page.locator('#game-board');
      await notes.getByText('刚才我去码头看了看。',{exact:true}).waitFor();
      const windowed='我先把摊子收一收。';
      say(1,windowed);
      await notes.getByText(windowed,{exact:true}).waitFor();
      assert.equal(await card.count(),0);
      await map.locator('.wb-full-label').click();
      const dlg=page.locator('#desk-dialog.wb-floating');
      await dlg.waitFor();
      assert.equal(await card.count(),0,'进入全屏不补播已经看过的话');
      await dlg.locator('[data-filter=activity]').click();
      const first='海图书局我先记下了。现在买完只剩十二枚贝币，留点钱，等下一圈再看看吧。';
      const second='（从船舷边探头）'+'沿着港边这条街再走一圈，能遇到好多有意思的小店。'.repeat(12)+'\n\n  船票小亭的招牌上写着「<欢迎上船>」。🐳';
      const last='那就码头见。';
      say(0,'你看中哪家店了？');
      const firstSeq=say(1,first);
      // A turn with "say" is published as a chat immediately followed by its move.
      const next=act(state,'use-compass-1');
      active.view=view(next.state);
      active.version++;
      active.events.push({kind:'action',seq:active.events.length+1,round:4,seat:1,text:next.events.join(' '),at:new Date().toISOString()});
      const secondSeq=say(1,second), lastSeq=say(1,last);
      const speaking=seq=>page.locator(`.wb-speech-card[data-seq="${seq}"]`);
      const firstCard=speaking(firstSeq);
      await firstCard.waitFor();
      assert.equal(await firstCard.locator('.wb-speech-text').innerText(),first);
      assert.equal(await firstCard.locator('.wb-speech-author b').innerText(),'蓝潮');
      const box=await firstCard.boundingBox();
      assert.ok(box.width>=300);
      assert.ok(await firstCard.locator('.wb-speech-text').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=20));
      assert.ok(await firstCard.getByRole('button',{name:'读全文'}).isHidden());
      for (const obstacle of [dlg,map.locator('.wb-camera-tools')]) {
        const b=await obstacle.boundingBox();
        assert.ok(box.x+box.width<=b.x || b.x+b.width<=box.x || box.y+box.height<=b.y || b.y+b.height<=box.y);
      }
      if (process.env.WHALELIFE_SPEECH_PREVIEW) await page.screenshot({path:process.env.WHALELIFE_SPEECH_PREVIEW});
      await dlg.locator('[data-filter=all]').click();
      assert.equal(await notes.getByText(first,{exact:true}).count(),1);
      async function passReadingTime(current) {
        const duration=await current.evaluate(el=>parseFloat(el.style.getPropertyValue('--wb-popup-duration')));
        assert.ok(duration>=6000);
        await page.clock.fastForward(duration+1);
      }
      await passReadingTime(firstCard);
      const long=speaking(secondSeq);
      const words=long.locator('.wb-speech-text');
      const read=long.getByRole('button',{name:'读全文'});
      await read.waitFor();
      assert.equal(await words.textContent(),second,'整段原话保留空格、换行、标点和表情');
      assert.equal(await words.locator('.wb-speech-aside').innerText(),'（从船舷边探头）');
      assert.ok(await words.evaluate(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)*3+1));
      assert.equal(await long.locator('[data-page],.wb-speech-page').count(),0);
      await long.hover();
      await passReadingTime(long);
      assert.ok(await long.isVisible(),'悬停阅读期间不会切换到下一条发言');
      await read.focus();
      await page.keyboard.press('Enter');
      assert.equal(await long.locator('.wb-speech-read').getAttribute('aria-expanded'),'true');
      assert.ok(await words.evaluate(el=>document.activeElement===el && el.scrollHeight>el.clientHeight));
      await page.keyboard.press('End');
      await page.waitForFunction(()=>document.querySelector('.wb-speech-text')?.scrollTop>0);
      await page.mouse.move(3,3);
      await passReadingTime(long);
      assert.equal(await words.textContent(),second);
      await page.keyboard.press('Escape');
      assert.equal(await long.locator('.wb-speech-read').getAttribute('aria-expanded'),'false');
      await long.getByRole('button',{name:'关闭这条发言'}).click();
      await page.mouse.move(3,3);
      const final=speaking(lastSeq);
      await final.waitFor();
      assert.equal(await final.locator('.wb-speech-text').textContent(),last);
      await passReadingTime(final);
      assert.equal(await card.count(),0,'继续轮询和切换筛选均不重播');
      await page.evaluate(()=>{
        Object.defineProperty(document,'hidden',{value:true,configurable:true});
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const away='你去看别处的时候，潮水又涨了一点。';
      say(1,away);
      await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
      await notes.getByText(away,{exact:true}).waitFor();
      assert.equal(await card.count(),0,'回到页面只在记录里补齐旧消息');
      active.id=randomUUID();
      active.events=[];
      const existing='这桌之前已经聊过码头了。';
      say(1,existing);
      await notes.getByText(existing,{exact:true}).waitFor({state:'attached'});
      assert.equal(await card.count(),0,'切桌后历史发言不会弹出');
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  }));

test('现金耗尽后，实际走完最后一步再退场、归还店铺并保留原席位结算', {timeout:45000}, () =>
  withIsolatedHost(async ({app, origin, root, json}) => {
    const state = newGame({inviteWhale:false, botCount:1}, 6);
    state.players[0].cash = 2;
    state.shops[1] = {owner:1, level:1};
    state.shops[9] = {owner:0, level:3};
    state.shops[10] = {owner:0, level:1};
    const session = await json('/api/session/current');
    const id = randomUUID();
    await writeFile(join(root, 'plugins/games/data/matches', id + '.json'), JSON.stringify({
      id, gameId, sessionId:session.id, title:'鲸湾商街', startedAt:new Date().toISOString(),
      state, view:view(state), roles:state.players.map(p => p.role), version:1, events:[], moves:[],
      finished:false, contextMode:'off', reflectionStatus:'off', keepReflection:false, seenChat:0,
    }), {flag:'wx'});
    await app.runtime.action('games', 'reload');
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1280,height:760}, reducedMotion:'reduce'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      await page.addInitScript(observeBoard);
      await page.goto(origin + table);
      const map = page.locator('#game-board .wb-map');
      await map.locator('[data-tile="9"][data-owner-seat="0"]').waitFor({state:'attached'});
      const risk = page.locator('#my-standing');
      assert.equal(await risk.innerText(),'付租可能出局');
      assert.ok((await risk.getAttribute('title')).includes(view(state).board[1].name));
      await page.locator('#chat-tools').click();
      await page.locator('#info-seats-label').click();
      await json(api, {op:'action', id, version:1, action:'use-compass-1'});
      await page.waitForFunction(() => window.motion.includes(false));
      const walk = await page.evaluate(() => window.walk);
      const departure = walk.find(frame => frame.phase === 'roll');
      const payment = walk.find(frame => frame.phase === 'event');
      assert.equal(departure.myCash,'2');
      assert.equal(departure.myShops,'2 家店');
      assert.deepEqual(departure.visibleSeats, [0,1]);
      assert.deepEqual(departure.owned, [1,9,10]);
      assert.deepEqual(departure.info, {turn:'你的回合',funds:'2 贝币 · 2 铺',location:view(state).board[0].name,
        rosterCash:'2',bagHidden:false});
      const landed = walk.find(frame => frame.phase === 'land');
      assert.equal(landed.myCash,'0');
      assert.equal(landed.myShops,'0 家店');
      assert.deepEqual(landed.visibleSeats, [1]);
      assert.deepEqual(landed.owned, [1]);
      assert.deepEqual(landed.info, {turn:'你的回合',funds:'0 贝币 · 0 铺',location:'已出局',
        rosterCash:'0',bagHidden:false});
      assert.deepEqual(payment.visibleSeats, [1]);
      assert.deepEqual(payment.owned, [1]);
      assert.ok(payment.calls.some(([seat,mood]) => seat === 1 && mood === 'gain'));
      assert.equal(await page.locator('#info-turn').textContent(), '已结算');
      assert.equal(await page.locator('#my-standing').innerText(),'已出局');
      assert.ok(await page.locator('#chat-input').isEnabled());
      assert.ok(await page.locator('#bag-open').isHidden());
      await page.locator('#close-dialog').click();
      assert.ok(await page.locator('#players [data-seat-card="0"] .wb-out').isVisible());
      assert.equal(await map.locator('[data-tile="9"]').getAttribute('data-owner-seat'), null);
      assert.equal(await map.locator('[data-tile="9"]').getAttribute('data-level'), '0');
      await page.getByRole('button', {name:'查看结算'}).click();
      assert.match(await page.locator('.wb-ledger-row').last().innerText(), /你.*出局/s);
    } finally { await browser.close(); }
  }));
