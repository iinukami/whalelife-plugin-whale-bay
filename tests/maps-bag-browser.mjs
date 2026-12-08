/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';
import { readModelTable, requestModelTable } from './model-table.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

async function withGamePage(check) {
  await withIsolatedHost(async ({ app, origin, json }) => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN'});
      assert.ok((await context.request.post(origin + '/api/login',{data:{}})).ok());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(origin + table);
      await check(page, async () => (await json(api)).active, json, app);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

test('掷骰旁的背包可使用遥控骰，在集市补货后能在全屏放路障', {timeout:100000}, () =>
  withGamePage(async (page, match) => {
    await page.locator('#level-map').selectOption('harbor');
    assert.ok(await page.locator('#my-desk').isHidden());
    await page.locator('#season-mode').selectOption('custom');
    await page.locator('#custom-rounds').fill('4');
    await page.locator('#bot-count').selectOption('0');
    await page.locator('#start').click();
    await page.locator('#roll-dice').waitFor();
    const started = await match();
    assert.equal(started.view.mapId, 'harbor');
    assert.equal(started.view.rounds, 4);
    assert.equal(await page.locator('#my-round').innerText(), '第 1 / 4 轮');
    assert.equal(await page.locator('#my-cash').innerText(), String(started.view.players[0].cash));
    const roll = page.getByRole('button', {name:'掷骰子', exact:true});
    const bag = page.locator('#roll-prompt').getByRole('button', {name:'背包', exact:true});
    const diceBox = await roll.boundingBox();
    const bagBox = await bag.boundingBox();
    const gap = bagBox.x - diceBox.x - diceBox.width;
    assert.ok(gap > 0 && gap <= 12, '背包按钮应紧邻掷骰按钮，点击区域分开');
    assert.ok(Math.abs(bagBox.y + bagBox.height / 2 - diceBox.y - diceBox.height / 2) < 2);
    await bag.click();
    assert.ok(await page.locator('#desk-dialog').evaluate(el => el.matches(':modal')));
    assert.equal((await match()).version, started.version, '打开背包不应消耗回合');
    const compass = page.locator('.bag-item[data-item="compass"]');
    await compass.locator('select').selectOption('use-compass-6');
    await compass.getByRole('button',{name:'使用并走棋'}).click();
    const stock = page.locator('#actions [data-action="stock-barrier"]');
    await stock.waitFor();
    assert.ok(await bag.isHidden(), '在集市购买阶段收起中央掷骰与背包');
    assert.match(await stock.innerText(),/48/);
    const atMarket = await match();
    assert.equal(atMarket.view.players[0].position,6);
    await stock.click();
    await page.locator('#roll-dice').waitFor();
    const stocked = await match();
    assert.equal(stocked.view.players[0].cash, atMarket.view.players[0].cash - 48);
    assert.equal(stocked.view.players[0].inventory.barrier,1);
    assert.equal(await page.locator('#my-cash').innerText(),String(stocked.view.players[0].cash));
    await page.reload();
    await page.locator('#game-board .wb-full-label').click();
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    await bag.click();
    const place = page.locator('.bag-item[data-item="barrier"] button');
    await place.click();
    assert.ok(await bag.isHidden());
    await page.locator('#barrier-cancel').click();
    assert.ok(await bag.evaluate(el => el === document.activeElement));
    await bag.click();
    await place.click();
    const targets = page.locator('#game-board .wb-barrier-target');
    assert.deepEqual((await targets.evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.tile)))).sort((a,b)=>a-b),[3,4,5,6,7,8,9]);
    await targets.and(page.locator('[data-tile="6"]')).click();
    await stock.waitFor();
    const stopped = await match();
    assert.equal(stopped.view.players[0].position,6);
    assert.equal(stopped.view.players[0].inventory.barrier ?? 0,0);
    assert.deepEqual(stopped.view.barriers,[]);
    assert.equal(stopped.view.rounds,4);
  }));

test('环岛商路从开局预览进入生存赛，刷新后保留地图与赛制', {timeout:75000}, () =>
  withGamePage(async (page, match) => {
    await page.locator('#level-map').selectOption('island');
    await page.locator('#bot-count').selectOption('1');
    await page.locator('#season-mode').selectOption('survival');
    await page.locator('#start').click();
    await page.locator('#roll-dice').waitFor();
    const first = await match();
    assert.equal(first.view.mapId,'island');
    assert.equal(first.view.rounds,null);
    assert.equal(await page.locator('#my-round').innerText(), '第 1 轮 · 无限生存');
    assert.deepEqual(first.view.routes.map(r=>[r.from,r.to,r.fare]),[[3,12,10],[20,7,16]]);
    await page.reload();
    await page.locator('#roll-dice').waitFor();
    const resumed = await match();
    assert.equal(resumed.id,first.id);
    assert.equal(resumed.view.mapId,'island');
    assert.equal(resumed.view.rounds,null);
  }));

