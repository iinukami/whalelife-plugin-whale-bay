/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { readFile } from 'node:fs/promises';
import { newGame, view, modelView, modelActions, turnPlanSpec, resolveTurnPlan, act, bot } from './src/engine.mjs';
import { board, rounds, maxBots } from './src/board.mjs';

const id = 'whale-bay-shops';
const title = '鲸湾商街';
const base = '/plugins/games/' + id + '/';
const assets = [
  ['table.js', 'text/javascript; charset=utf-8'],
  ['voice.js', 'text/javascript; charset=utf-8'],
  ['table.css', 'text/css; charset=utf-8'],
  ['sound.js', 'text/javascript; charset=utf-8'],
  ['pawns.js', 'text/javascript; charset=utf-8'],
  ['pawns.css', 'text/css; charset=utf-8'],
  ['board.js', 'text/javascript; charset=utf-8'],
  ['board.css', 'text/css; charset=utf-8'],
  ['harbour-atlas.webp', 'image/webp'],
] as const;

export async function apply(ctx: any) {
  const games = ctx.get('games');
  const files = await Promise.all(assets.map(async ([name, mime]) => ({
    name, mime, body: await readFile(new URL('./web/' + name, import.meta.url)),
  })));
  await games.registerGame({
    id, title, category: '经营桌游', renderer: base + 'board.js',
    description: '从码头出发，沿街开店。再走回自己的铺子，可以添置设备，提高下一位客人的消费。',
    tags: [board.length + ' 格港湾', rounds + ' 轮', '可单人游玩'],
    seating: { inviteWhale: { default: false },
      botCount: { min: 0, max: maxBots, defaultWithWhale: 0, defaultWithoutWhale: 1 } },
  }, { newGame, view, modelView, modelActions, turnPlanSpec, resolveTurnPlan, act, bot }, ctx.signal);
  const page = await readFile(new URL('./web/table.html', import.meta.url));
  const sharedTable = await games.getTablePage(id);
  const preview = view(newGame({ inviteWhale: false, botCount: 0 }, 1));
  const previewBody = JSON.stringify({ ...preview, startingCash: preview.players[0].cash, players: [], rankings: [], actions: [], soloTarget: null });
  ctx.web.page(base + 'table', (_req: any, res: any) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(page);
  }, { title, navigation: true, settings: true });
  ctx.web.page(base + 'preview.json', (_req: any, res: any) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(previewBody);
  });
  ctx.web.page(base + 'standard', (_req: any, res: any) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(sharedTable);
  });
  for (const { name, mime, body } of files) {
    ctx.web.page(base + name, (_req: any, res: any) => {
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'no-cache');
      res.end(body);
    });
  }
}
