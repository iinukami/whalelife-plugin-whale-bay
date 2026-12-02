/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { newGame, view } from '../src/engine.mjs';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('顺风骰在揭晓时显示三颗，棋子起步后收起', {timeout:45000}, () =>
  withIsolatedHost(async ({json, origin}) => {
    await json(api,{op:'start',gameId,seating:{inviteWhale:false,botCount:0}});
    const browser = await chromium.launch({headless:true,executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1280,height:760}});
      assert.ok((await context.request.post(origin + '/api/login',{data:{}})).ok());
      const page = await context.newPage();
      await page.goto(origin + table);
      await page.locator('#bag-open').click();
      await page.locator('.bag-item[data-item="wind"]').getByRole('button',{name:'使用并走棋'}).click();
      const tray = page.locator('#game-board .wb-dice-tray');
      await tray.locator('.wb-die').nth(2).waitFor();
      const faces = await tray.locator('.wb-die').evaluateAll(nodes => nodes.map(node => Number(node.dataset.value)));
      assert.equal(faces.length,3);
      const actual = (await json(api)).active.view;
      assert.deepEqual(faces,actual.dice);
      assert.equal(actual.players[0].inventory.wind,0);
      await page.locator('#game-board .wb-moving .wb-piece-body').waitFor();
      assert.equal(await tray.isVisible(),false);
    } finally { await browser.close(); }
  }));

async function seatAtFrontage({ app, root, json }) {
  const state = newGame({inviteWhale:true, botCount:0}, 6);
  state.round = 4;
  state.players[0].position = 23;
  state.players[1].position = 5;
  state.shops[1] = {owner:1, level:1};
  state.shops[2] = {owner:1, level:2};
  const session = await json('/api/session/current');
  const match = {
    id:randomUUID(), sessionId:session.id, gameId, title:'鲸湾商街', startedAt:new Date().toISOString(),
    state, view:view(state), roles:state.players.map(player => player.role), version:1, moves:[], events:[],
    seenChat:0, finished:false, contextMode:'off', reflectionStatus:'off', keepReflection:false,
  };
  await writeFile(join(root,'plugins/games/data/matches',match.id + '.json'), JSON.stringify(match), {flag:'wx'});
  await app.runtime.action('games', 'reload');
}

// Capture the visible cash and signs at the instant the travelling pawn reaches each stop.
function watchBoard() {
  window.tradeFrames = [];
  document.addEventListener('whale-bay:step', ({detail}) => {
    const receipt = document.querySelector('#game-board .wb-cash-receipt');
    window.tradeFrames.push({
      seq:detail.seq, seat:detail.seat, phase:detail.phase, tile:detail.tile, text:detail.text,
      rollVisible:!!document.querySelector('#roll-dice')?.getClientRects().length,
      cash:[...document.querySelectorAll('#players [data-cash-seat]')].map(el => Number(el.textContent)),
      properties:[...document.querySelectorAll('#players .wb-shop-count')].map(el => el.textContent.trim()),
      mine:document.querySelector('.wb-tile[data-tile="2"]').classList.contains('wb-mine'),
      receipts:receipt.hidden ? [] : [...receipt.querySelectorAll('[data-flow]')].map(el =>
        [el.dataset.seat, el.dataset.flow, el.textContent.trim()]),
    });
  });
}

async function assertCentralRoll(page) {
  const roll = page.locator('#roll-dice[data-action="roll"]');
  await roll.waitFor();
  assert.ok(await roll.isEnabled());
  const rect = await roll.boundingBox();
  const work = await page.locator('.workspace').boundingBox();
  const screen = page.viewportSize();
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  assert.ok(Math.abs(x - (work.x + work.width / 2)) <= 4, '掷骰按钮未水平对齐游戏区域中心');
  assert.ok(Math.abs(y - (work.y + work.height / 2)) <= 4, '掷骰按钮未垂直对齐游戏区域中心');
  assert.ok(Math.abs(x - screen.width / 2) <= 10 && Math.abs(y - screen.height / 2) <= 45,
    '桌面游戏的掷骰按钮偏离屏幕中央');
  assert.equal(await page.locator('#actions [data-action="roll"]').count(), 0);
  return roll;
}

