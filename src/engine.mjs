/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { randomBytes } from 'node:crypto';
import {
  board, districts, rounds, soloTarget, startingCash, maxBots, news, routes,
  basePierIncome, pierIncomePerLevel, baseMarketIncome, marketIncomePerLevel,
} from './board.mjs';
import { rollDice, drawInt, walkBoard, purchaseShop, upgradeShop, shopRent, payRent, botShouldBuy } from './forge/rules.mjs';

const schema = 'whale-bay-shops/shopfront-v1';
const botNames = ['阿帆', '小螺', '阿礁', '星星'];
const bonusNames = { marketBonus: '下次出摊加收', pierBonus: '下次经码头加收', rentCredit: '可抵店费' };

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
    schema, seed, current: 0, round: 1, phase: 'roll', seq: 0, trail: [],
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

function routeOptions(state) {
  const route = routes.find(item => item.id === state.routeId);
  const street = walkBoard(route.from, state.remaining, board.length).path;
  const shortcut = [route.to, ...walkBoard(route.to, state.remaining - 1, board.length).path];
  return { route, street, shortcut };
}

function eventOptions(state) {
  const card = news.find(item => item.id === state.eventId);
  const actions = [{ id: 'collect', label: `领取 ${card.payout} 贝币` }];
  if (state.players[state.current].cash >= card.cost) {
    const benefit = card.bonus === 'race' ? `五成机会赢 ${card.amount} 贝币` : `${bonusNames[card.bonus]} ${card.amount}`;
    actions.push({ id: 'accept', label: `${card.offer} · 付 ${card.cost}，${benefit}` });
  }
  return actions;
}

