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
import { newGame, view } from '../src/engine.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

async function withinViewport(locator, label) {
  const bounds = await locator.evaluate(element => {
    const r = element.getBoundingClientRect();
    return { x:r.x, y:r.y, right:r.right, bottom:r.bottom, w:innerWidth, h:innerHeight };
  });
  assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.right <= bounds.w + 1 && bounds.bottom <= bounds.h + 1,
    label + ' 超出视窗 ' + JSON.stringify(bounds));
}

async function previewImage(page, name) {
  if (!process.env.WHALELIFE_GAME_PREVIEWS) return;
  const dir = new URL('../.artifacts/previews/', import.meta.url);
  await mkdir(dir, {recursive:true});
  await page.screenshot({path:fileURLToPath(new URL(name + '.png', dir))});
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
      await withinViewport(start, '开一桌');
      await withinViewport(tiles.first(), '码头');
      await withinViewport(tiles.last(), '客栈');
      await previewImage(page, 'harbour-window');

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
      const roll = page.locator('#actions button').first();
      await roll.waitFor({state:'visible'});
      const first = (await json(api)).active;
      assert.ok(first);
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
  withIsolatedHost(async ({app, origin, root, json}) => {
    const session = await json('/api/session/current');
    const state = newGame({inviteWhale:false, botCount:0}, 2);
    const match = {
      id:randomUUID(), sessionId:session.id, gameId, title:'鲸湾商街', startedAt:new Date().toISOString(),
      state, view:view(state), roles:['human'], version:1, events:[], moves:[], finished:false,
      contextMode:'off', reflectionStatus:'off', keepReflection:false,
    };
    await writeFile(join(root, 'plugins/games/data/matches', match.id + '.json'), JSON.stringify(match), {flag:'wx'});
    await app.runtime.action('games', 'reload');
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
