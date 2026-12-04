/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */

// The input is the same set of possible landings used for the public dice and
// fork previews. It contains only unavoidable payments and income for each path.
export function purchaseTargetForecast(desk, player, tileId, rows) {
  const tile = desk.board[tileId];
  if (!tile || tile.kind !== 'shop' || tile.owner === player.seat) return null;
  const price = tile.owner == null ? tile.price : tile.buyoutPrice;
  const quote = {格:tile.id, 店:tile.name, ...(tile.owner == null ? {开店价:price} : {收购价:price})};
  const atFork = desk.phase === 'route';
  const legal = new Set(desk.actions.map(action => action.id));
  const open = desk.routes.find(route => route.open);
  const ways = [];
  for (const [index, choices] of rows.entries()) {
    const steps = index + 1;
    const normal = !atFork && steps >= 2 && legal.has('roll');
    const compass = !atFork && legal.has('use-compass-' + steps);
    if (!atFork && !normal && !compass) continue;
    for (const [branch, landing] of choices.entries()) {
      if (landing.tileId !== tile.id) continue;
      const route = choices.length === 1 ? '直达' : branch === 0 ? '沿街' : open.name;
      const cash = player.cash + landing.cashChange;
      let way = ways.find(item => item.路线 === route && item.落地余 === cash);
      if (!way) {
        way = {路线:route, 落地余:cash};
        if (cash >= price) {
          way.买后余 = cash - price;
          if (cash === price) way.付清将出局 = true;
        } else {
          way.还差 = price - cash;
          if (cash === 0) way.落地即出局 = true;
        }
        ways.push(way);
      }
      if (normal) (way.普通点数 ??= []).push(steps);
      if (compass) (way.遥控步数 ??= []).push(steps);
    }
  }
  return ways.length ? {...quote, 走法:ways} : {...quote, 本次:'够不到'};
}

export function purchaseTargetAtFork(desk, player, tileId, landings) {
  return purchaseTargetForecast(desk, player, tileId, [landings]);
}
