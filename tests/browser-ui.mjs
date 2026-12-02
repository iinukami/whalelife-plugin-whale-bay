/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';
import { act, bot, newGame, view } from '../src/engine.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

async function withinViewport(locator, label) {
  const bounds = await locator.evaluate(element => {
    const r = element.getBoundingClientRect();
    return { x:r.x, y:r.y, right:r.right, bottom:r.bottom, w:innerWidth, h:innerHeight };
  });
  assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.right <= bounds.w + 1 && bounds.bottom <= bounds.h + 1,
    label + ' 超出视窗 ' + JSON.stringify(bounds));
}

async function resizeTable(page, width, height) {
  await page.setViewportSize({width, height});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function previewImage(target, name) {
  if (!process.env.WHALELIFE_GAME_PREVIEWS) return;
  const dir = new URL('../.artifacts/previews/', import.meta.url);
  await mkdir(dir, {recursive:true});
  await target.screenshot({path:fileURLToPath(new URL(name + '.png', dir))});
}

async function seatAtSavedTable({ app, root, json }, state, events = []) {
  const session = await json('/api/session/current');
  const match = {
    id:randomUUID(), sessionId:session.id, gameId, title:'鲸湾商街', startedAt:new Date().toISOString(),
    state, view:view(state), roles:state.players.map(player => player.role), version:1, moves:[], events,
    seenChat:events.length, finished:false, contextMode:'off', reflectionStatus:'off', keepReflection:false,
  };
  await writeFile(join(root, 'plugins/games/data/matches', match.id + '.json'), JSON.stringify(match), {flag:'wx'});
  await app.runtime.action('games', 'reload');
  return match;
}

// Detect a real, non-silent Web Audio rendering during a roll. Do not take over audio playback.
function listenForAudio() {
  const Original = window.AudioContext;
  if (!Original) return;
  window.__peak = 0;
  let measuringRoll = false;
  document.addEventListener('whale-bay:sound', event => {
    if (event.detail.cue === 'roll') measuringRoll = true;
  });
  window.AudioContext = class extends Original {
    createGain() {
      const gain = super.createGain();
      const connect = gain.connect.bind(gain);
      gain.connect = (dest, ...args) => {
        if (dest === this.destination) {
          const analyser = this.createAnalyser();
          analyser.fftSize = 2048;
          connect(analyser);
          const samples = new Float32Array(analyser.fftSize);
          const sample = () => {
            if (measuringRoll) {
              analyser.getFloatTimeDomainData(samples);
              for (const v of samples) window.__peak = Math.max(window.__peak, Math.abs(v));
            }
            if (window.__peak < 0.001) requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }
        return connect(dest, ...args);
      };
      return gain;
    }
  };
}

test('从宿主进入大窗口，切换尺寸、静音及掷骰后仍在同一桌', {timeout:100000}, () =>
  withIsolatedHost(async ({ origin, json }) => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1440,height:900}, locale:'zh-CN', reducedMotion:'no-preference'});
      await context.addInitScript(listenForAudio);
      const login = await context.request.post(origin + '/api/login', {data:{}});
      assert.equal(login.status(), 200);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(origin + '/#plugin:games%2Fwhale-bay-shops');
      await page.waitForURL(url => url.pathname === table);
      const tiles = page.locator('#game-board [data-tile]');
      await tiles.last().waitFor({state:'visible'});
      assert.equal(await tiles.count(), 24);
      const start = page.locator('#start-form button[type=submit]');
      await start.waitFor({state:'visible'});
      assert.ok(await start.isEnabled());
      assert.equal((await json(api)).active, null);
      const picker = page.locator('#pawn-picker');
      assert.equal(await picker.locator('[data-pawn-option]').count(), 6);
      await picker.locator('[data-pawn-option=turtle]').click();
      await picker.locator('[data-pawn-role=whale]').click();
      await picker.locator('[data-pawn-option=gull]').click();
      assert.equal(await picker.locator('[data-pawn-role=human] svg').getAttribute('data-pawn-id'), 'turtle');
      assert.equal(await picker.locator('[data-pawn-role=whale] svg').getAttribute('data-pawn-id'), 'gull');
      assert.equal((await json(api)).active, null, '挑棋子不会提早开局');
      await withinViewport(start, '开一桌');
      await withinViewport(tiles.first(), '码头');
      await withinViewport(tiles.last(), '客栈');
      await previewImage(page, 'harbour-window');
      await previewImage(picker, 'harbour-choose-pawns');

      const win = page.locator('#game-window');
      const initial = await win.boundingBox();
      assert.ok(initial.width > 1080 && initial.height > 620, JSON.stringify(initial));
      await page.locator('#maximize').click();
      await page.waitForFunction(() => document.querySelector('#maximize').getAttribute('aria-pressed') === 'true');
      const maximized = await win.boundingBox();
      assert.ok(maximized.width >= initial.width && maximized.height >= initial.height);
      await page.locator('#restore').click();
      await page.waitForFunction(() => document.querySelector('#restore').getAttribute('aria-pressed') === 'true');
      const restored = await win.boundingBox();
      assert.ok(Math.abs(restored.width - initial.width) <= 2);

      for (const viewport of [{width:1280,height:720}, {width:390,height:844}]) {
        await page.setViewportSize(viewport);
        await withinViewport(page.locator('#maximize'), '最大化');
        await withinViewport(tiles.first(), '码头');
        await withinViewport(tiles.last(), '客栈');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        if (viewport.width === 390) await previewImage(page, 'harbour-mobile');
      }
      await page.setViewportSize({width:1440,height:900});
      const sound = page.locator('#sound-button');
      await sound.click();
      assert.equal(await sound.getAttribute('aria-pressed'), 'false');
      await page.reload();
      assert.equal(await sound.getAttribute('aria-pressed'), 'false');
      await sound.click();
      assert.equal(await sound.getAttribute('aria-pressed'), 'true');
      await page.locator('#bot-count').selectOption('0');
      await start.click();
      const roll = page.getByRole('button', {name:'掷骰子', exact:true});
      await roll.waitFor({state:'visible'});
      const first = (await json(api)).active;
      assert.ok(first);
      const myPiece = page.locator('#game-board .wb-piece[data-seat="0"] svg');
      assert.equal(await myPiece.getAttribute('data-pawn-id'), 'turtle');
      await page.locator('#change-pawns').click();
      const modal = page.locator('#desk-dialog');
      await modal.locator('[data-pawn-option=octopus]').click();
      await page.locator('#close-dialog').click();
      assert.equal(await myPiece.getAttribute('data-pawn-id'), 'octopus');
      await page.reload();
      assert.equal(await myPiece.getAttribute('data-pawn-id'), 'octopus');
      assert.equal((await json(api)).active.version, first.version, '只换棋子不改变回合');
      assert.ok(await page.locator('#chat-input').isVisible(), '开桌后就能发第一条消息');
      await page.evaluate(() => {
        window.__cues = [];
        document.addEventListener('whale-bay:sound', e => window.__cues.push(e.detail.cue));
      });
      await roll.click();
      await page.waitForFunction(() => window.__cues.includes('roll') && window.__cues.includes('step'));
      await page.waitForFunction(() => window.__peak > 0.001);
      const advanced = (await json(api)).active;
      assert.equal(advanced.id, first.id);
      assert.ok(advanced.version > first.version);
      await previewImage(page, 'harbour-turn');
      await page.locator('#maximize').click();
      await page.locator('#restore').click();
      assert.equal((await json(api)).active.id, first.id);
      const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#detach').click()]);
      await popup.locator('#game-board [data-tile]').first().waitFor();
      await page.locator('#detached-note').waitFor({state:'visible'});
      const popupSize = await popup.evaluate(() => ({w:outerWidth,h:outerHeight}));
      assert.ok(popupSize.w > 800 && popupSize.h > 560, JSON.stringify(popupSize));
      assert.ok(await popup.locator('#detach').isHidden());
      await popup.close();
      await page.locator('#detached-note').waitFor({state:'hidden'});
      assert.equal((await json(api)).active.id, first.id);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }));

