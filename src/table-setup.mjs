/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { randomUUID } from 'node:crypto';
import { act, applySeason, newGame, validateSeason } from './engine.mjs';

// The parent accepts registered actions and seating only. The opaque first-turn
// action binds the separately submitted settings to one unopened table.
export function tableSetup(now = Date.now) {
  const pending = new Map();
  function stage({key, mapId, roundLimit}) {
    if (typeof key !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key)) throw Error('本桌开局凭据无效。');
    validateSeason(mapId, roundLimit, false);
    const time = now();
    for (const [id, entry] of pending) if (entry.until <= time) pending.delete(id);
    const prior = pending.get(key);
    if (prior && (prior.mapId !== mapId || prior.roundLimit !== roundLimit)) throw Error('另一个窗口已选择本桌的地图和轮数，请刷新查看。');
    if (!prior && pending.size >= 256) throw Error('正在确认的开桌设置过多，请稍后再试。');
    pending.set(key, {mapId, roundLimit, until:time + 15 * 60_000});
  }
  return {
    stage,
    newGame(seating) { return {...newGame(seating), setupKey:randomUUID()}; },
    act(state, action) {
      if (!state.setupKey || action !== 'configure-' + state.setupKey) return act(state, action);
      const settings = pending.get(state.setupKey);
      if (!settings || settings.until <= now()) throw Error('请在鲸湾商街的开桌页重新确认地图与赛程。');
      // The parent can retry after an archive-write failure. Keep the same
      // settings available until expiry, and let the saved state retire the key.
      return applySeason(state, settings);
    },
    async receive(req, res) {
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.setHeader('Cache-Control','no-store');
      try {
        if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw Error('请通过开桌表单选择地图和轮数。');
        let bytes = 0;
        const chunks = [];
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 1024) throw Error('开桌设置过长。');
          chunks.push(chunk);
        }
        stage(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.end(JSON.stringify({ok:true}));
      } catch (error) {
        res.statusCode = 400;
        res.end(JSON.stringify({error:error.message}));
      }
    },
  };
}
