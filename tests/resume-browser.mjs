/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('从其他页面回到同一桌后，亲手掷出的第一步仍会走过街道', {timeout:50000}, () =>
  withIsolatedHost(async ({ origin, json }) => {
    await json(api, {op:'start', gameId, seating:{inviteWhale:false, botCount:0}});
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM,
      ignoreDefaultArgs:['--disable-back-forward-cache']});
    try {
      const context = await browser.newContext({viewport:{width:1100,height:720}, reducedMotion:'no-preference'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      await page.goto(origin + table);
      const roll = page.getByRole('button', {name:'掷骰子'});
      await roll.waitFor();
      await page.evaluate(() => {
        window.fromPageCache = false;
        window.addEventListener('pageshow', event => { window.fromPageCache = event.persisted; });
      });
      await page.goto(origin + '/plugins/games/lobby');
      const refreshed = page.waitForResponse(res => res.url() === origin + api && res.request().method() === 'GET');
      await page.goBack({waitUntil:'commit'});
      await refreshed;
      assert.ok(await page.evaluate(() => window.fromPageCache), '浏览器应恢复原页面及其棋盘实例');
      await page.evaluate(() => {
        const atlas = document.querySelector('.wb-atlas');
        const pawn = atlas.querySelector('.wb-piece[data-seat="0"] svg');
        window.walkPositions = new Set();
        function sample() {
          const p = pawn.getBoundingClientRect(), a = atlas.getBoundingClientRect();
          window.walkPositions.add([p.x-a.x,p.y-a.y].map(Math.round).join(','));
          requestAnimationFrame(sample);
        }
        sample();
      });
      await roll.click();
      await page.waitForFunction(() => window.walkPositions.size >= 8, undefined, {timeout:9000})
        .catch(async err => { throw Error('回桌后的首掷只绘制了 ' + await page.evaluate(() => window.walkPositions.size) + ' 个位置', {cause:err}); });
    } finally {
      await browser.close();
    }
  }));