test('真实棋盘走到渡口，搭船后揭晓事件并由玩家选择', {timeout:60000}, () =>
  withIsolatedHost(async host => {
    const { origin, json } = host;
    const match = await seatAtSavedTable(host, newGame({inviteWhale:false, botCount:0}, 2));
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1400,height:860}, reducedMotion:'no-preference'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      await page.goto(origin + table);
      await page.locator('[data-action=roll]').click();
      const ferry = page.locator('[data-action=ferry]');
      await ferry.waitFor({state:'visible'});
      await withinViewport(ferry, '渡船选择');
      assert.match(await ferry.innerText(), /18 贝币/);
      await previewImage(page, 'harbour-crossing');
      await ferry.click();
      const collect = page.locator('[data-action=collect]');
      await collect.waitFor({state:'visible'});
      const featured = page.locator('#game-board .wb-toast:not([hidden])');
      await featured.getByText('纸帆抢风赛', {exact:true}).waitFor();
      await featured.evaluate(node => Promise.all(node.getAnimations().map(a => a.finished.catch(() => {}))));
      const choice = (await json(api)).active;
      assert.equal(choice.view.phase, 'event');
      assert.equal(choice.view.players[0].cash, 302);
      await previewImage(page, 'harbour-event');
      await page.emulateMedia({reducedMotion:'reduce'});
      await collect.click();
      await page.locator('[data-action=roll]').waitFor({state:'visible'});
      const after = (await json(api)).active;
      assert.equal(after.id, match.id);
      assert.equal(after.view.round, 2);
      assert.equal(after.view.players[0].cash, 318);
    } finally {
      await browser.close();
    }
  }));

