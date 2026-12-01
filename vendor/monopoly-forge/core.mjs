/*! Adapted from Monopoly Forge, Copyright (c) 2026 Dimitriuses.
 * SPDX-License-Identifier: MIT
 * Upstream files and local adaptations are listed in ../../THIRD_PARTY_NOTICES.md.
 */

// utils/PRNG.ts. Each saved match supplies its own Mulberry32 stream.
export class PRNG {
  constructor(seed) {
    this.state = seed;
  }

  next() {
    this.state |= 0;
    this.state = (this.state + 0x6d2b79f5) | 0;
    let z = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    z = (z ^ (z + Math.imul(z ^ (z >>> 7), 61 | z))) >>> 0;
    return ((z ^ (z >>> 14)) >>> 0) / 0x100000000;
  }

  int(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
}

// game/Dice.ts. The caller supplies the match's RNG instead of Forge's default.
export function rollPair(rng) {
  const die1 = Math.min(6, Math.max(1, Math.floor(rng.next() * 6) + 1));
  const die2 = Math.min(6, Math.max(1, Math.floor(rng.next() * 6) + 1));
  return { die1, die2, total: die1 + die2 };
}

// game/Board.ts (move) and game/Movement.ts (circuit strategy).
export function walkBoard(from, steps, size) {
  if (!Number.isFinite(from) || !Number.isFinite(steps) || !Number.isSafeInteger(size) || size < 1) {
    throw new RangeError('Invalid board move');
  }
  const count = Math.floor(steps);
  const direction = count < 0 ? -1 : 1;
  const path = [];
  let at = ((Math.floor(from) % size) + size) % size;
  let laps = 0;
  for (let i = 0; i < Math.abs(count); i++) {
    at = ((at + direction) % size + size) % size;
    path.push(at);
    if (direction === 1 && at === 0) laps++;
  }
  return { to: at, path, laps };
}

// game/Bank.ts: cash checks from sellPropertyToPlayer and build. The caller
// records ownership when the purchase succeeds. Each shop has its own build
// prices, one per rung, and the bay has no shared inventory of buildings.
export function purchaseShop(cash, price) {
  return cash >= price ? cash - price : null;
}

export function upgradeShop(cash, level, upgradeCosts) {
  const next = level + 1;
  if (next > upgradeCosts.length) return null;
  const balance = purchaseShop(cash, upgradeCosts[level]);
  return balance === null ? null : { cash: balance, level: next };
}

// tiles/PropertyTile.ts (currentRent) and game/Rent.ts (quoteRent): a complete
// street increases only the unimproved rent. Each upgraded shop has its own rate.
export function shopRent(rentTiers, level, ownsWholeStreet = false) {
  const base = rentTiers[Math.min(level, rentTiers.length - 1)];
  if (level === 0 && ownsWholeStreet) return base * 2;
  return base;
}

// game/Bank.ts (transferBetweenPlayers). Return the actual transfer for a log.
export function payRent(payerCash, ownerCash, amount) {
  if (payerCash >= amount) {
    return { payerCash: payerCash - amount, ownerCash: ownerCash + amount, paid: amount };
  }
  return { payerCash: 0, ownerCash: ownerCash + payerCash, paid: payerCash };
}

// game/Bot.ts (shouldBuy, price profile): complete a group when affordable;
// otherwise keep the cash reserve. Only shops are ownable on this board.
export function botShouldBuy(cash, price, reserve, completesStreet = false) {
  if (cash < price) return false;
  if (completesStreet) return true;
  return cash - price >= reserve;
}
