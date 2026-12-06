/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { api, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

async function withGamePage(check) {
  await withIsolatedHost(async ({ origin, json }) => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN'});
      assert.ok((await context.request.post(origin + '/api/login',{data:{}})).ok());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(origin + table);
      await check(page, async () => (await json(api)).active);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}

test('港湾自定四轮，从集市购买路障，再从地图选择脚下', {timeout:100000}, () =>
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
    await page.locator('#bag-open').click();
    const compass = page.locator('.bag-item[data-item="compass"]');
    await compass.locator('select').selectOption('use-compass-6');
    await compass.getByRole('button',{name:'使用并走棋'}).click();
    const stock = page.locator('#actions [data-action="stock-barrier"]');
    await stock.waitFor();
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
    await page.locator('#bag-open').click();
    await page.locator('.bag-item[data-item="barrier"] button').click();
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