function legalActions(state) {
  if (state.phase === 'finished') return [];
  if (state.phase === 'roll') return [{ id: 'roll', label: '掷骰子' }];
  if (state.phase === 'route') {
    const { route, street, shortcut } = routeOptions(state);
    return [
      { id: 'street', label: `沿街步行 → ${board[street.at(-1)].name} · 免费` },
      { id: route.id, label: `${route.name} → ${board[shortcut.at(-1)].name} · ${route.fare} 贝币` },
    ];
  }
  if (state.phase === 'event') return eventOptions(state);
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
  const trail = structuredClone(state.trail ?? []);
  const moved = trail.findLast(frame => frame.move);
  const featured = trail.findLast(frame => frame.event);
  const options = state.phase === 'route' ? routeOptions(state) : null;
  return {
    board: tiles, players, rankings: rankPlayers(players), current: state.current, round: state.round,
    rules: `每位店主每轮掷两颗骰子。奇数轮早潮鱼市有渡船，偶数轮晚风夜市开栈桥。经过开放的岔口且还有步数时，可付费抄近道，余下步数照走。只有实际经过码头才能领营业款。落在空铺可开店，回到自己的店可扩建至三级。落在他人的店要付店费，现金不足时免收余款。同街四家店归同一人时，一级店收费翻倍。码头发放 ${basePierIncome} 贝币，每级店铺再加 ${pierIncomePerLevel}。到集市可出摊，遇上街头事件有机会接下委托。第 ${rounds} 轮结束时按现金加开店、扩建投入结算。`
      + (players.length === 1 ? `单人目标是净资产达到 ${soloTarget} 贝币。` : '多人按净资产排名，同额并列。'),
    rounds, phase: state.phase, finished: state.phase === 'finished', actions: legalActions(state),
    dice: [...state.dice], diceSeat: state.diceSeat, lastLanding: state.lastLanding, message: state.message,
    routes: routes.map(route => ({ ...route, open: state.round % 2 === route.parity })),
    routeChoice: options ? { routeId: options.route.id, remaining: state.remaining,
      streetTo: options.street.at(-1), shortcutTo: options.shortcut.at(-1) } : null,
    seq: state.seq ?? 0, trail,
    lastMove: moved ? { seq: moved.seq, seat: moved.seat, ...moved.move } : null,
    lastEvent: featured ? { seq: featured.seq, seat: featured.seat, ...featured.event } : null,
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

function feature(frame, tile, kind, title, body) {
  frame.event = { tile: tile.id, kind, title, body };
}

function arriveAtShop(state, player, tile, events, frame) {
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
    const credit = Math.min(player.rentCredit ?? 0, rent);
    const settlement = payRent(player.cash, owner.cash, rent - credit);
    player.cash = settlement.payerCash;
    owner.cash = settlement.ownerCash + credit;
    const parts = [`${tile.name}应收 ${rent} 贝币。向${owner.name}实付 ${settlement.paid} 贝币。`];
    if (credit) {
      player.rentCredit -= credit;
      parts.push(`互助会代付 ${credit} 贝币。`);
    }
    if (settlement.paid + credit < rent) parts.push('现金已付清，余款免收。');
    const receipt = parts.join('');
    events.push(receipt);
    feature(frame, tile, 'rent', '进店消费', receipt);
  }
}

function pierIncome(state) {
  const player = state.players[state.current];
  return basePierIncome + assets(state, state.current).levels * pierIncomePerLevel + (player.pierBonus ?? 0);
}

function moveAlong(state, path, kind, events, frame) {
  const player = state.players[state.current];
  frame.move = { from: player.position, path, kind, roll: kind === 'roll' };
  if (frame.move.roll) frame.move.dice = [...state.dice];
  player.position = path.at(-1) ?? player.position;
  state.lastLanding = player.position;
  if (path.includes(0)) {
    const income = pierIncome(state);
    player.cash += income;
    delete player.pierBonus;
    events.push(`经过码头，领取 ${income} 贝币营业款。`);
    feature(frame, board[0], 'pier', '码头派息', `本次营业款到账 ${income} 贝币。`);
  }
}

function arrive(state, events, frame) {
  const player = state.players[state.current];
  const tile = board[player.position];
  state.phase = 'roll';
  if (tile.kind === 'shop') arriveAtShop(state, player, tile, events, frame);
  if (tile.kind === 'market') {
    const bonus = player.marketBonus ?? 0;
    const income = baseMarketIncome + assets(state, state.current).levels * marketIncomePerLevel + bonus;
    player.cash += income;
    delete player.marketBonus;
    const receipt = `在${tile.name}出摊收入 ${income} 贝币。` + (bonus ? `其中 ${bonus} 为预订摊位的额外收入。` : '');
    events.push(receipt);
    feature(frame, tile, 'market', tile.name + '开市', receipt);
  }
  if (tile.kind === 'event') {
    const cards = news.filter(card => card.tile === tile.id && (card.bonus !== 'rentCredit' || state.players.length > 1));
    const draw = drawInt(state.seed, 0, cards.length - 1);
    state.seed = draw.seed;
    const card = cards[draw.value];
    if (card.offer) {
      state.phase = 'event';
      state.eventId = card.id;
      events.push(`${card.title}。${card.body}`);
      feature(frame, tile, 'choice', card.title, card.body);
    } else {
      const change = Math.max(-player.cash, card.cash + (card.perShop ?? 0) * assets(state, state.current).shopCount);
      player.cash += change;
      const receipt = `${card.body}${change >= 0 ? '收入' : '支出'} ${Math.abs(change)} 贝币。`;
      events.push(card.title + '。' + receipt);
      feature(frame, tile, change < 0 ? 'cost' : 'reward', card.title, receipt);
    }
  }
  if (state.phase === 'roll') finishTurn(state, events);
}

function roll(state, events, frame) {
  const player = state.players[state.current];
  const dice = rollDice(state.seed);
  state.seed = dice.seed;
  state.dice = dice.dice;
  state.diceSeat = state.current;
  const walk = walkBoard(player.position, dice.total, board.length);
  const route = routes.find(item => item.parity === state.round % 2);
  const junction = [player.position, ...walk.path.slice(0, -1)].indexOf(route.from);
  const approach = junction >= 0 ? walk.path.slice(0, junction) : null;
  const prefix = `${player.name}掷出 ${dice.dice.join(' + ')}`;
  if (approach && player.cash + (approach.includes(0) ? pierIncome(state) : 0) >= route.fare) {
    state.remaining = dice.total - junction;
    state.routeId = route.id;
    state.phase = 'route';
    events.push(`${prefix}，在${board[route.from].name}遇到${route.name}。还剩 ${state.remaining} 步，可选择路线。`);
    moveAlong(state, approach, 'roll', events, frame);
    return;
  }
  events.push(`${prefix}，抵达${board[walk.to].name}。`);
  moveAlong(state, walk.path, 'roll', events, frame);
  arrive(state, events, frame);
}

function followRoute(state, actionId, events, frame) {
  const { route, street, shortcut } = routeOptions(state);
  const player = state.players[state.current];
  const walking = actionId === 'street';
  const path = walking ? street : shortcut;
  const name = walking ? '沿街步行' : `付 ${route.fare} 贝币走${route.name}`;
  if (!walking) player.cash -= route.fare;
  events.push(`${player.name}${name}，抵达${board[path.at(-1)].name}。`);
  delete state.routeId;
  delete state.remaining;
  moveAlong(state, path, actionId, events, frame);
  arrive(state, events, frame);
}

function resolveEvent(state, actionId, events, frame) {
  const card = news.find(item => item.id === state.eventId);
  const player = state.players[state.current];
  let receipt;
  let kind = 'reward';
  if (actionId === 'collect') {
    player.cash += card.payout;
    receipt = `${player.name}领到 ${card.payout} 贝币。`;
  } else {
    player.cash -= card.cost;
    if (card.bonus === 'race') {
      const draw = drawInt(state.seed, 0, 1);
      state.seed = draw.seed;
      if (draw.value === 1) {
        player.cash += card.amount;
        receipt = `付了 ${card.cost} 贝币报名费。纸帆第一个冲线，奖金 ${card.amount} 贝币到账！`;
      } else {
        kind = 'cost';
        receipt = `一阵逆风吹偏了纸帆，这次只付了 ${card.cost} 贝币报名费。`;
      }
    } else {
      player[card.bonus] = (player[card.bonus] ?? 0) + card.amount;
      receipt = `${player.name}${card.offer}，支付 ${card.cost} 贝币。${bonusNames[card.bonus]} ${card.amount} 贝币。`;
    }
  }
  events.push(card.title + '。' + receipt);
  feature(frame, board[card.tile], kind, card.title, receipt);
  delete state.eventId;
  finishTurn(state, events);
}

export function act(previous, actionId) {
  checkRules(previous);
  if (!legalActions(previous).some(option => option.id === actionId)) throw Error('这一步当前不可用，请查看棋盘上的合法行动。');
  const state = structuredClone(previous);
  const player = state.players[state.current];
  const tile = board[player.position];
  const events = [];
  const frame = { seq: (state.seq ?? 0) + 1, seat: state.current, round: state.round };
  if (actionId === 'roll') {
    roll(state, events, frame);
  } else if (state.phase === 'route') {
    followRoute(state, actionId, events, frame);
  } else if (state.phase === 'event') {
    resolveEvent(state, actionId, events, frame);
  } else {
    if (actionId === 'buy') {
      player.cash = purchaseShop(player.cash, tile.price);
      state.shops[tile.id] = { owner: state.current, level: 1 };
      events.push(`${player.name}花 ${tile.price} 贝币开了${tile.name}。`);
      feature(frame, tile, 'buy', tile.name + '开张', events.at(-1));
    } else if (actionId === 'upgrade') {
      const owned = state.shops[tile.id];
      const upgraded = upgradeShop(player.cash, owned.level - 1, tile.upgradeCosts);
      const price = player.cash - upgraded.cash;
      player.cash = upgraded.cash;
      owned.level = upgraded.level + 1;
      events.push(`${player.name}花 ${price} 贝币，把${tile.name}升到 ${owned.level} 级。`);
      feature(frame, tile, 'upgrade', tile.name + '扩建', events.at(-1));
    } else {
      events.push(`${player.name}保留了现金。`);
    }
    finishTurn(state, events);
  }
  if (actionId === 'buy' || actionId === 'upgrade') frame.shop = { id:tile.id, ...state.shops[tile.id] };
  const cashChanges = state.players.map((p, seat) => ({ seat, delta: p.cash - previous.players[seat].cash }))
    .filter(change => change.delta !== 0);
  if (cashChanges.length) frame.cashChanges = cashChanges;
  state.seq = frame.seq;
  state.trail = [...(state.trail ?? []).slice(-15), frame];
  state.message = events.join(' ');
  return { state, events };
}

function routeValue(state, path, fare) {
  const tile = board[path.at(-1)];
  const player = state.players[state.current];
  const holdings = assets(state, state.current);
  let value = -fare + (path.includes(0) ? pierIncome(state) : 0);
  if (tile.kind === 'market') return value + baseMarketIncome + holdings.levels * marketIncomePerLevel + (player.marketBonus ?? 0);
  if (tile.kind === 'event') return value + 12;
  if (tile.kind === 'shop') {
    const owned = state.shops[tile.id];
    if (owned && owned.owner !== state.current) return value - Math.max(0, rentAt(state, tile) - (player.rentCredit ?? 0));
    if (!owned && player.cash + value >= tile.price) value += Math.min(rounds - state.round, 7) * 4;
    if (owned && owned.level < 3) value += Math.min(rounds - state.round, 5) * 2;
  }
  return value;
}

export function bot(state) {
  checkRules(state);
  const options = legalActions(state);
  if (!options.length) throw Error('棋局已经结束。');
  if (options.length === 1) return options[0].id;
  const player = state.players[state.current];
  if (state.phase === 'route') {
    const { route, street, shortcut } = routeOptions(state);
    return routeValue(state, shortcut, route.fare) > routeValue(state, street, 0) ? route.id : 'street';
  }
  if (state.phase === 'event') {
    const card = news.find(item => item.id === state.eventId);
    if (player.cash - card.cost < 45) return 'collect';
    if (card.bonus === 'race') return card.amount / 2 - card.cost > card.payout ? 'accept' : 'collect';
    const remainingTurns = rounds - state.round;
    const minimumTurns = card.bonus === 'marketBonus' ? 6 : 3;
    return remainingTurns >= minimumTurns && !player[card.bonus] ? 'accept' : 'collect';
  }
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