test('中央掷骰、定步道具、连铺收租和收购即时展示', {timeout:80000}, () =>
  withIsolatedHost(async host => {
    const {app, json, origin} = host;
    await seatAtFrontage(host);
    // Hold the other seat until the browser has inspected both sides of the transfer.
    const opponent = Promise.withResolvers();
    app.llm.chat = async request => {
      await opponent.promise;
      const last = request.messages.at(-1);
      if (last.role !== 'tool') return {text:'', usage:{}, toolCalls:[
        {id:randomUUID(), name:'games_table_now', arguments:'{}'},
      ]};
      const {result} = JSON.parse(last.content);
      assert.ok(result.view.actions.some(choice => choice.id === 'use-compass-1'));
      return {text:JSON.stringify({action:'use-compass-1'}), usage:{}, toolCalls:[]};
    };
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({viewport:{width:1280,height:760}, locale:'zh-CN', reducedMotion:'no-preference'});
      await context.addInitScript(watchBoard);
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + table);
      const roll = await assertCentralRoll(page);
      const firstShop = page.locator('.wb-tile[data-tile="1"]');
      const secondShop = page.locator('.wb-tile[data-tile="2"]');
      const chain = firstShop.locator('.wb-chain-rent');
      assert.ok(await chain.isVisible());
      assert.match(await chain.innerText(), /2铺合租\s*34/);
      assert.equal(await firstShop.getAttribute('data-owner-seat'), '1');
      assert.match(await secondShop.locator('.wb-owner').innerText(), /鲸鲸.*2级/);
      const facade = secondShop.locator('canvas.wb-storefront');
      const beforeSale = await facade.evaluate(canvas => canvas.toDataURL());
      assert.notEqual(beforeSale, await firstShop.locator('canvas.wb-storefront').evaluate(canvas => canvas.toDataURL()));

      await page.locator('#bag-open').click();
      const bag = page.getByRole('dialog', {name:'我的背包'});
      const compass = bag.locator('.bag-item[data-item="compass"]');
      const wind = bag.locator('.bag-item[data-item="wind"]');
      assert.match(await compass.innerText(), /持有 1/);
      assert.match(await wind.innerText(), /持有 1/);
      const stock = compass.locator('[data-action="stock-compass"]');
      assert.match(await stock.innerText(), /24 贝币/);
      assert.match(await wind.locator('[data-action="stock-wind"]').innerText(), /16 贝币/);
      await stock.click();
      await compass.getByText('持有 2', {exact:true}).waitFor();
      assert.equal(await stock.isEnabled(), false, '同轮只可购买一件道具');
      assert.match(await bag.locator('.bag-balance').innerText(), /296 贝币/);
      await compass.locator('select[aria-label$="步数"]').selectOption('use-compass-3');
      await compass.getByRole('button', {name:'使用并走棋'}).click();
      await bag.waitFor({state:'hidden'});
      const buyout = page.locator('#actions [data-action="buyout"]');
      await buyout.waitFor();
      assert.match(await buyout.innerText(), /鱼丸摊.*152 贝币/);
      const rented = (await json(api)).active.view;
      assert.deepEqual(rented.dice, [3]);
      assert.equal(rented.players[0].inventory.compass, 1);
      assert.equal(rented.players[0].position, 2);
      assert.deepEqual(rented.players.map(p => p.cash), [337,354]);
      const journey = await page.evaluate(() => window.tradeFrames.filter(f => f.seq === 2));
      assert.deepEqual(journey.filter(f => f.phase === 'step').map(f => f.tile), [0,1,2]);
      assert.ok(journey.every(f => !f.rollVisible), '移动或选购地产时，中央掷骰不应出现');
      const pier = journey.find(f => f.phase === 'step' && f.tile === 0);
      assert.deepEqual(pier.cash, [371,320], '经过码头时立即收到营业款');
      assert.deepEqual(pier.receipts, [['0','in','你 ＋75']]);
      assert.deepEqual(journey.find(f => f.phase === 'step' && f.tile === 1).cash, [371,320],
        '经过第一家店时，名册不能提前显示终点租金');
      const arrival = journey.find(f => f.phase === 'land' && f.tile === 2);
      assert.deepEqual(arrival.cash, [337,354], '抵达时应同时向双方记入整段租金');
      assert.deepEqual(arrival.receipts, [['0','out','你 −34'],['1','in','鲸鲸 ＋34']]);
      assert.equal(arrival.mine, false);
      const rentText = journey.find(f => f.phase === 'event').text;
      assert.match(rentText, /34/);
      assert.doesNotMatch(rentText, /41|75/, '租金回执只显示落地交易，经过码头的营业款已经显示');
      if (process.env.WHALELIFE_GAME_PREVIEWS) {
        const dir = new URL('../.artifacts/previews/', import.meta.url);
        await mkdir(dir,{recursive:true});
        await page.screenshot({path:fileURLToPath(new URL('chain-buyout-060.png',dir))});
      }

      await buyout.click();
      await page.waitForFunction(() => window.tradeFrames.some(f => f.seq === 3 && f.phase === 'event'));
      const sale = await page.evaluate(() => window.tradeFrames.find(f => f.seq === 3 && f.phase === 'event'));
      assert.deepEqual(sale.cash, [185,506]);
      assert.deepEqual(sale.properties, ['1 铺','1 铺'], '交割时双方名下的铺数随地图一起更新');
      assert.deepEqual(sale.receipts, [['0','out','你 −152'],['1','in','鲸鲸 ＋152']]);
      assert.equal(sale.mine, true, '地块应在收购款交割时就换上我的店招');
      assert.equal(await secondShop.getAttribute('data-owner-seat'), '0');
      assert.equal(await secondShop.getAttribute('data-level'), '2');
      assert.match(await secondShop.locator('.wb-owner').innerText(), /我的.*2级/);
      assert.notEqual(await facade.evaluate(canvas => canvas.toDataURL()), beforeSale, '新业主可从建筑外观辨认');
      assert.equal(await chain.isVisible(), false, '连铺拆分后移除旧的合租牌');
      assert.equal(await firstShop.getAttribute('data-owner-seat'), '1');
      const transferred = (await json(api)).active.view;
      assert.equal(transferred.current, 1);
      assert.deepEqual(transferred.players.map(p => p.shopCount), [1,1]);
      await page.getByRole('button', {name:'在地图上查看你的 1 家店铺'}).waitFor();
      assert.equal(await roll.isVisible(), false, '对手行动时中央掷骰隐藏');

      opponent.resolve();
      await roll.waitFor();
      assert.equal((await json(api)).active.view.current, 0);
      await roll.click();
      await page.waitForFunction(() => window.tradeFrames.some(f => f.seq === 5 && f.phase === 'step'));
      const normal = await page.evaluate(() => window.tradeFrames.find(f => f.seq === 5 && f.phase === 'step'));
      assert.equal(normal.seat, 0);
      assert.equal(normal.rollVisible, false, '点击中央掷骰后移动过程中隐藏按钮');
      assert.deepEqual(errors, []);
    } finally {
      opponent.resolve();
      await browser.close();
    }
  }));