test('开桌后设置提交中断，两页都能恢复同一桌的岛图与自定37轮', {timeout:75000}, () =>
  withGamePage(async (page, match) => {
    await page.locator('#level-map').selectOption('island');
    await page.locator('#season-mode').selectOption('custom');
    await page.locator('#custom-rounds').fill('37');
    await page.route('**/whale-bay-shops/setup', route => route.abort());
    await page.locator('#start').click();
    await page.getByRole('button',{name:'确认本桌设置'}).waitFor();
    const initial = await match();
    await page.reload();
    await page.getByRole('button',{name:'确认本桌设置'}).waitFor();
    assert.equal(await page.locator('#custom-rounds').inputValue(),'37');
    const other = await page.context().newPage();
    try {
      await other.goto(page.url());
      const resume = other.getByRole('button',{name:'确认本桌设置'});
      await resume.waitFor();
      assert.equal(await other.locator('#level-map').inputValue(),'island');
      assert.equal(await other.locator('#custom-rounds').inputValue(),'37');
      await resume.click();
      await other.locator('#roll-dice').waitFor();
      const recovered = await match();
      assert.equal(recovered.id,initial.id);
      assert.equal(recovered.view.mapId,'island');
      assert.equal(recovered.view.rounds,37);
      assert.equal(recovered.view.round,1);
      assert.equal(recovered.view.lastMove,null);
      assert.equal(recovered.version,initial.version + 1);
    } finally { await other.close(); }
  }));

test('全屏可取消或确认重开，原桌留档，下一桌在同一会话恢复所选地图与赛程', {timeout:75000}, () =>
  withGamePage(async (page, match, json) => {
    await page.locator('#invite-whale').setChecked(false);
    await page.locator('#bot-count').selectOption('0');
    await page.locator('#start').click();
    await page.locator('#roll-dice').waitFor();
    const session = (await json('/api/session/current')).id;
    const first = await match();
    const oldChat = '下一局去环岛商路看看。';
    await json(api, {op:'chat', id:first.id, text:oldChat});
    const before = await match();
    const myPiece = page.locator('#game-board .wb-piece[data-seat="0"] svg');
    const firstSkin = await myPiece.getAttribute('data-pawn-id');
    const restart = page.getByRole('button', {name:'重新开局', exact:true});
    await restart.waitFor();
    await page.locator('#game-board .wb-full-label').click();
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    const commands = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === api) commands.push(request.postDataJSON());
    });

    await restart.click();
    const dialog = page.getByRole('dialog');
    const form = dialog.locator('#start-form');
    await form.getByLabel('地图关卡').selectOption('island');
    await form.getByLabel('赛程').selectOption('custom');
    await form.locator('#custom-rounds').fill('7');
    await form.locator('[data-pawn-option=turtle]').click();
    await dialog.getByRole('button', {name:'取消', exact:true}).click();
    await form.waitFor({state:'hidden'});
    assert.deepEqual(await match(), before, '取消后游戏、桌聊和版本应保持原样');
    assert.equal(await myPiece.getAttribute('data-pawn-id'), firstSkin);
    assert.deepEqual(commands, []);

    await restart.click();
    await form.getByLabel('地图关卡').selectOption('island');
    await form.getByLabel('赛程').selectOption('custom');
    await form.locator('#custom-rounds').fill('6');
    await form.locator('[data-pawn-option=octopus]').click();
    await form.locator('#invite-whale').setChecked(false);
    await form.getByLabel('机器人店主').selectOption('1');
    const setupRoute = '**/whale-bay-shops/setup';
    await page.route(setupRoute, route => route.abort());
    await form.getByRole('button', {name:'结束本局并开新局'}).click();
    const recover = page.getByRole('button', {name:'确认本桌设置', exact:true});
    await recover.waitFor();
    const fresh = await match();
    assert.notEqual(fresh.id, first.id);
    assert.equal((await json('/api/session/current')).id, session);
    assert.equal(commands.filter(c => c.id === first.id && c.action === 'end-season').length, 1);
    assert.equal(commands.filter(c => c.op === 'start').length, 1);
    const old = (await json(api + '?id=' + encodeURIComponent(first.id))).match;
    assert.ok(old.finished);
    assert.equal(old.view.endReason, 'restart');
    assert.deepEqual(old.events.slice(0, before.events.length), before.events);
    assert.ok(old.events.some(e => e.text === oldChat));

    await page.unroute(setupRoute);
    await recover.click();
    await page.locator('#my-round').filter({hasText:'第 1 / 6 轮'}).waitFor();
    const second = await match();
    assert.equal(second.id, fresh.id, '设置重试继续使用已开好的新桌');
    assert.equal(second.view.mapId, 'island');
    assert.deepEqual(second.roles, ['human','bot']);
    assert.equal(await myPiece.getAttribute('data-pawn-id'), 'octopus');
    assert.ok(!second.events.some(e => e.text === oldChat));
    assert.deepEqual((await json(api)).history.map(h => h.id), [second.id, first.id]);
  }));

