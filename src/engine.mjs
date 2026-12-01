/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { randomBytes } from 'node:crypto';
import {
  board, districts, rounds, soloTarget, startingCash, maxBots, news,
  basePierIncome, pierIncomePerLevel, baseMarketIncome, marketIncomePerLevel,
} from './board.mjs';
import { rollDice, drawInt, walkBoard, purchaseShop, upgradeShop, shopRent, payRent, botShouldBuy } from './forge/rules.mjs';

const schema = 'whale-bay-shops/shopfront-v1';
const botNames = ['阿帆', '小螺', '阿礁', '星星'];

function checkRules(state) {
  if (state?.schema !== schema) throw Error('这份存档不适用于鲸湾商街，请从对应游戏查看原对局。');
}

export function newGame({ inviteWhale = false, botCount = inviteWhale ? 0 : 1 } = {}, seed = randomBytes(4).readUInt32LE()) {
  if (typeof inviteWhale !== 'boolean' || !Number.isInteger(botCount) || botCount < 0 || botCount > maxBots) {
    throw Error('开桌人数无效，请重新选择是否邀请鲸鲸及机器人数。');
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('无效的游戏随机种子。');
  const seats = [{ role: 'human', name: '你' }];
  if (inviteWhale) seats.push({ role: 'whale', name: '鲸鲸' });
  for (const name of botNames.slice(0, botCount)) seats.push({ role: 'bot', name });
  return {
    schema, seed, current: 0, round: 1, phase: 'roll',
    players: seats.map(seat => ({ ...seat, cash: startingCash, position: 0 })),
    shops: board.map(() => null), dice: [], diceSeat: null, lastLanding: null,
    message: seats.length === 1
      ? `单人开店。第 ${rounds} 轮打烊，试着做到 ${soloTarget} 贝币净资产。`
      : `各位店主在码头集合。第 ${rounds} 轮打烊，按净资产排名。`,
  };
}

function assets(state, seat) {
  let shopCount = 0;
  let levels = 0;
  let worth = state.players[seat].cash;
  for (const tile of board) {
    const owned = state.shops[tile.id];
    if (owned?.owner !== seat) continue;
    shopCount++;
    levels += owned.level;
    worth += tile.price;
    for (let step = 1; step < owned.level; step++) worth += tile.upgradeCosts[step - 1];
  }
  return { shopCount, levels, worth };
}

function rankPlayers(players) {
  const standings = players.map(({ seat, netWorth }) => ({ seat, worth: netWorth }));
  standings.sort((a, b) => b.worth - a.worth || a.seat - b.seat);
  for (const [index, item] of standings.entries()) {
    const previous = standings[index - 1];
    item.rank = previous?.worth === item.worth ? previous.rank : index + 1;
  }
  return standings;
}

function rentAt(state, tile) {
  const owned = state.shops[tile.id];
  if (!owned) return tile.rents[0];
  const complete = districts.get(tile.group).every(other => state.shops[other.id]?.owner === owned.owner);
  return shopRent(tile.rents, owned.level - 1, complete);
}

function legalActions(state) {
  if (state.phase === 'finished') return [];
  if (state.phase === 'roll') return [{ id: 'roll', label: '掷骰子' }];
  const player = state.players[state.current];
  const tile = board[player.position];
  const owned = state.shops[tile.id];
  const actions = [];
  if (state.phase === 'buy' && !owned && tile.kind === 'shop' && player.cash >= tile.price) {
    actions.push({ id: 'buy', label: `开店 · ${tile.price} 贝币` });
  }
  if (state.phase === 'upgrade' && owned?.owner === state.current && owned.level <= tile.upgradeCosts.length) {
    const price = tile.upgradeCosts[owned.level - 1];
    if (player.cash >= price) actions.push({ id: 'upgrade', label: `升至 ${owned.level + 1} 级 · ${price} 贝币` });
  }
  actions.push({ id: 'pass', label: '保留现金' });
  return actions;
}

export function view(state) {
  checkRules(state);
  const players = state.players.map((player, seat) => {
    const { shopCount, worth } = assets(state, seat);
    return { ...player, seat, shopCount, netWorth: worth };
  });
  const tiles = board.map(tile => {
    if (tile.kind !== 'shop') return { id: tile.id, kind: tile.kind, name: tile.name };
    const owned = state.shops[tile.id];
    const level = owned?.level ?? 0;
    return {
      id: tile.id, name: tile.name, kind: tile.kind, group: tile.group, price: tile.price,
      owner: owned?.owner ?? null, level, rent: rentAt(state, tile),
      upgradeCost: tile.upgradeCosts[Math.max(0, level - 1)] ?? null,
    };
  });
  return {
    board: tiles, players, rankings: rankPlayers(players), current: state.current, round: state.round,
    rules: `每位店主每轮掷两颗骰子走一次。落在空铺可开店，回到自己的店可扩建至三级；落在他人的店要付店费，现金不足时免收余款。同街四家店归同一人时，一级店收费翻倍。每经过码头领 ${basePierIncome} 贝币，每级店铺再加 ${pierIncomePerLevel}；集市和街头事件也影响现金。第 ${rounds} 轮结束时按现金加开店、扩建投入结算。`
      + (players.length === 1 ? `单人目标是净资产达到 ${soloTarget} 贝币。` : '多人按净资产排名，同额并列。'),
    rounds, phase: state.phase, finished: state.phase === 'finished', actions: legalActions(state),
    dice: [...state.dice], diceSeat: state.diceSeat, lastLanding: state.lastLanding, message: state.message,
    soloTarget: players.length === 1 ? soloTarget : null,
  };
}

function finishTurn(state, events) {
  if (state.current === state.players.length - 1) {
    if (state.round === rounds) {
      state.phase = 'finished';
      if (state.players.length === 1) {
        const { worth } = assets(state, 0);
        events.push(`本季打烊，净资产 ${worth} 贝币，${worth >= soloTarget ? '达成' : '未达成'} ${soloTarget} 贝币的开店目标。`);
      } else {
        events.push('本季打烊，按现金和店铺价值结算。');
      }
      return;
    }
    state.round++;
  }
  state.current = (state.current + 1) % state.players.length;
  state.phase = 'roll';
}

function arriveAtShop(state, player, tile, events) {
  const owned = state.shops[tile.id];
  if (!owned) {
    if (player.cash >= tile.price) {
      state.phase = 'buy';
      events.push(`这里可以花 ${tile.price} 贝币开店。`);
    } else {
      events.push(`开店需要 ${tile.price} 贝币，现金不足。`);
    }
  } else if (owned.owner === state.current) {
    const upgradePrice = tile.upgradeCosts[owned.level - 1];
    if (upgradePrice !== undefined && player.cash >= upgradePrice) {
      state.phase = 'upgrade';
      events.push(`可以花 ${upgradePrice} 贝币扩建自己的店铺。`);
    } else {
      events.push(upgradePrice === undefined ? '自己的店铺已升至最高等级。' : '自己的店铺暂时没有足够的扩建资金。');
    }
  } else {
    const owner = state.players[owned.owner];
    const rent = rentAt(state, tile);
    const settlement = payRent(player.cash, owner.cash, rent);
    player.cash = settlement.payerCash;
    owner.cash = settlement.ownerCash;
    events.push(`向${owner.name}支付 ${settlement.paid} 贝币店费。` + (settlement.paid < rent ? '现金已付清，余款免收。' : ''));
  }
}

function roll(state, events) {
  const player = state.players[state.current];
  const dice = rollDice(state.seed);
  state.seed = dice.seed;
  state.dice = dice.dice;
  state.diceSeat = state.current;
  const walk = walkBoard(player.position, dice.total, board.length);
  player.position = walk.to;
  state.lastLanding = walk.to;
  const tile = board[walk.to];
  events.push(`${player.name}掷出 ${dice.dice.join(' + ')}，抵达${tile.name}。`);
  if (walk.laps) {
    const income = walk.laps * (basePierIncome + assets(state, state.current).levels * pierIncomePerLevel);
    player.cash += income;
    events.push(`经过码头，领取 ${income} 贝币营业款。`);
  }
  if (tile.kind === 'shop') arriveAtShop(state, player, tile, events);
  if (tile.kind === 'market') {
    const income = baseMarketIncome + assets(state, state.current).levels * marketIncomePerLevel;
    player.cash += income;
    events.push(`出摊收入 ${income} 贝币。`);
  }
  if (tile.kind === 'event') {
    const draw = drawInt(state.seed, 0, news.length - 1);
    state.seed = draw.seed;
    const card = news[draw.value];
    const change = Math.max(-player.cash, card.cash);
    player.cash += change;
    events.push(`${card.name}，${card.cash >= 0 ? '收入' : '支出'} ${Math.abs(change)} 贝币。`);
  }
  if (state.phase === 'roll') finishTurn(state, events);
}

export function act(previous, actionId) {
  checkRules(previous);
  if (!legalActions(previous).some(option => option.id === actionId)) throw Error('这一步当前不可用，请查看棋盘上的合法行动。');
  const state = structuredClone(previous);
  const player = state.players[state.current];
  const tile = board[player.position];
  const events = [];
  if (actionId === 'roll') {
    roll(state, events);
  } else {
    if (actionId === 'buy') {
      player.cash = purchaseShop(player.cash, tile.price);
      state.shops[tile.id] = { owner: state.current, level: 1 };
      events.push(`${player.name}花 ${tile.price} 贝币开了${tile.name}。`);
    } else if (actionId === 'upgrade') {
      const owned = state.shops[tile.id];
      const upgraded = upgradeShop(player.cash, owned.level - 1, tile.upgradeCosts);
      const price = player.cash - upgraded.cash;
      player.cash = upgraded.cash;
      owned.level = upgraded.level + 1;
      events.push(`${player.name}花 ${price} 贝币，把${tile.name}升到 ${owned.level} 级。`);
    } else {
      events.push(`${player.name}保留了现金。`);
    }
    finishTurn(state, events);
  }
  state.message = events.join(' ');
  return { state, events };
}

export function bot(state) {
  checkRules(state);
  const options = legalActions(state);
  if (!options.length) throw Error('棋局已经结束。');
  if (options.length === 1) return options[0].id;
  const player = state.players[state.current];
  const tile = board[player.position];
  const owned = state.shops[tile.id];
  // A stall that opens early gets several rounds of turnover. Keep a float for visiting rivals.
  const reserve = state.round <= rounds - 3 ? 45 : 75;
  if (!owned) {
    const completesStreet = districts.get(tile.group).every(other =>
      other.id === tile.id || state.shops[other.id]?.owner === state.current);
    return botShouldBuy(player.cash, tile.price, reserve, completesStreet) ? 'buy' : 'pass';
  }
  return player.cash - tile.upgradeCosts[owned.level - 1] >= reserve ? 'upgrade' : 'pass';
}