test('棋盘旁的桌聊可直接收发，保留草稿、阅读位置及重试回执', {timeout:60000}, () =>
  withIsolatedHost(async host => {
    const { app, origin, json } = host;
    let state = newGame({inviteWhale:true, botCount:2}, 19);
    const events = [];
    const note = (kind, seat, round, text) => events.push({kind, seat, round, text,
      seq:events.length + 1, at:new Date().toISOString()});
    while (state.round < 3) {
      const next = act(state, bot(state));
      note('action', state.current, state.round, next.events.join(' '));
      state = next.state;
    }
    const lines = ['码头见！', '来啦，我带上了海图。', '这条街开了几家店？', '沿路看看就知道啦。',
      '看到灯塔了。', '从鱼市也能坐船过去。', '票价是多少？', '横湾渡船一趟十八贝币。'];
    lines.forEach((line, i) => note('chat', i % 2, 2, line));
    const match = await seatAtSavedTable(host, state, events);
    const original = '这轮我想去渡口。';
    const reply = '好，我在岸边等你。';
    app.llm.chat = async request => {
      const last = request.messages.at(-1);
      if (last.role !== 'tool') return {text:'', usage:{}, toolCalls:[
        {id:randomUUID(), name:'games_table_now', arguments:'{}'},
      ]};
      const { result } = JSON.parse(last.content);
      const message = result.events.findLast(event => event.kind === 'chat' && event.seat === 0);
      return {text:JSON.stringify({say:message.text === original ? reply : '看来能赶上下一班。'}), toolCalls:[], usage:{}};
    };

    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1280,height:720}, locale:'zh-CN'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      await page.goto(origin + table);
      const input = page.getByRole('textbox', {name:'本桌公开消息'});
      const submit = page.locator('#chat-submit');
      const notes = page.locator('#notes');
      await notes.getByText(lines.at(-1), {exact:true}).waitFor();
      await withinViewport(input, '聊天输入');
      await withinViewport(submit, '发送');
      const seats = page.locator('#players .wb-seat');
      const rects = await seats.evaluateAll(cards => cards.map(card => {
        const {x, y, width} = card.getBoundingClientRect();
        return {x, y, width};
      }));
      assert.equal(rects.length, 4);
      assert.ok(rects[0].y === rects[1].y && rects[2].y === rects[3].y && rects[2].y > rects[0].y, JSON.stringify(rects));
      assert.ok(rects[0].x === rects[2].x && rects[1].x === rects[3].x && Math.abs(rects[0].width - rects[1].width) < 2);
      assert.ok(await notes.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop <= 2));
      await notes.evaluate(el => { el.scrollTop = 0; });
      await input.fill(original);
      const fromPeer = '鱼市的船刚到。';
      await json(api, {op:'chat', id:match.id, text:fromPeer, requestId:randomUUID()});
      await notes.getByText(fromPeer, {exact:true}).waitFor({state:'attached'});
      assert.equal(await input.inputValue(), original);
      assert.ok(await input.evaluate(el => document.activeElement === el));
      assert.ok(await notes.evaluate(el => el.scrollTop < 3), '新消息不打断回看');
      await resizeTable(page, 1440, 900);
      await resizeTable(page, 1280, 720);
      assert.ok(await notes.evaluate(el => el.scrollTop < 3), '改变窗口大小时仍停在正在阅读的上文');

      await page.locator('#rules-button').click();
      await page.locator('#close-dialog').click();
      await page.locator('#activity-only').click();
      assert.equal(await notes.getByText(fromPeer, {exact:true}).count(), 0);
      await notes.getByText(events.findLast(e => e.kind === 'action').text, {exact:true}).waitFor();
      await page.locator('#chat-only').click();
      assert.equal(await input.inputValue(), original);

      // The host accepts the message; the browser loses only its reply. Retrying must not duplicate it.
      const requestIds = [];
      await page.route(origin + api, async route => {
        const req = route.request();
        const command = req.method() === 'POST' && req.postDataJSON();
        if (command?.op === 'chat') {
          requestIds.push(command.requestId);
          if (requestIds.length === 1) {
            assert.ok((await route.fetch()).ok());
            return route.abort('connectionreset');
          }
        }
        await route.continue();
      });
      await input.press('Enter');
      await page.locator('#notice').waitFor({state:'visible'});
      assert.equal(await input.inputValue(), original);
      await submit.click();
      await page.waitForFunction(() => document.querySelector('#chat-input').value === '');
      assert.equal(requestIds.length, 2);
      assert.ok(requestIds[0] && requestIds[0] === requestIds[1]);
      const latest = (await json(api)).active;
      assert.equal(latest.id, match.id);
      assert.equal(latest.events.filter(e => e.text === original).length, 1);
      await notes.getByText(original, {exact:true}).waitFor();
      await notes.getByText(reply, {exact:true}).waitFor();

      for (const [width, height] of [[1440,900], [1280,720], [853,480], [390,844], [390,650]]) {
        await resizeTable(page, width, height);
        await page.evaluate(() => window.scrollTo(0, 0));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        await withinViewport(input, '聊天输入 ' + width);
        await withinViewport(submit, '发送 ' + width);
        await withinViewport(page.locator('#game-board .wb-viewport'), '行棋区域 ' + width);
        const messageBounds = await notes.getByText(reply, {exact:true}).evaluate(el => {
          const message = el.getBoundingClientRect();
          const list = el.closest('ol').getBoundingClientRect();
          return {top:message.top, bottom:message.bottom, listTop:list.top, listBottom:list.bottom};
        });
        assert.ok(messageBounds.top >= messageBounds.listTop - 1 && messageBounds.bottom <= messageBounds.listBottom + 1,
          width + '×' + height + ' 下应完整显示最新消息的正文 ' + JSON.stringify(messageBounds));
        await previewImage(page, 'harbour-chat-' + width);
        if (width === 1440) await previewImage(page.locator('.controls'), 'harbour-chat-sidebar');
      }

      await input.fill('只留在这一桌的草稿');
      await json('/api/session/current', {create:true});
      await json(api, {op:'start', gameId, seating:{inviteWhale:false, botCount:0}});
      await notes.getByText(reply, {exact:true}).waitFor({state:'detached'});
      assert.equal(await input.inputValue(), '', '新对局清空旧桌草稿');
    } finally {
      await browser.close();
    }
  }));