test('等待真实局后记录时，重开只接续一次；留桌或切会话都会取消接续', {timeout:90000}, () =>
  withGamePage(async (page, match, json, app) => {
    let gate;
    const reflection = '我记得码头，下回再来逛。';
    app.llm.chat = async request => {
      const decision = readModelTable(request.messages);
      if (!decision) return requestModelTable();
      if (decision.结果) return {text:'码头再见。',usage:{},toolCalls:[]};
      if (decision.mode === 'turn' && decision.view.actions[0]?.id === 'farewell') {
        return {text:JSON.stringify({action:'farewell',say:'码头再见。'}), usage:{}, toolCalls:[]};
      }
      assert.equal(decision.mode, 'reflection');
      await gate.promise;
      return {text:JSON.stringify({reflection}), usage:{}, toolCalls:[]};
    };
    const hasModes = Object.hasOwn((await json(api)).settings, 'contextMode');
    await json(api, {op:'settings', ...(hasModes ? {contextMode:'summary'} : {keepReflection:true})});
    const session = (await json('/api/session/current')).id;
    const seating = {inviteWhale:true, botCount:0};
    const start = () => json(api, {op:'start', gameId, seating});
    const restart = page.getByRole('button', {name:'重新开局', exact:true});
    const stay = page.getByRole('button', {name:'留在本桌', exact:true});
    let starts = 0;
    page.on('request', req => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === api && req.postDataJSON().op === 'start') starts++;
    });
    async function waitForReflection() {
      const active = await match();
      assert.equal(active.keepReflection, true);
      if (hasModes) assert.equal(active.contextMode, 'summary');
      gate = Promise.withResolvers();
      await restart.click();
      await page.getByRole('button', {name:'结束本局并开新局'}).click();
      await stay.waitFor();
      const pending = await match();
      assert.equal(pending.id, active.id);
      assert.equal(pending.view.endReason, 'restart');
      assert.equal(pending.reflectionStatus, 'pending');
      const goodbye = page.locator('#restart-farewell');
      await goodbye.waitFor({state:'visible'});
      assert.ok((await goodbye.textContent()).endsWith('：码头再见。'));
      return active.id;
    }

    try {
      await start();
      await page.reload();
      const firstId = await waitForReflection();
      assert.equal(starts, 0);
      gate.resolve();
      await page.locator('#roll-dice').waitFor();
      const next = await match();
      assert.notEqual(next.id, firstId);
      assert.equal(starts, 1);
      const first = (await json(api + '?id=' + encodeURIComponent(firstId))).match;
      assert.equal(first.reflectionStatus, 'saved');
      assert.equal(first.reflection, reflection);
      assert.equal(first.events.filter(e => e.kind === 'chat' && e.seat === 1 && e.text === '码头再见。').length,1);

      await waitForReflection();
      await stay.click();
      await stay.waitFor({state:'hidden'});
      gate.resolve();
      await page.getByRole('button', {name:'再开一桌'}).waitFor();
      const kept = await match();
      assert.equal(kept.id, next.id);
      assert.equal(kept.reflectionStatus, 'saved');
      assert.equal(starts, 1, '留在本桌后不能自动开新桌');

      await start();
      await page.reload();
      const thirdId = await waitForReflection();
      await json('/api/session/current', {create:true});
      await page.locator('#setup #start').waitFor();
      assert.equal(await match(), null);
      gate.resolve();
      await json('/api/session/current', {id:session});
      await page.getByRole('button', {name:'再开一桌'}).waitFor();
      assert.equal((await match()).id, thirdId);
      assert.equal(starts, 1, '切会话后待开桌意图应作废');
    } finally { gate?.resolve(); }
  }));
