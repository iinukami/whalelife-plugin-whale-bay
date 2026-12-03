/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { api, table, withIsolatedHost } from './isolated-host.mjs';

import { act, newGame, view } from '../src/engine.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

// Measure the painted crab in actual viewport screenshots. Using the map element for the
// search rectangle excludes identical avatars in chat and the roster. The token DOM, step
// events, sound, scroll position and timing callbacks are deliberately not the oracle.
async function findCrab(base64) {
  const response = await fetch('data:image/png;base64,' + base64);
  const image = await createImageBitmap(await response.blob());
  const {width,height} = image;
  const canvas = new OffscreenCanvas(width,height);
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(image, 0, 0);
  image.close();
  const {data} = ctx.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 1;
  const xs = [], ys = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = 4 * (y * width + x);
      if (data[p] === 226 && data[p+1] === 104 && data[p+2] === 66) {
        xs.push(x); ys.push(y);
      }
    }
  }
  if (xs.length < 18) return null;
  const mid = Math.floor(xs.length / 2);
  return {x:xs.sort((a,b) => a - b)[mid], y:ys[mid], ink:xs.length};
}

async function captureRoll(page, section, roll, directory) {
  const shots = [], viewport = page.viewportSize();
  const capture = async () => {
    const area = await section.boundingBox();
    assert.ok(area, '走棋画面已从页面消失');
    const x = Math.max(0,Math.ceil(area.x)), y = Math.max(0,Math.ceil(area.y));
    const width = Math.min(viewport.width, Math.floor(area.x + area.width)) - x;
    const height = Math.min(viewport.height, Math.floor(area.y + area.height)) - y;
    assert.ok(width > 0 && height > 0, '棋盘不在屏幕内');
    const before = performance.now();
    const png = await page.screenshot({scale:'css', clip:{x,y,width,height}});
    const at = (before + performance.now()) / 2;
    const pawn = await page.evaluate(findCrab, png.toString('base64'));
    if (pawn) { pawn.x += x; pawn.y += y; }
    const file = 'frame-' + String(shots.length).padStart(3,'0') + '.png';
    if (directory) await writeFile(join(directory,file), png);
    shots.push({at,file,pawn});
  };
  await capture();
  const clickedAt = performance.now();
  await roll.click();
  const until = performance.now() + 6200;
  do {
    await capture();
    await delay(80);
  } while (performance.now() < until);
  for (const shot of shots) shot.at = Math.round(shot.at - clickedAt);
  return shots;
}

// Seed 39 reaches 风向标 in round nine and then rolls 1 + 1. Seed 12 rolls 2 + 1
// into an immediate payout, so the next turn's roll button returns over the mobile map.
async function resumeFixture(host, page, {seed, actions, from}) {
  const id = (await host.json(api)).active.id;
  assert.match(id,/^[a-f0-9-]{36}$/);
  await page.goto('about:blank');
  const file = join(host.root, 'plugins/games/data/matches', id + '.json');
  const record = JSON.parse(await readFile(file, 'utf8'));
  let state = newGame({inviteWhale:false,botCount:0}, seed);
  for (let i=0; i<actions; i++) state = act(state, view(state).actions[0].id).state;
  assert.equal(state.players[0].position, from);
  Object.assign(record, {state, view:view(state), version:record.version + actions});
  await writeFile(file, JSON.stringify(record));
  await host.app.runtime.action('games','reload');
  await page.goto(host.origin + table);
}

for (const scenario of [
  {id:'table-wide', width:1360, height:820, motion:'no-preference'},
  {id:'table-reduced', width:1280, height:720, motion:'reduce'},
  {id:'table-center', width:1360, height:820, motion:'no-preference', fixture:{seed:39,actions:16,from:15}},
  {id:'standard', width:1360, height:820, motion:'no-preference', shared:true},
  {id:'table-mobile', width:390, height:844, motion:'no-preference', fixture:{seed:12,actions:0,from:0}},
]) {
  test('从游戏大厅掷骰后可看到棋子在不同街格间移动 · ' + scenario.id, {timeout:90000}, () =>
    withIsolatedHost(async host => {
      const {origin,json} = host;
      const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
      try {
        const context = await browser.newContext({viewport:{width:scenario.width,height:scenario.height},
          reducedMotion:scenario.motion,locale:'zh-CN'});
        assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
        const page = await context.newPage();
        await page.goto(origin + '/plugins/games/lobby');
        await page.getByRole('link', {name:'进入游戏 · 鲸湾商街'}).click();
        await page.waitForURL(url => url.pathname === table);
        await page.locator('#bot-count').selectOption('0');
        await page.getByRole('button', {name:'开一桌',exact:true}).click();
        await page.getByRole('button', {name:'掷骰子',exact:true}).waitFor();
        if (scenario.fixture) await resumeFixture(host, page, scenario.fixture);
        if (scenario.shared) await page.goto(origin + table.replace(/table$/, 'standard'));
        const roll = page.getByRole('button', {name:'掷骰子',exact:true});
        await roll.waitFor();
        const section = page.locator('.wb-map').first();
        const directory = process.env.WHALELIFE_WALK_EVIDENCE
          && join(process.env.WHALELIFE_WALK_EVIDENCE, scenario.id);
        if (directory) await mkdir(directory, {recursive:true});
        const samples = await captureRoll(page, section, roll, directory);
        const match = (await json(api)).active;
        const track = samples.filter(s => s.pawn);
        const distinct = [];
        for (const {pawn} of track) {
          if (distinct.every(p => Math.hypot(p.x - pawn.x, p.y - pawn.y) >= 13)) distinct.push(pawn);
        }
        const span = Math.max(0, ...distinct.flatMap(a => distinct.map(b => Math.hypot(a.x-b.x, a.y-b.y))));
        const result = {scenario:scenario.id,dice:match.view.dice,
          frames:samples.length, visible:track.length, distinct:distinct.length, span:Math.round(span)};
        if (directory) await writeFile(join(directory,'frames.json'), JSON.stringify({...result,samples},null,2));
        const diagnostic = JSON.stringify(result);
        if (scenario.id === 'table-mobile') {
          assert.deepEqual(match.view.dice, [2,1]);
          assert.equal(match.view.phase, 'roll');
          assert.ok(await roll.isVisible(), '下一轮的中央掷骰按钮应已出现');
          assert.ok(samples.at(-1).pawn, '下一轮等待掷骰时，画面应同时显示棋子 ' + diagnostic);
        }
        assert.ok(track.length >= samples.length * 0.7, '画面中大部分时间没有找到玩家的棋子 ' + diagnostic);
        assert.ok(distinct.length >= 3 && span >= 42, '画面中缺少可辨认的中间位置 ' + diagnostic);
      } finally { await browser.close(); }
    }));
}
