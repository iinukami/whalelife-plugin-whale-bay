/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { PRNG, rollPair } from '../../vendor/monopoly-forge/core.mjs';

export {
  walkBoard, shopRent, purchaseShop, upgradeShop, payRent, botShouldBuy,
} from '../../vendor/monopoly-forge/core.mjs';

export function rollDice(seed) {
  const rng = new PRNG(seed);
  const { die1, die2, total } = rollPair(rng);
  return { seed: rng.state >>> 0, dice: [die1, die2], total };
}

export function drawInt(seed, min, max) {
  const rng = new PRNG(seed);
  const value = rng.int(min, max);
  return { seed: rng.state >>> 0, value };
}
