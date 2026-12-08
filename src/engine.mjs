/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  board, districts, rounds, soloTarget, startingCash, maxBots, news, levels, items,
  basePierIncome, pierIncomePerLevel, baseMarketIncome, marketIncomePerLevel,
} from './board.mjs';
import { rollDice, drawInt, walkBoard, purchaseShop, upgradeShop, shopRent, payRent, botShouldBuy } from './forge/rules.mjs';
import { purchaseTargetForecast, purchaseTargetAtFork } from './purchase-target.mjs';

const schema = 'whale-bay-shops/shopfront-v1';
const botNames = ['阿帆', '小螺', '阿礁', '星星'];
const bonusNames = { marketBonus: '下次出摊加收', pierBonus: '下次经码头加收', rentCredit: '可抵店费' };

function checkRules(state) {
  if (state?.schema !== schema) throw Error('这份存档不适用于鲸湾商街，请从对应游戏查看原对局。');
}

function roundLimit(state) {
  return state.roundLimit === undefined ? rounds : state.roundLimit;
}

function remainingRounds(state) {
  return roundLimit(state) === null ? Infinity : Math.max(0, roundLimit(state) - state.round);
}

export function validateSeason(mapId, limit, solo) {
  if (typeof mapId !== 'string' || !Object.hasOwn(levels, mapId)) throw Error('这张地图不存在。');
  if (limit !== null && !(Number.isSafeInteger(limit) && limit > 0)) throw Error('请输入有效的正整数轮数。');
  if (limit === null && solo) throw Error('无限生存至少需要两位店主。');
}

function openingMessage(mapId, limit, solo) {
  const port = levels[mapId].name;
  if (limit === null) return `${port}开局。不限轮数，最后留在场上的店主获胜。`;
  return solo ? `${port}单人开店。第 ${limit} 轮打烊，试着做到 ${soloTarget} 贝币净资产。`
    : `各位店主在${port}集合。第 ${limit} 轮打烊，按净资产排名。`;
}

export function newGame({ inviteWhale = false, personaName, botCount = inviteWhale ? 0 : 1, mapId = 'harbor', roundLimit:limit = rounds } = {}, seed = randomBytes(4).readUInt32LE()) {
  if (typeof inviteWhale !== 'boolean' || !Number.isInteger(botCount) || botCount < 0 || botCount > maxBots) {
    throw Error('开桌人数无效，请重新选择是否邀请 AI 及机器人数。');
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('无效的游戏随机种子。');
  validateSeason(mapId, limit, !inviteWhale && !botCount);
  const seats = [{ role: 'human', name: '你' }];
  if (inviteWhale) {
    const name = typeof personaName === 'string' ? personaName.trim() : '';
    seats.push({ role: 'whale', name: name || '本地 AI' });
  }
  for (const name of botNames.slice(0, botCount)) seats.push({ role: 'bot', name });
  return {
    schema, rulesVersion:2, seed, mapId, roundLimit:limit, current: 0, round: 1, phase: 'roll', seq: 0, trail: [],
    players: seats.map(seat => ({ ...seat, cash: startingCash, position: 0, inventory:{compass:1} })),
    shops: board.map(() => null), dice: [], diceSeat: null, lastLanding: null,
    message: openingMessage(mapId, limit, seats.length === 1),
  };
}

// A persona can share a display name with another seat. Disambiguate text
// receipts while keeping the exact archived name on each seat.
export function seatLabel(desk, seat = desk.current) {
  const name = desk.players[seat].name;
  return desk.players.some((other, index) => index !== seat && other.name === name)
    ? `${name}（${seat}号席）` : name;
}

function shopWorth(tile, level) {
  return tile.upgradeCosts.slice(0, level - 1).reduce((sum, cost) => sum + cost, tile.price);
}

function buyoutPrice(tile, level) {
  return shopWorth(tile, level) * 2;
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
    worth += shopWorth(tile, owned.level);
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

// The street loops through the pier. Public stops and shortcuts never own frontage.
const shopRing = board.filter(tile => tile.kind === 'shop').map(tile => tile.id);
function adjacentShop(id, direction) {
  return shopRing[(shopRing.indexOf(id) + direction + shopRing.length) % shopRing.length];
}

function frontage(state, tile) {
  const owner = state.shops[tile.id]?.owner;
  if (owner == null) return {chain:[tile.id], chainRent:rentAt(state, tile)};
  let first = tile.id;
  while (state.shops[adjacentShop(first,-1)]?.owner === owner) {
    first = adjacentShop(first,-1);
    if (first === tile.id) { first = shopRing[0]; break; }
  }
  const chain = [];
  let next = first;
  do {
    chain.push(next);
    next = adjacentShop(next,1);
  } while (next !== first && state.shops[next]?.owner === owner);
  const chainRent = chain.reduce((sum, id) => sum + rentAt(state, board[id]), 0);
  return {chain, chainRent};
}

function shopSnapshot(state, tile, includeSingle = false) {
  const owned = state.shops[tile.id];
  const level = owned?.level ?? 0;
  const cluster = frontage(state, tile);
  return {
    id:tile.id, owner:owned?.owner ?? null, level, rent:rentAt(state, tile),
    upgradeCost:tile.upgradeCosts[Math.max(0, level - 1)] ?? null,
    ...(owned && {buyoutPrice:buyoutPrice(tile, level)}),
    ...(cluster.chain.length > 1 || includeSingle ? cluster : {}),
  };
}

function rollActions(state) {
  const player = state.players[state.current];
  const actions = [{id:'roll', label:'掷骰子'}];
  if (player.inventory?.compass) {
    for (let n = 1; n <= 6; n++) actions.push({id:'use-compass-' + n, label:`用遥控骰走 ${n} 格`});
  }
  if (player.inventory?.barrier) {
    for (let offset = -3; offset <= 3; offset++) {
      const tileId = (player.position + offset + board.length) % board.length;
      if (state.barriers?.some(block => block.tile === tileId)) continue;
      const distance = offset === 0 ? '脚下' : (offset < 0 ? '后' : '前') + Math.abs(offset) + '格';
      actions.push({id:'place-barrier-' + tileId, tileId, label:`路障 · ${distance} ${board[tileId].name}`});
    }
  }
  if (actions.length === 1) actions[0].forced = true;
  return actions;
}

function untilBarrier(path, barriers) {
  const stop = barriers?.length ? path.findIndex(id => barriers.some(block => block.tile === id)) : -1;
  return stop < 0 ? path : path.slice(0, stop + 1);
}

function routePaths(route, remaining, size, barriers) {
  const street = untilBarrier(walkBoard(route.from, remaining, size).path, barriers);
  const shortcut = untilBarrier([route.to, ...walkBoard(route.to, remaining - 1, size).path], barriers);
  return { route, street, shortcut };
}

function routeOptions(state) {
  return routePaths(levels[state.mapId ?? 'harbor'].routes.find(item => item.id === state.routeId), state.remaining, board.length, state.barriers);
}

// A roll can reach the junction exactly, stop there with steps remaining, or
// pass it without being offered a ride. Use the same walk for play and previews.
function walkUntilChoice(from, steps, size, route, cash, pierPayment, barriers) {
  const path = untilBarrier(walkBoard(from, steps, size).path, barriers);
  const junction = [from, ...path.slice(0, -1)].indexOf(route.from);
  if (junction >= 0) {
    const approach = path.slice(0, junction);
    if (cash + (approach.includes(0) ? pierPayment : 0) >= route.fare) {
      return { to:route.from, path:approach, remaining:steps - junction };
    }
  }
  return { to:path.at(-1), path, remaining:0 };
}

// Counts of ordered pairs of fair-die faces, starting at a total of two.
const pairWays = [1,2,3,4,5,6,5,4,3,2,1];

function eventDeck(tileId, seatCount) {
  return news.filter(card => card.tile === tileId && (card.bonus !== 'rentCredit' || seatCount > 1));
}

// Only publicly known, unavoidable cash changes enter the forecast. Prices are
// optional offers; an event remains unknown until the real landing draws it.
function landingPreview(desk, player, income, approach, path, fare = 0) {
  const approachPier = approach.includes(0);
  const beforeFare = player.cash + (approachPier ? income.经过码头 : 0);
  const charges = [];
  const pierReceipt = '码头+' + income.经过码头 + (player.pierBonus ? `（含本席券${player.pierBonus}）` : '');
  if (approachPier) charges.push(pierReceipt);
  if (fare) charges.push('路费-' + fare);
  if (fare && beforeFare === fare) {
    const junction = approach.at(-1) ?? player.position;
    return { tileId:junction, text:[junction, ...charges, '岔口余0', '出局'].join(' '), pier:approachPier,
      paid:0, canOpen:false, event:false, cashChange:-player.cash };
  }
  const crossedPier = path.includes(0);
  if (crossedPier) charges.push(pierReceipt);
  let cash = beforeFare - fare + (crossedPier ? income.经过码头 : 0);
  const tile = desk.board[path.at(-1) ?? player.position];
  const barrierHit = desk.barriers?.some(block => block.tile === tile.id) ?? false;
  if (barrierHit) charges.push('路障截停');
  let paid = 0, canOpen = false, purchase = '';
  function offer(label, price) {
    if (cash >= price) purchase = `可${label}${price}→余${cash - price}` + (cash === price ? '（付清出局）' : '');
  }
  if (tile.kind === 'shop') {
    if (tile.owner == null) {
      canOpen = cash >= tile.price;
      if (canOpen) offer('开', tile.price);
      else charges.push('开' + tile.price + '不足');
    } else if (tile.owner === player.seat) {
      charges.push('自家');
      if (tile.upgradeCost != null) offer('扩', tile.upgradeCost);
    } else {
      const due = tile.chainRent ?? tile.rent;
      const credit = Math.min(player.rentCredit ?? 0, due);
      const settlement = payRent(cash, desk.players[tile.owner].cash, due - credit);
      cash = settlement.payerCash;
      paid = settlement.paid;
      charges.push(`向${tile.owner}号实付租${paid}`);
      if (credit) charges.push('本席券抵' + credit);
      if (cash > 0 && tile.buyoutPrice != null) offer('收购', tile.buyoutPrice);
    }
  } else if (tile.kind === 'market') {
    cash += income.落在集市;
    charges.push('集市+' + income.落在集市 + (player.marketBonus ? `（含本席券${player.marketBonus}）` : ''));
    offer('补骰', items[0].price);
    const barrier = desk.items?.find(item => item.id === 'barrier');
    if (barrier && cash >= barrier.price) {
      purchase += ` 或补路障${barrier.price}→余${cash - barrier.price}${spendWarning(cash,barrier.price)}`;
    }
  } else if (tile.kind === 'event') {
    charges.push(`抽牌前余${cash} 事件待揭`);
    const possibleLoss = eventDeck(tile.id, desk.players.length).reduce((loss, card) =>
      card.offer ? loss : Math.max(loss, -card.cash - (card.perShop ?? 0) * player.shopCount), 0);
    if (possibleLoss) {
      charges.push('可能支出' + Math.min(cash, possibleLoss) + (cash <= possibleLoss ? '并出局' : ''));
    }
  }
  if (tile.kind !== 'event') charges.push('落地余' + cash);
  if (purchase) charges.push(purchase);
  if (cash === 0) charges.push('出局');
  return { tileId:tile.id, text:[tile.id, ...charges].join(' '), pier:approachPier || crossedPier,
    paid, canOpen, event:tile.kind === 'event', cashChange:cash - player.cash, barrierHit };
}

function diceLandings(desk, player, route, income) {
  const size = desk.board.length;
  return Array.from({length:12}, (_, index) => {
    const walk = walkUntilChoice(player.position, index + 1, size, route, player.cash, income.经过码头, desk.barriers);
    if (!walk.remaining) return [landingPreview(desk, player, income, [], walk.path)];
    const {street, shortcut} = routePaths(route, walk.remaining, size, desk.barriers);
    return [landingPreview(desk, player, income, walk.path, street),
      landingPreview(desk, player, income, walk.path, shortcut, route.fare)];
  });
}

// Only calculate the seven local counterfactuals when a barrier can actually
// be played. The following seat's chance assumes the barrier is still there.
function barrierForecast(desk, player, route, income, actions) {
  const next = [...desk.players.slice(player.seat + 1), ...desk.players.slice(0, player.seat)]
    .find(other => !other.eliminated);
  const nextRound = desk.round + Number(next && next.seat < player.seat);
  const nextRoute = next && (desk.rounds == null || nextRound <= desk.rounds)
    ? desk.routes.find(option => option.parity === nextRound % 2) : null;
  const nextIncome = nextRoute && seatIncome(desk,next);
  function interception(boardView, seat, open, earnings, tileId) {
    const rows = diceLandings(boardView, seat, open, earnings);
    let certain = 0, possible = 0, low = Infinity, high = -Infinity, rent = 0;
    for (const [i,weight] of pairWays.entries()) {
      const stops = rows[i + 1];
      const hits = stops.filter(stop => stop.tileId === tileId && stop.barrierHit);
      if (hits.length === stops.length) certain += weight;
      if (hits.length) possible += weight;
      for (const hit of hits) {
        const cash = seat.cash + hit.cashChange;
        low = Math.min(low,cash);
        high = Math.max(high,cash);
        rent = Math.max(rent,hit.paid);
      }
    }
    return {odds:certain === possible ? certain : [certain,possible],cash:!possible ? null : low === high ? low : [low,high],rent};
  }
  const entries = actions.map(({tileId}) => {
    const blocked = {...desk, barriers:[...(desk.barriers ?? []), {tile:tileId,seat:player.seat}]};
    if (tileId === player.position) {
      return [tileId, '原地停留', landingPreview(blocked,player,income,[],[]).text];
    }
    const ownHit = interception(blocked,player,route,income,tileId);
    const nextHit = nextRoute && ownHit.odds !== 36 ? interception(blocked,next,nextRoute,nextIncome,tileId) : null;
    return [tileId,ownHit.odds,ownHit.cash,nextHit?.odds ?? 0,desk.board[tileId].owner === player.seat ? nextHit?.rent ?? 0 : 0];
  });
  return {手中:player.inventory.barrier,说明:`脚下立即停留并结算。其余放后掷普通骰，首位走到者停步结算并清障。按当前产权与余额：[格,自己踩中份数,踩中后现金(事件与交易前),若障未消失${nextRoute ? next.seat + '号' : '后手'}普通骰踩中份数,该席踩中最多实付给你的租]。满36份，岔路用[最少,最多]。可保留道具。`,
    选点:entries};
}

function dicePreview(rows) {
  // Routes are choices, not random branches. Bound each probability without
  // assuming the whale's future route preference.
  function range(predicate) {
    let certain = 0, possible = 0;
    pairWays.forEach((weight, i) => {
      const routes = rows[i + 1];
      if (routes.every(predicate)) certain += weight;
      if (routes.some(predicate)) possible += weight;
    });
    return [certain, possible];
  }
  let lowCash = 0, highCash = 0, highestRent = 0, forks = 0;
  for (const [i, weight] of pairWays.entries()) {
    const choices = rows[i + 1];
    const changes = choices.map(choice => choice.cashChange);
    lowCash += weight * Math.min(...changes);
    highCash += weight * Math.max(...changes);
    highestRent = Math.max(highestRent, ...choices.map(choice => choice.paid));
    if (choices.length > 1) forks += weight;
  }
  return {
    读法:'逐步落点按1至12步列格号与本席收支，遥控自选前6项。普通骰2至12步各占1/2/3/4/5/6/5/4/3/2/1份，共36份。并列为[沿街,付费捷径]。普通36给[每条路线都发生,至少一条发生]的份数。平均净现金是当步现金增减的上下界，未计随机事件和自选交易。',
    普通36:{
      付租:range(stop => stop.paid > 0), 可开店:range(stop => stop.canOpen), 领码头款:range(stop => stop.pier),
      事件:range(stop => stop.event), 遇岔:forks,
    },
    普通平均净现金:[Number((lowCash / 36).toFixed(2)), Number((highCash / 36).toFixed(2))],
    普通最高实付租:highestRent,
    逐步落点:rows.map(row => row.length === 1 ? row[0].text : row.map(stop => stop.text)),
  };
}

function spendWarning(cash, price) {
  return cash === price ? '（现金将归零并出局）' : '';
}

function eventOptions(state) {
  const card = news.find(item => item.id === state.eventId);
  const cash = state.players[state.current].cash;
  const canAccept = cash >= card.cost;
  const actions = [{ id: 'collect', label: `领取 ${card.payout} 贝币`, ...(!canAccept && {forced:true}) }];
  if (canAccept) {
    const benefit = card.bonus === 'race' ? `五成机会赢 ${card.amount} 贝币` : `${bonusNames[card.bonus]} ${card.amount}`;
    actions.push({ id: 'accept', label: `${card.offer} · 付 ${card.cost}，${benefit}${spendWarning(cash, card.cost)}` });
  }
  return actions;
}

function legalActions(state) {
  const actions = turnActions(state);
  const player = state.players[state.current];
  if (state.phase !== 'finished' && player.role === 'human' && !player.eliminated) {
    actions.push({id:'end-season', label:'提前结束本局'});
  }
  return actions;
}

function turnActions(state) {
  if (state.phase === 'finished') return [];
  const player = state.players[state.current];
  if (state.phase === 'roll') return rollActions(state);
  if (state.phase === 'route') {
    const { route, street, shortcut } = routeOptions(state);
    return [
      { id: 'street', label: `沿街步行 → ${board[street.at(-1)].name} · 免费` },
      { id: route.id, label: `${route.name} → ${board[shortcut.at(-1)].name} · ${route.fare} 贝币${spendWarning(player.cash, route.fare)}` },
    ];
  }
  if (state.phase === 'event') return eventOptions(state);
  if (state.phase === 'market') {
    const stock = items.filter(item => player.cash >= item.price).map(item => ({
      id:'stock-' + item.id, label:`买${item.id === 'barrier' ? '一个' : '一枚'}${item.name} · ${item.price} 贝币${spendWarning(player.cash, item.price)}`
    }));
    return [...stock, {id:'pass', label:'离开集市', ...(!stock.length && {forced:true})}];
  }
  const tile = board[player.position];
  const owned = state.shops[tile.id];
  const actions = [];
  if (state.phase === 'buy' && !owned && tile.kind === 'shop' && player.cash >= tile.price) {
    actions.push({ id: 'buy', label: `开店 · ${tile.price} 贝币${spendWarning(player.cash, tile.price)}` });
  }
  if (state.phase === 'upgrade' && owned?.owner === state.current && owned.level <= tile.upgradeCosts.length) {
    const price = tile.upgradeCosts[owned.level - 1];
    if (player.cash >= price) actions.push({ id: 'upgrade', label: `升至 ${owned.level + 1} 级 · ${price} 贝币${spendWarning(player.cash, price)}` });
  }
  if (state.phase === 'buyout' && owned && owned.owner !== state.current) {
    const price = buyoutPrice(tile, owned.level);
    if (player.cash >= price) actions.push({id:'buyout', label:`收购${tile.name} · ${price} 贝币${spendWarning(player.cash, price)}`});
  }
  actions.push({ id: 'pass', label: '保留现金', ...(!actions.length && { forced: true }) });
  return actions;
}

export function view(state) {
  checkRules(state);
  const players = state.players.map((player, seat) => {
    const { shopCount, worth } = assets(state, seat);
    const {stockedRound, inventory, ...visible} = player;
    return { ...visible, seat, shopCount, netWorth: worth,
      inventory:{compass:inventory?.compass ?? 0, ...(inventory?.barrier > 0 && {barrier:inventory.barrier})},
      eliminated:player.eliminated === true };
  });
  const tiles = board.map(tile => {
    if (tile.kind !== 'shop') return { id: tile.id, kind: tile.kind, name: tile.name };
    return {
      name:tile.name, kind:tile.kind, group:tile.group, price:tile.price, ...shopSnapshot(state, tile),
    };
  });
  const trail = structuredClone(state.trail ?? []);
  const moved = trail.findLast(frame => frame.move);
  const featured = trail.findLast(frame => frame.event);
  const options = state.phase === 'route' ? routeOptions(state) : null;
  const mapId = state.mapId ?? 'harbor';
  const {name:mapName, routes} = levels[mapId];
  const desk = {
    mapId, mapName, board: tiles, items:items.map(item => ({...item})), players, rankings: rankPlayers(players), current: state.current, round: state.round,
    rules: `开局各有一枚遥控骰。每轮掷两颗骰子，或消耗一枚遥控骰自选走 1 至 6 格。实际落在集市可在领完收入后用 24 贝币买一枚遥控骰。${routes.map(r => (r.parity ? '奇数轮' : '偶数轮') + board[r.from].name + '开通' + r.name).join('，')}。经过岔口还有余步可付费抄近道。空铺可开店，自家店可扩至三级。落到对手地块时，与它沿街相邻且同属一人的店一次合收店租，当场转给业主，现金不足免收余款。沿街跨过事件、集市和码头也能连铺，遇到空铺或别人的店才断开。同街四家全属一人时，一级店的单店租金翻倍，再计入合计。付租后可按踩中这一家店开店及已付扩建总价的 2 倍收购，款归原主，等级保留。实际经过码头另领 ${basePierIncome} 贝币加每级店铺 ${pierIncomePerLevel} 贝币，到集市另领出摊收入。现金扣到零立即出局，名下全部店铺恢复为空地。多人仅剩一位即胜，单人出局即结束。${roundLimit(state) === null ? '不限轮数，最后留在场上的店主获胜。' : '第 ' + roundLimit(state) + ' 轮按现金加店铺原价与扩建投入结算。'}`
      + (players.length === 1 ? `单人目标是净资产达到 ${soloTarget} 贝币。` : roundLimit(state) === null ? '' : '多人按净资产排名，同额并列。'),
    rounds:roundLimit(state), phase: state.phase, finished: state.phase === 'finished', actions: legalActions(state),
    ...(state.endReason === 'restart' && {endReason:'restart'}),
    dice: [...state.dice], diceSeat: state.diceSeat, lastLanding: state.lastLanding, message: state.message,
    routes: routes.map(route => ({ ...route, open: state.round % 2 === route.parity })),
    routeChoice: options ? { routeId: options.route.id, remaining: state.remaining,
      streetTo: options.street.at(-1), shortcutTo: options.shortcut.at(-1) } : null,
    barriers:(state.barriers ?? []).map(block => ({...block})), seq: state.seq ?? 0, trail,
    lastMove: moved ? { seq: moved.seq, seat: moved.seat, ...moved.move } : null,
    lastEvent: featured ? { seq: featured.seq, seat: featured.seat, ...featured.event } : null,
    soloTarget: players.length === 1 ? soloTarget : null,
  };
  desk.rules += `集市也可用 ${items[1].price} 贝币买一个路障。掷骰前可放在脚下或沿街前三格、后三格。脚下立即停留并结算；其他格放好后本回合掷普通骰。首位走到路障的店主（包括自己）在此结束本次移动并结算，路障随即消失。`;
  if (state.setupKey) desk.actions.push({id:'configure-' + state.setupKey, label:'确认开桌页所选地图与赛程'});
  if (players[state.current].role === 'whale' && desk.actions.length > 1 && state.rulesVersion === 2) {
    const actor = players[state.current];
    const rows = desk.phase === 'roll' ? diceLandings(desk, actor, desk.routes.find(route => route.open), seatIncome(desk, actor)) : null;
    if (rows) desk.骰面速查 = dicePreview(rows);
    desk.actions.push(...purchaseTargetActions(desk, rows));
  }
  return desk;
}

function seatIncome(desk, player) {
  const levels = desk.board.reduce((total, tile) => total + (tile.owner === player.seat ? tile.level : 0), 0);
  return {
    经过码头:basePierIncome + levels * pierIncomePerLevel + (player.pierBonus ?? 0),
    落在集市:baseMarketIncome + levels * marketIncomePerLevel + (player.marketBonus ?? 0),
  };
}

// The platform persists a single legal action ID. Attach a note to a move the
// whale is already making, so choosing a shop never takes an extra turn.
function purchaseTargetActions(desk, rows) {
  const player = desk.players[desk.current];
  const shops = desk.board.filter(tile => tile.kind === 'shop' && tile.owner !== player.seat &&
    tile.id !== player.purchaseTarget);
  const options = [];
  function addNotes(action) {
    for (const tile of shops) {
      options.push({id:action.id + '@' + tile.id, label:action.label + '，想买' + tile.name});
    }
    if (player.purchaseTarget != null) options.push({id:action.id + '@clear',label:action.label + '，放下心愿'});
  }
  if (desk.phase === 'roll') {
    addNotes(desk.actions[0]);
    for (const [index, choices] of (player.inventory.compass ? rows.slice(0,6) : []).entries()) {
      for (const [branch,landing] of choices.entries()) {
        const tile = desk.board[landing.tileId];
        if (!shops.includes(tile)) continue;
        const price = tile.owner == null ? tile.price : tile.buyoutPrice;
        const balance = player.cash + landing.cashChange - price;
        if (balance < 0) continue;
        const via = choices.length === 1 ? '' : branch === 0 ? '沿街' : desk.routes.find(route => route.open).name;
        options.push({id:`use-compass-${index + 1}@${tile.id}`,
          label:`${index + 1}格${via}可到${tile.name}，买后余${balance}${balance === 0 ? '（出局）' : ''}`});
      }
    }
  } else if (!player.inventory.compass && desk.phase === 'market') {
    // Restocking gives the whale a choice of targets on its next roll.
    addNotes(desk.actions.find(action => action.id === 'pass'));
  } else if (['buy','buyout'].includes(desk.phase) && !player.inventory.compass) {
    const tile = desk.board[player.position];
    if (tile.id !== player.purchaseTarget) options.push({id:'pass@' + tile.id,label:'以后想买' + tile.name + '，这次留钱'});
    else options.push({id:'pass@clear',label:'放下这个心愿，保留现金'});
  }
  return options;
}

// Only quote the card already revealed to the player. Older archives without a
// matching public card use the usual compatibility view.
function eventChoiceView(desk, player, target, recentActionTexts) {
  const revealed = desk.lastEvent;
  if (revealed?.kind !== 'choice' || revealed.tile !== player.position) return null;
  const card = news.find(item => item.tile === revealed.tile && item.title === revealed.title && item.offer);
  if (!card) return null;
  const summary = {
    rules: desk.rounds === null
      ? '无限生存，现金归零即出局，最后一人获胜。'
      : '现金归零即出局。打烊按现金加店产结算，未兑券不计入。',
    phase:desk.phase, 事件:card.title, 地点:desk.board[player.position].name,
    本席现金:player.cash, 领取后现金:player.cash + card.payout,
  };
  if (revealed.body && !recentActionTexts?.some(text => text.includes(revealed.body))) summary.缘由 = revealed.body;
  if (desk.rounds != null) summary.本席后续最多行动轮数 = desk.rounds - desk.round;
  if (target) summary.购地心愿 = {店:target.name, ...(target.owner == null
    ? {开店价:target.price} : {收购价:target.buyoutPrice})};
  if (!desk.actions.some(action => action.id === 'accept')) return summary;
  const balance = player.cash - card.cost;
  const accept = {付款后现金:balance};
  summary.接受 = accept;
  if (balance === 0) {
    accept.结果 = '当场出局，名下地产清空。';
  } else if (card.bonus === 'race') {
    accept.赛后现金 = {五成获胜:balance + card.amount, 五成落败:balance, 平均:balance + card.amount / 2};
  } else {
    const previous = player[card.bonus] ?? 0;
    accept.本席券 = {用途:bonusNames[card.bonus],已有:previous,接受后:previous + card.amount};
    if (card.bonus === 'rentCredit') {
      accept.本席券.兑现 = '本席踩到其他业主地产时抵租，剩余额度可留到下次。';
      accept.对手名下店数 = desk.board.filter(tile => tile.owner != null && tile.owner !== player.seat).length;
    }
  }
  if (card.bonus === 'race' || desk.round === desk.rounds) {
    summary.各席当前净资产 = desk.players.map(p => p.eliminated ? '已出局' : p.netWorth);
  }
  return summary;
}

// This is a quote for the one offer in front of the whale. Cash is the
// already-settled public balance. The platform separately supplies actions,
// table chat and recent receipts, and can serve the complete board on demand.
function transactionView(desk, player, target, recentActionTexts) {
  const {phase} = desk;
  const plot = desk.board[player.position];
  const summary = {
    rules:'可保留现金。现金归零立即出局，店铺清空。' +
      (desk.rounds === null ? '不限轮，最后留在场上的店主获胜。' : '打烊按现金加店铺投入结算。') + '可查完整棋盘。',
    phase, 本席现金:player.cash,
  };
  if (target) {
    summary.购地心愿 = {格:target.id,店:target.name};
    if (target.id !== plot.id) {
      if (target.owner == null) summary.购地心愿.开店价 = target.price;
      else summary.购地心愿.收购价 = target.buyoutPrice;
    }
  }
  if (!Array.isArray(recentActionTexts) || !recentActionTexts.includes(desk.message)) summary.最近动态 = desk.message;
  if (phase === 'market') {
    const item = desk.items.find(item => item.id === 'compass');
    summary.所在集市 = plot.name;
    summary.现有遥控骰 = player.inventory?.compass ?? 0;
    if (desk.actions.some(action => action.id === 'stock-compass')) {
      summary.集市补货 = {买后现金:player.cash - item.price, 买后遥控骰:summary.现有遥控骰 + 1,
        后续最多掷骰回合:desk.rounds === null ? '不限轮' : desk.rounds - desk.round};
      if (player.cash === item.price) summary.付清将出局 = true;
    } else if (player.cash < item.price) {
      summary.补货还差 = item.price - player.cash;
    }
    const barrier = desk.items.find(item => item.id === 'barrier');
    if (barrier && desk.actions.some(action => action.id === 'stock-barrier')) {
      summary.路障补货 = {支付:barrier.price,买后现金:player.cash - barrier.price,买后路障:(player.inventory?.barrier ?? 0) + 1,
        用途:'掷骰前放在脚下或前后三格。首位经过者就地停步结算，放脚下让自己原地结算。'};
      if (player.cash === barrier.price) summary.路障补货.付清将出局 = true;
    }
    return summary;
  }

  const price = phase === 'buy' ? plot.price : phase === 'buyout' ? plot.buyoutPrice : plot.upgradeCost;
  // Older snapshots can lack a quote. Use their normal compatibility view.
  if (!Number.isSafeInteger(price) || price < 0) return null;
  const offer = {店:plot.name,现价:price};
  summary.当前交易 = offer;
  if (phase === 'buyout') {
    const seller = desk.players[plot.owner];
    offer.业主 = plot.owner + '号' + (seller.role === 'human' && seller.name === '你' ? '玩家' : seller.name);
    offer.租金已结清 = true;
    summary.rules += '收购款付给原主，保留店铺等级。';
  } else if (phase === 'upgrade') {
    offer.当前整段租金 = plot.chainRent ?? plot.rent;
  }
  if (!desk.actions.some(action => action.id === phase)) {
    if (player.cash < price) offer.还差 = price - player.cash;
    return summary;
  }
  const remaining = player.cash - price;
  offer.交易后余额 = remaining;
  if (target?.id === plot.id) Object.assign(summary.购地心愿, {已到店:true,现价:price,买后余:remaining},
    remaining === 0 && {付清将出局:true});
  if (phase === 'upgrade') {
    const tile = board[plot.id];
    const propertyChange = remaining === 0
      ? player.cash - assets({shops:desk.board,players:desk.players},player.seat).worth
      : shopWorth(tile,plot.level + 1) - shopWorth(tile,plot.level);
    offer.本次扩建 = {现金变化:-price,店产变化:propertyChange,净资产变化:propertyChange - price};
  }
  if (remaining === 0) {
    offer.付清将出局 = true;
    return summary;
  }
  if (phase === 'buyout') offer.入账资产 = shopWorth(board[plot.id],plot.level);
  const {chain,chainRent,level,completedDistrict} = frontageAfterDeal(desk, player, plot, phase);
  offer.成交后 = {等级:level,连铺数:chain.length,整段租金:chainRent};
  offer.成交后收租范围 = chain.length === 1 ? '仅本店，单独收租' : chain.map(id => board[id].name).join('、');
  if (completedDistrict) offer.成交后.集齐街区 = plot.group;
  return summary;
}

function frontageAfterDeal(desk, player, plot, phase) {
  const shops = desk.board.map(tile => tile.owner == null ? null : {owner:tile.owner, level:tile.level});
  const level = phase === 'upgrade' ? plot.level + 1 : phase === 'buyout' ? plot.level : 1;
  shops[plot.id] = {owner:player.seat, level};
  const completedDistrict = phase !== 'upgrade' && districts.get(board[plot.id].group).every(tile => shops[tile.id]?.owner === player.seat);
  return {...frontage({shops}, board[plot.id]), level, completedDistrict};
}

function seasonGoal(desk) {
  return desk.rounds === null ? '最后在场的店主获胜。' : '限轮按现金加店铺投入排名，最后一位在场店主可提前获胜。';
}

// Both branches use the movement rules, including a barrier or a fare that
// eliminates the traveller at the junction. Keep the actual destination in the quote.
function forkView(desk, player, route, target, recentActionTexts) {
  const remaining = desk.routeChoice.remaining;
  const {street, shortcut} = routePaths(route, remaining, desk.board.length, desk.barriers);
  const income = seatIncome(desk, player);
  const landings = [landingPreview(desk, player, income, [], street), landingPreview(desk, player, income, [], shortcut, route.fare)];
  const [walk, ride] = landings;
  const summary = {
    rules:'先选路线，再结算脚下地点。现金归零立即出局。' + seasonGoal(desk),
    phase:'route', 本席现金:player.cash,
    岔路落点:{余步:remaining, 沿街:walk.tileId, 捷径:ride.tileId, 沿街经过码头:walk.pier, 捷径经过码头:ride.pier},
    路线收支:landings.map(stop => stop.text),
  };
  const sites = [];
  for (const id of new Set(landings.map(stop => stop.tileId))) {
    const tile = desk.board[id];
    const site = {格:id, 地点:tile.name};
    if (tile.kind === 'shop') {
      site.归属 = tile.owner == null ? '空铺' : tile.owner === player.seat ? '本席' : tile.owner + '号';
      const phase = tile.owner == null ? 'buy' : tile.owner === player.seat ? 'upgrade' : 'buyout';
      const price = phase === 'buy' ? tile.price : phase === 'upgrade' ? tile.upgradeCost : tile.buyoutPrice;
      for (const [branch, stop] of landings.entries()) {
        if (stop.tileId !== id || !Number.isSafeInteger(price)) continue;
        const shortfall = price - (player.cash + stop.cashChange);
        if (shortfall > 0) {
          site.报价 = price;
          site[branch === 0 ? '沿街到店还差' : '捷径到店还差'] = shortfall;
        }
      }
      if (Number.isSafeInteger(price) && landings.some(stop => stop.tileId === id && player.cash + stop.cashChange > price)) {
        const {chain, chainRent, completedDistrict} = frontageAfterDeal(desk,player,tile,phase);
        site.成交后整段租金 = chainRent;
        if (chain.length > 1) site.连铺 = chain.map(i => desk.board[i].name);
        if (completedDistrict) site.集齐街区 = tile.group;
      }
    }
    sites.push(site);
  }
  summary.目的地 = sites;
  if (target) summary.购地心愿 = purchaseTargetAtFork(desk,player,target.id,landings);
  if (!recentActionTexts?.includes(desk.message)) summary.最近动态 = desk.message;
  return summary;
}

// Tables supplies actor, round, legal actions, rankings, seat names and recent
// public messages separately. Never pass the replay or any engine state here.
export function modelView(publicView, { seat = publicView.current, mode = 'turn', recentActionTexts } = {}) {
  const { board: tiles, players, phase, routeChoice } = publicView;
  const settled = publicView.finished || mode === 'postgame' || mode === 'reflection';
  const legacyTurn = mode === 'turn' && !settled && publicView.items?.some(item => item.id === 'wind');
  const player = players[seat];
  const whaleTurn = mode === 'turn' && !settled && player?.role === 'whale' && seat === publicView.current && !legacyTurn;
  const target = player?.role === 'whale' ? tiles[player.purchaseTarget] : undefined;
  if (whaleTurn && phase === 'event') {
    const event = eventChoiceView(publicView, player, target, recentActionTexts);
    if (event) return event;
  }
  if (whaleTurn && publicView.items?.some(item => item.id === 'compass') && ['buy','buyout','upgrade','market'].includes(phase)) {
    const transaction = transactionView(publicView, player, target, recentActionTexts);
    if (transaction) return transaction;
  }
  const followingTarget = whaleTurn && target && ['roll','route'].includes(phase);
  const open = publicView.routes?.find(route => route.open);
  if (whaleTurn && phase === 'route' && routeChoice && open && publicView.items?.some(item => item.id === 'compass')) {
    return forkView(publicView, player, open, target, recentActionTexts);
  }
  const whaleChoice = mode === 'turn' && !settled && seat === publicView.current && player?.role === 'whale' &&
    !legacyTurn && publicView.items?.some(item => item.id === 'compass') && publicView.actions?.length > 1;
  const showWallets = whaleChoice && ['roll', 'route', 'market'].includes(phase);
  const rollSummary = whaleTurn && phase === 'roll' && publicView.items?.some(item => item.id === 'compass');
  const summary = {
    ...(rollSummary && {rules:'普通骰两颗，遥控骰选1至6格。过码头领款，落集市可买' + publicView.items.map(item => item.name + item.price).join('、') +
      '。空店可开，自店可扩至三级。先付同主连铺合租，收购脚下一店另付其总投入两倍给原主。现金归零即出局清铺。' + seasonGoal(publicView)}),
    席况字段:'每席依次列出所在格、现金、净资产、遥控骰数，末项如有为该席未兑券。本席收入已含本席加收券。现金归零出局，店铺清空。',
  };
  if (publicView.rounds === null) summary.胜负 = '不限轮，现金归零出局，最后留在场上的店主获胜。';
  if (publicView.soloTarget) summary.单人净资产目标 = publicView.soloTarget;
  // Put the relatively stable board before positions, balances and the new turn.
  if (!settled && !followingTarget) {
    summary.地图字段 = '下标为格号，沿街递增，末格接0。' + (rollSummary ? '' : '普通掷两颗六面骰，遥控骰自选1至6格，落集市可花24买一枚。') +
      '空店[名,开价,租]，有主店[名,业主席号,等级,单店租,收购价]。每6格为一街区，集齐该区4店时一级店租翻倍。' +
      (rollSummary || publicView.rounds === null ? '' : '打烊比净资产，按开店和扩建原价计入。');
    summary.地图 = tiles.map(tile => {
      if (tile.kind !== 'shop') return tile.name + ({pier:'（码头）',market:'（集市）',event:'（事件）'}[tile.kind] ?? '');
      if (tile.owner == null) return [tile.name, tile.price, tile.rent];
      const quote = legacyTurn ? buyoutPrice(board[tile.id], tile.level) : tile.buyoutPrice;
      return [tile.name, tile.owner, tile.level, tile.rent, quote ?? null];
    });
  }
  summary.phase = phase;
  if (legacyTurn) summary.旧桌续玩 = '行动栏仍为上次保存的快照。顺风骰和掷骰前补货已退役。点旧收购要约只更新报价，按新价确认才付款。';
  summary.席况 = players.map((player, index) => {
    const row = [player.position, player.cash, player.netWorth, player.inventory?.compass ?? 0];
    const credits = Object.entries(bonusNames).filter(([key]) => player[key] > 0)
      .map(([key, name]) => [name, player[key]]);
    if (showWallets) {
      const name = player.role === 'human' && player.name === '你' ? '玩家' : player.name;
      const holder = `${index}号${name}${index === seat ? '（本席）' : ''}`;
      row.push({[holder]:credits.length ? Object.fromEntries(credits) : '无券'});
    } else if (credits.length) row.push(Object.fromEntries(credits));
    return row;
  });
  const eliminated = players.filter(player => player.eliminated).map(player => player.seat);
  if (eliminated.length) summary.出局席 = eliminated;
  if (!Array.isArray(recentActionTexts) || !recentActionTexts.includes(publicView.message)) {
    summary.最近动态 = publicView.message;
  }
  const chains = tiles.filter(tile => tile.chain?.length > 1 && tile.id === tile.chain[0])
    .map(tile => [tile.chain, tile.chainRent]);
  if (chains.length) summary.连铺 = { 字段:'[沿街同主店格号,踩任一店应付合计]，公共格不收租也不断开连铺', 街段:chains };

  if (settled) {
    if (publicView.endReason === 'restart') summary.结束原因 = '玩家提前结束了本局，未判定胜负。';
    summary.最终持铺 = tiles.filter(tile => tile.owner != null)
      .map(tile => ({ 格:tile.id, 店:tile.name, 席:tile.owner, 级:tile.level }));
    return summary;
  }

  if (player) summary.本席收入 = seatIncome(publicView, player);
  if (whaleTurn && publicView.actions.some(action => action.id.includes('@'))) {
    if (phase !== 'roll') summary.记心愿 = '可随行动记下想买的店，也可以放下心愿。';
    else if (target) summary.记心愿 = '普通骰或遥控骰都保留原心愿，想换店时可以随行动改记。能到目标也可以留骰、在岔口改道或到店不买。';
    else summary.记心愿 = '你想开哪家店？可以随这次掷骰记下来。暂时没看中可以普通掷骰，特别想去且买得起才值得用遥控骰。';
  }
  if (target) summary.购地心愿 = {格:target.id,店:target.name};
  if (publicView.barriers?.length) {
    summary.已设路障 = {说明:'[格号,设置者席号]，首位走到者就地停步结算，路障消失',点位:publicView.barriers.map(block => [block.tile,block.seat])};
  }
  if (open) {
    summary.捷径 = { 名:open.name, 从:open.from, 到:open.to, 费:open.fare };
    if (whaleChoice && phase === 'roll' && player.inventory?.barrier) {
      const choices = publicView.actions.filter(action => action.id.startsWith('place-barrier-'));
      if (choices.length) {
        summary.路障选点 = barrierForecast(publicView,player,open,summary.本席收入,choices);
        if (!target && !player.inventory?.compass && publicView.骰面速查) {
          summary.普通骰 = {最高实付租:publicView.骰面速查.普通最高实付租,平均净现金:publicView.骰面速查.普通平均净现金};
        }
      }
    }
    if (whaleTurn && phase === 'roll' && (target || whaleChoice && publicView.actions.some(action => action.id === 'use-compass-1'))) {
      if (target) {
        const rows = diceLandings(publicView, player, open, summary.本席收入);
        summary.购地心愿 = purchaseTargetForecast(publicView, player, target.id, rows);
        summary.普通最高实付租 = publicView.骰面速查?.普通最高实付租 ?? dicePreview(rows).普通最高实付租;
        if (player.inventory?.compass) {
          summary.遥控去向 = rows.slice(0,6).map(choices => choices.map(stop => tiles[stop.tileId].name).join('/'));
        }
        summary.查图 = '可读完整盘面查看其他店的产权和报价。';
      } else if (publicView.骰面速查) {
        const preview = publicView.骰面速查;
        summary.骰面速查 = {遥控落点:preview.逐步落点.slice(0,6), 普通最高实付租:preview.普通最高实付租,
          普通平均净现金:preview.普通平均净现金, 读法:'1至6步依次排列，双落点为沿街、捷径。完整盘面有普通骰各点数与风险。'};
      } else {
        summary.骰面速查 = dicePreview(diceLandings(publicView, player, open, summary.本席收入));
      }
    }
    if (routeChoice) {
      const {street, shortcut} = routePaths(open, routeChoice.remaining, tiles.length, publicView.barriers);
      const survivesFare = players[publicView.current].cash > open.fare;
      summary.岔路落点 = { 余步:routeChoice.remaining, 沿街:street.at(-1), 捷径:survivesFare ? shortcut.at(-1) : open.from,
        沿街经过码头:street.includes(0), 捷径经过码头:survivesFare && shortcut.includes(0) };
    }
  }
  const currentTile = tiles[players[publicView.current]?.position];
  if (currentTile?.kind === 'shop' && ['buy', 'buyout', 'upgrade'].includes(phase)) {
    const tile = board[currentTile.id];
    if (whaleTurn && target === currentTile && ['buy','buyout'].includes(phase)) {
      const price = phase === 'buy' ? target.price : target.buyoutPrice;
      summary.购地心愿 = {格:target.id,店:target.name,已到店:true,现价:price,买后余:player.cash - price,
        ...(player.cash === price && {付清将出局:true})};
    }
    if (phase === 'buyout') {
      summary.当前交易 = { 店:tile.name, 入账资产:shopWorth(tile, currentTile.level), 说明:'本次租金已结清，收购款全归原主，保留原等级。' };
    } else if (phase === 'upgrade' && currentTile.level < tile.rents.length) {
      summary.当前交易 = { 店:tile.name, 扩建后单店租:tile.rents[currentTile.level] };
    }
  }
  return summary;
}

// Offer a route only for the fixed steps that reach a paid junction with steps
// left. An intermediate pier payment always gets a fresh decision at the fork.
function compassJunction(desk, player) {
  const route = desk.routes?.find(option => option.open);
  if (!route || !player.inventory?.compass || player.cash < route.fare ||
      !desk.items?.some(item => item.id === 'compass') || desk.items.some(item => item.id === 'wind')) return null;
  const size = desk.board.length;
  const distance = (route.from - player.position + size) % size;
  const steps = desk.actions.filter(option => /^use-compass-[1-6]$/.test(option.id))
    .map(option => Number(option.id.at(-1))).filter(step => step > distance);
  if (!steps.length) return null;
  const approach = walkBoard(player.position, distance, size).path;
  return approach.includes(0) || desk.barriers?.some(block => approach.includes(block.tile)) ? null : {route, steps, approach};
}

// Give the platform the meaning of the notes already offered on this table.
// The published actions remain authoritative for the move and its quoted price.
export function modelActions(publicView, {seat} = {}) {
  if (publicView.finished || publicView.current !== seat || publicView.players[seat]?.role !== 'whale') return null;
  const variants = [];
  for (const {id} of publicView.actions) {
    const match = /^(roll|pass|use-compass-[1-6])@(clear|[1-9]\d*)$/.exec(id);
    if (!match) continue;
    const [,base,value] = match;
    const tile = publicView.board[Number(value)];
    if (value !== 'clear' && tile?.kind !== 'shop') continue;
    const label = value === 'clear' ? '放下心愿' : '想买' + tile.name;
    variants.push({id, base, value, label});
  }
  return variants.length ? {parameter:'购地心愿', variants} : null;
}

// Use only open information when offering the optional next action.
export function turnPlanSpec(publicView, { seat } = {}) {
  const player = publicView?.players?.[seat];
  if (publicView?.phase !== 'roll' || publicView.current !== seat || player?.role !== 'whale') return null;
  const actions = publicView.actions;
  const min = actions.some(action => action.id === 'use-compass-1') ? 1 : 2;
  const openRoute = publicView.routes?.find(route => route.open);
  if (!openRoute) return null;
  const eligible = new Set();
  function includeEmpty(id) {
    const tile = publicView.board[id];
    if (tile.kind === 'shop' && tile.owner === null && tile.price < player.cash) eligible.add(tile.id);
  }
  for (let step = min; step <= 12; step++) {
    const walk = walkUntilChoice(player.position, step, publicView.board.length, openRoute, player.cash, 0, publicView.barriers);
    if (!walk.remaining && !walk.path.includes(0)) includeEmpty(walk.to);
  }
  const placements = actions.filter(option => option.id.startsWith('place-barrier-'));
  for (const {tileId} of placements) {
    if (tileId === player.position) includeEmpty(tileId);
    else {
      const barriers = [...(publicView.barriers ?? []), {tile:tileId,seat}];
      const walk = walkUntilChoice(player.position,12,publicView.board.length,openRoute,player.cash,0,barriers);
      if (!walk.remaining && !walk.path.includes(0) && walk.to === tileId) includeEmpty(tileId);
    }
  }
  const eligibleTiles = [...eligible].sort((a,b) => a-b);
  const buy = eligibleTiles.length ? {
    eligibleTiles,
    format:'可选 plan 为 {kind:"buy-empty",tiles:[格号] 或 "any",maxPrice:最高开价,keepCash:买后最低现金}。两个金额自己决定，均为非负整数。仅在本次普通骰或遥控骰直接落到约定空店并满足全部条件时开店。可省略计划，未匹配时会再问你。',
  } : null;
  if (buy && placements.length) buy.format += '放路障后直接停在约定空店也可沿用同一授权。';
  const forkPlan = compassJunction(publicView, player);
  if (!forkPlan) return buy;
  const {steps, route} = forkPlan;
  return {...buy, compassRoute:{steps,
    format:`若遥控走其中一个步数且已选好路线，可附 plan:{kind:"compass-route",route:"street"} 沿街，或将 route 填 "${route.id}" 走${route.name}。省略 plan 即到岔口再决定。`,
  }};
}

function resolveCompassRoute(before, after, {seat, action, plan, targetNote}) {
  if (Object.keys(plan).length !== 2 || !/^use-compass-[1-6]$/.test(action) ||
      before?.phase !== 'roll' || after?.phase !== 'route' || before.current !== seat || after.current !== seat ||
      before.finished || after.finished || before.round !== after.round || after.seq !== before.seq + 1) return null;
  const player = before.players[seat], step = Number(action.at(-1));
  if (player?.role !== 'whale') return null;
  const fork = compassJunction(before, player);
  if (!fork || !fork.steps.includes(step) || !['street',fork.route.id].includes(plan.route)) return null;
  const {route, approach} = fork;
  const remaining = step - approach.length;
  const {street, shortcut} = routePaths(route, remaining, before.board.length, before.barriers);
  const choice = {routeId:route.id, remaining, streetTo:street.at(-1), shortcutTo:shortcut.at(-1)};
  const frame = after.trail?.at(-1);
  if (frame?.seq !== after.seq || frame.seat !== seat || frame.round !== before.round || frame.event ||
      frame.cashSteps?.length || frame.cashChanges?.length || frame.move?.kind !== 'roll' ||
      frame.move.from !== player.position || !isDeepStrictEqual(frame.move.path,approach) ||
      !isDeepStrictEqual(frame.move.dice,[step]) || !isDeepStrictEqual(after.dice,[step]) ||
      after.diceSeat !== seat || after.lastLanding !== route.from || !isDeepStrictEqual(after.routeChoice,choice) ||
      !isDeepStrictEqual(before.routes,after.routes) || !isDeepStrictEqual(before.board,after.board) ||
      !isDeepStrictEqual(before.barriers ?? [],after.barriers ?? []) ||
      !isDeepStrictEqual(after.actions.map(option => option.id),['street',route.id])) return null;
  const atFork = {...player, position:route.from, inventory:{...player.inventory,compass:player.inventory.compass - 1}};
  if (targetNote !== undefined) updatePurchaseTarget(atFork, targetNote);
  const expectedPlayers = before.players.map((p,index) => index === seat ? atFork : p);
  return isDeepStrictEqual(after.players,expectedPlayers) ? plan.route : null;
}

export function resolveTurnPlan(before, after, { seat, action, plan } = {}) {
  if (typeof action !== 'string' || !before?.actions?.some(option => option.id === action)) return null;
  const [baseAction, targetNote] = action.split('@');
  if (plan?.kind === 'compass-route') return resolveCompassRoute(before,after,{seat,action:baseAction,plan,targetNote});
  if (!plan || plan.kind !== 'buy-empty' || Object.keys(plan).length !== 4 ||
      !Number.isSafeInteger(plan.maxPrice) || plan.maxPrice < 0 ||
      !Number.isSafeInteger(plan.keepCash) || plan.keepCash < 0) return null;
  if (before?.phase !== 'roll' || after?.phase !== 'buy' || before.current !== seat || after.current !== seat ||
      before.players[seat]?.role !== 'whale' || after.players[seat]?.role !== 'whale' || before.round !== after.round ||
      after.seq !== before.seq + 1 || !/^(?:roll|use-compass-[1-6]|place-barrier-\d+)$/.test(baseAction)) return null;

  // The plan covers one ordinary landing. Unexpected offers, income on the
  // way, or a change in the quoted terms always need a fresh decision.
  const player = after.players[seat];
  const from = before.players[seat];
  const landing = after.trail?.at(-1);
  const move = landing?.move;
  const placed = baseAction.startsWith('place-barrier-') ? {tile:Number(baseAction.slice('place-barrier-'.length)),seat} : undefined;
  const stoppedAtOrigin = placed?.tile === from.position;
  if (landing?.seq !== after.seq || landing.seat !== seat || landing.round !== before.round ||
      move?.kind !== (stoppedAtOrigin ? 'barrier' : 'roll') || move.from !== from.position ||
      (stoppedAtOrigin ? move.path.length !== 0 || player.position !== from.position : move.path.at(-1) !== player.position) ||
      landing.event || landing.cashSteps?.length || landing.cashChanges?.length || player.cash !== from.cash) return null;
  const diceCount = move.dice?.length;
  if ((baseAction === 'roll' || placed && !stoppedAtOrigin) && diceCount !== 2 ||
      baseAction.startsWith('use-compass-') && (diceCount !== 1 || baseAction !== 'use-compass-' + move.dice[0])) return null;
  if (!isDeepStrictEqual(placed,landing.barrierPlaced)) return null;
  const blocks = placed ? [...(before.barriers ?? []),placed] : before.barriers ?? [];
  const expectedBlock = blocks.find(block => block.tile === player.position);
  if (!isDeepStrictEqual(expectedBlock,landing.barrierHit) ||
      !isDeepStrictEqual(blocks.filter(block => block !== expectedBlock),after.barriers ?? [])) return null;
  const annotatedPass = ['pass@' + player.position, 'pass@clear'];
  if (after.actions.filter(choice => !annotatedPass.includes(choice.id)).length !== 2 || !after.actions.some(choice => choice.id === 'buy') ||
      !after.actions.some(choice => choice.id === 'pass')) return null;

  const tile = after.board[player.position], quote = before.board[player.position];
  if (tile?.kind !== 'shop' || tile.owner !== null || quote?.kind !== 'shop' || quote.owner !== null ||
      !Number.isSafeInteger(tile.price) || tile.price !== quote.price || tile.price > plan.maxPrice ||
      player.cash <= tile.price || player.cash - tile.price < plan.keepCash) return null;
  const ids = plan.tiles;
  if (ids !== 'any' && (!Array.isArray(ids) || !ids.includes(tile.id) || ids.length > before.board.length ||
      !ids.every(id => Number.isInteger(id) && before.board[id]?.kind === 'shop' && before.board[id].owner === null))) return null;
  return 'buy';
}

function eliminateIfBroke(state, seat, events, frame) {
  const player = state.players[seat];
  if (player.eliminated || player.cash > 0) return;
  player.eliminated = true;
  let released = 0;
  for (const [id, shop] of state.shops.entries()) {
    if (shop?.owner !== seat) continue;
    state.shops[id] = null;
    released++;
  }
  (frame.eliminatedSeats ??= []).push(seat);
  events.push(`${seatLabel(state, seat)}现金归零，提前出局。${released ? released + ' 家店铺已恢复为空地。' : ''}`);
}

function finishIfLast(state, events) {
  const active = state.players.flatMap((player, seat) => player.eliminated ? [] : [seat]);
  if (active.length > 1 || (active.length === 1 && state.players.length === 1)) return false;
  delete state.routeId;
  delete state.remaining;
  delete state.eventId;
  state.phase = 'finished';
  if (active.length === 1) {
    state.current = active[0];
    events.push(`${seatLabel(state)}成为最后一位店主，提前获胜。`);
  } else {
    events.push(state.players.length === 1 ? '单人开店提前结束，未达成开店目标。' : '所有店主均已出局，本桌提前打烊。');
  }
  return true;
}

function finishTurn(state, events, frame) {
  eliminateIfBroke(state, state.current, events, frame);
  if (finishIfLast(state, events)) return;
  let next = (state.current + 1) % state.players.length;
  while (state.players[next].eliminated) next = (next + 1) % state.players.length;
  if (next <= state.current) {
    if (remainingRounds(state) === 0) {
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
  state.current = next;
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
    const {chain, chainRent:rent} = frontage(state, tile);
    const credit = Math.min(player.rentCredit ?? 0, rent);
    const settlement = payRent(player.cash, owner.cash, rent - credit);
    player.cash = settlement.payerCash;
    owner.cash = settlement.ownerCash + credit;
    const term = chain.length === 1 ? tile.name :
      chain.map(id => board[id].name).join('、') + `共 ${chain.length} 家连铺，合计`;
    const ownerName = seatLabel(state, owned.owner);
    const parts = [`${term}应收 ${rent} 贝币。向${ownerName}实付 ${settlement.paid} 贝币。`];
    if (credit) {
      player.rentCredit -= credit;
      parts.push(`互助会代付 ${credit} 贝币。`);
    }
    if (settlement.paid + credit < rent) parts.push('现金已付清，余款免收。');
    const receipt = parts.join('');
    events.push(receipt);
    feature(frame, tile, 'rent', chain.length > 1 ? `${chain.length} 家连铺收租` : '店租到账', receipt);
    const price = buyoutPrice(tile, owned.level);
    if (player.cash >= price) {
      state.phase = 'buyout';
      events.push(`可再付 ${price} 贝币向${ownerName}收购${tile.name}（${owned.level} 级）。`);
    }
  }
}

function pierIncome(state) {
  const player = state.players[state.current];
  return basePierIncome + assets(state, state.current).levels * pierIncomePerLevel + (player.pierBonus ?? 0);
}

function cashOnStep(frame, step, delta) {
  (frame.cashSteps ??= []).push({step, seat:frame.seat, delta});
}

function triggerBarrier(state, tileId, events, frame) {
  const index = state.barriers?.findIndex(block => block.tile === tileId) ?? -1;
  if (index < 0) return;
  [frame.barrierHit] = state.barriers.splice(index,1);
  events.push(`${seatLabel(state)}被路障截停在${board[tileId].name}，本次移动结束，路障移除。`);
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
    cashOnStep(frame, path.indexOf(0) + 1, income);
    delete player.pierBonus;
    events.push(`经过码头，领取 ${income} 贝币营业款。`);
    feature(frame, board[0], 'pier', '码头派息', `本次营业款到账 ${income} 贝币。`);
  }
  if (path.length) triggerBarrier(state, player.position, events, frame);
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
    if (player.cash >= items[0].price) {
      state.phase = 'market';
      const sale = items.filter(item => player.cash >= item.price).map(item => item.name + ' ' + item.price + ' 贝币');
      events.push('可任选一件补货：' + sale.join(' · ') + '。');
    }
  }
  if (tile.kind === 'event') {
    const cards = eventDeck(tile.id, state.players.length);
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
  if (state.phase === 'roll') finishTurn(state, events, frame);
}

function roll(state, events, frame, actionId) {
  const player = state.players[state.current];
  const fixed = actionId.startsWith('use-compass-');
  let prefix;
  if (fixed) {
    player.inventory.compass--;
    state.dice = [Number(actionId.slice('use-compass-'.length))];
    prefix = `${seatLabel(state)}用遥控骰走 ${state.dice[0]} 格`;
  } else {
    const pair = rollDice(state.seed);
    state.seed = pair.seed;
    state.dice = pair.dice;
    prefix = `${seatLabel(state)}掷出 ${state.dice.join(' + ')}`;
  }
  state.diceSeat = state.current;
  const total = state.dice.reduce((sum, value) => sum + value, 0);
  const route = levels[state.mapId ?? 'harbor'].routes.find(item => item.parity === state.round % 2);
  const walk = walkUntilChoice(player.position, total, board.length, route, player.cash, pierIncome(state), state.barriers);
  if (walk.remaining) {
    state.remaining = walk.remaining;
    state.routeId = route.id;
    state.phase = 'route';
    events.push(`${prefix}，在${board[route.from].name}遇到${route.name}。还剩 ${state.remaining} 步，可选择路线。`);
    moveAlong(state, walk.path, 'roll', events, frame);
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
  delete state.routeId;
  delete state.remaining;
  if (!walking) {
    player.cash -= route.fare;
    cashOnStep(frame, 0, -route.fare);
    if (player.cash === 0) {
      events.push(`${seatLabel(state)}支付${route.name}费用 ${route.fare} 贝币。`);
      finishTurn(state, events, frame);
      return;
    }
  }
  events.push(`${seatLabel(state)}${name}，抵达${board[path.at(-1)].name}。`);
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
    receipt = `${seatLabel(state)}领到 ${card.payout} 贝币。`;
  } else {
    player.cash -= card.cost;
    if (player.cash === 0) {
      kind = 'cost';
      receipt = `${seatLabel(state)}${card.offer}，支付 ${card.cost} 贝币后现金归零。`;
    } else if (card.bonus === 'race') {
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
      receipt = `${seatLabel(state)}${card.offer}，支付 ${card.cost} 贝币。${bonusNames[card.bonus]} ${card.amount} 贝币。`;
    }
  }
  events.push(card.title + '。' + receipt);
  feature(frame, board[card.tile], kind, card.title, receipt);
  delete state.eventId;
  finishTurn(state, events, frame);
}

// Older desks can still submit an action from the cached public view. Refresh
// a retired command or a changed purchase quote without charging or rolling.
function retiredRollAction(state, actionId) {
  return state.phase === 'roll' && ['use-wind','stock-compass','stock-wind'].includes(actionId);
}

function migrateDesk(state, actionId, events, frame) {
  if (state.rulesVersion === 2) return false;
  state.rulesVersion = 2;
  for (const [seat, player] of state.players.entries()) {
    player.inventory = {compass:player.inventory?.compass ?? 0};
    delete player.stockedRound;
    eliminateIfBroke(state, seat, events, frame);
  }
  if (frame.eliminatedSeats?.length) {
    if (!finishIfLast(state, events)) {
      if (state.players[state.current].eliminated) {
        delete state.eventId;
        delete state.remaining;
        delete state.routeId;
        finishTurn(state, events, frame);
      } else if (state.phase === 'buyout' && !state.shops[state.players[state.current].position]) {
        state.phase = 'buy';
      }
    }
    events.push('已按新规则更新出局席位与空地，请查看当前桌况。');
    return true;
  }
  if (retiredRollAction(state, actionId)) {
    events.push('道具已更新。可在集市购买遥控骰，请重新选择本回合行动。');
    return true;
  }
  if (state.phase === 'buyout' && actionId === 'buyout') {
    const tile = board[state.players[state.current].position];
    const price = buyoutPrice(tile, state.shops[tile.id].level);
    events.push(`收购规则已更新，${tile.name}现价 ${price} 贝币。请按新报价重新选择，本次未扣款。`);
    return true;
  }
  return false;
}

function takeAction(state, actionId, events, frame) {
  const player = state.players[state.current];
  const tile = board[player.position];
  if (state.phase === 'roll') {
    if (actionId.startsWith('place-barrier-')) {
      const target = Number(actionId.slice('place-barrier-'.length));
      player.inventory.barrier--;
      frame.barrierPlaced = {tile:target,seat:state.current};
      (state.barriers ??= []).push(frame.barrierPlaced);
      events.push(`${seatLabel(state)}在${board[target].name}放下路障。`);
      if (target === player.position) {
        state.dice = []; state.diceSeat = null;
        moveAlong(state, [], 'barrier', events, frame);
        triggerBarrier(state,target,events,frame);
        arrive(state, events, frame);
        return;
      }
    }
    roll(state, events, frame, actionId);
  } else if (state.phase === 'market') {
    if (actionId.startsWith('stock-')) {
      const item = items.find(item => actionId === 'stock-' + item.id);
      player.cash -= item.price;
      player.inventory ??= {};
      player.inventory[item.id] = (player.inventory[item.id] ?? 0) + 1;
      events.push(`${seatLabel(state)}在${tile.name}用 ${item.price} 贝币买了${item.id === 'barrier' ? '一个' : '一枚'}${item.name}。`);
      feature(frame, tile, 'supplies', item.name + '入包', events.at(-1));
    } else {
      events.push(`${seatLabel(state)}离开了${tile.name}。`);
    }
    finishTurn(state, events, frame);
  } else if (state.phase === 'route') {
    followRoute(state, actionId, events, frame);
  } else if (state.phase === 'event') {
    resolveEvent(state, actionId, events, frame);
  } else {
    if (actionId === 'buy') {
      player.cash = purchaseShop(player.cash, tile.price);
      state.shops[tile.id] = { owner: state.current, level: 1 };
      events.push(`${seatLabel(state)}花 ${tile.price} 贝币开了${tile.name}。`);
      feature(frame, tile, 'buy', tile.name + '开张', events.at(-1));
    } else if (actionId === 'upgrade') {
      const owned = state.shops[tile.id];
      const upgraded = upgradeShop(player.cash, owned.level - 1, tile.upgradeCosts);
      const price = player.cash - upgraded.cash;
      player.cash = upgraded.cash;
      owned.level = upgraded.level + 1;
      events.push(`${seatLabel(state)}花 ${price} 贝币，把${tile.name}升到 ${owned.level} 级。`);
      feature(frame, tile, 'upgrade', tile.name + '扩建', events.at(-1));
    } else if (actionId === 'buyout') {
      const owned = state.shops[tile.id];
      const seller = state.players[owned.owner];
      const sellerName = seatLabel(state, owned.owner);
      const price = buyoutPrice(tile, owned.level);
      player.cash -= price;
      seller.cash += price;
      owned.owner = state.current;
      events.push(`${seatLabel(state)}支付 ${price} 贝币给${sellerName}，收购了 ${owned.level} 级的${tile.name}。`);
      feature(frame, tile, 'buyout', tile.name + '易主', events.at(-1));
    } else {
      events.push(`${seatLabel(state)}保留了现金。`);
    }
    finishTurn(state, events, frame);
  }
}

export function applySeason(previous, {mapId, roundLimit:limit}) {
  const solo = previous.players.length === 1;
  if (!previous.setupKey || previous.seq !== 0 || previous.phase !== 'roll' || previous.current !== 0) throw Error('本桌已经开始营业。');
  validateSeason(mapId, limit, solo);
  const state = {...previous, mapId, roundLimit:limit, seq:1, trail:[{seq:1, seat:0, round:1}], message:openingMessage(mapId, limit, solo)};
  delete state.setupKey;
  return {state, events:[state.message]};
}

export function act(previous, actionId) {
  checkRules(previous);
  const legacyAction = previous.rulesVersion !== 2 && (retiredRollAction(previous, actionId) ||
    (previous.phase === 'buyout' && actionId === 'buyout'));
  const noted = typeof actionId === 'string' && actionId.includes('@');
  const options = noted ? view(previous).actions : legalActions(previous);
  if (!legacyAction && !options.some(action => action.id === actionId)) {
    throw Error('这一步当前不可用，请查看棋盘上的合法行动。');
  }
  const state = structuredClone(previous);
  delete state.setupKey;
  const tile = board[state.players[state.current].position];
  const events = [];
  const frame = { seq: (state.seq ?? 0) + 1, seat: state.current, round: state.round };
  if (actionId === 'end-season') {
    state.phase = 'finished';
    state.endReason = 'restart';
    return recordAction(state, frame, ['玩家提前结束了本局，未判定胜负。']);
  }
  const actor = state.players[state.current];
  if (noted) {
    const [baseAction, note] = actionId.split('@');
    updatePurchaseTarget(actor, note);
    const name = seatLabel(state);
    events.push(note === 'clear' ? `${name}放下了之前的购地心愿。` : `${name}想买${board[actor.purchaseTarget].name}。`);
    actionId = baseAction;
  }
  const refreshed = migrateDesk(state, actionId, events, frame);
  if (!refreshed) takeAction(state, actionId, events, frame);
  if (actor.purchaseTarget != null && (actor.eliminated || state.shops[actor.purchaseTarget]?.owner === frame.seat)) {
    delete actor.purchaseTarget;
  }
  const traded = !refreshed && ['buy','upgrade','buyout'].includes(actionId);
  if (traded) {
    const shop = state.shops[tile.id];
    frame.shop = {id:tile.id, owner:shop?.owner ?? null, level:shop?.level ?? 0};
  }
  if (traded || frame.eliminatedSeats?.length) {
    frame.shopUpdates = [];
    for (const plot of board.filter(plot => plot.kind === 'shop')) {
      const now = shopSnapshot(state, plot, true);
      const before = shopSnapshot(previous, plot, true);
      if (JSON.stringify(now) !== JSON.stringify(before)) frame.shopUpdates.push(now);
    }
  }
  const cashChanges = state.players.map((p, seat) => ({ seat, delta: p.cash - previous.players[seat].cash }))
    .filter(change => change.delta !== 0);
  if (cashChanges.length) frame.cashChanges = cashChanges;
  return recordAction(state, frame, events);
}

function recordAction(state, frame, events) {
  state.seq = frame.seq;
  state.trail = [...(state.trail ?? []).slice(-15), frame];
  state.message = events.join(' ');
  return { state, events };
}

function updatePurchaseTarget(player, note) {
  if (note === 'clear') delete player.purchaseTarget;
  else player.purchaseTarget = Number(note);
}

function routeValue(state, path, fare) {
  const tile = board[path.at(-1)];
  const player = state.players[state.current];
  const holdings = assets(state, state.current);
  if (fare && player.cash <= fare) return -Infinity;
  let value = -fare + (path.includes(0) ? pierIncome(state) : 0);
  if (tile.kind === 'market') return value + baseMarketIncome + holdings.levels * marketIncomePerLevel + (player.marketBonus ?? 0);
  if (tile.kind === 'event') return value + 12;
  if (tile.kind === 'shop') {
    const owned = state.shops[tile.id];
    if (owned && owned.owner !== state.current) {
      const afterRent = value - Math.max(0, frontage(state, tile).chainRent - (player.rentCredit ?? 0));
      return player.cash + afterRent > 0 ? afterRent : -Infinity;
    }
    if (!owned && player.cash + value >= tile.price) value += Math.min(remainingRounds(state), 7) * 4;
    if (owned && owned.level < 3) value += Math.min(remainingRounds(state), 5) * 2;
  }
  return value;
}

function botTrap(state) {
  const player = state.players[state.current];
  let bestTile, bestRent = items[1].price - 1;
  for (let behind = 1; behind <= 3; behind++) {
    const tile = board[(player.position - behind + board.length) % board.length];
    if (state.shops[tile.id]?.owner !== state.current || state.barriers?.some(block => block.tile === tile.id)) continue;
    const rent = frontage(state,tile).chainRent;
    if (rent <= bestRent) continue;
    const approaching = state.players.some((other,seat) => {
      const steps = (tile.id - other.position + board.length) % board.length;
      return seat !== state.current && !other.eliminated && steps > 0 && steps <= 6 &&
        untilBarrier(walkBoard(other.position,steps,board.length).path,state.barriers).at(-1) === tile.id;
    });
    if (approaching) { bestTile = tile.id; bestRent = rent; }
  }
  return bestTile;
}

export function bot(state) {
  checkRules(state);
  const options = turnActions(state);
  if (!options.length) throw Error('棋局已经结束。');
  if (options.length === 1) return options[0].id;
  const player = state.players[state.current];
  if (state.phase === 'market') {
    if (player.inventory?.compass && !player.inventory?.barrier && remainingRounds(state) > 0 &&
        player.cash - items[1].price >= 60 && botTrap(state) != null) return 'stock-barrier';
    return !player.inventory?.compass && player.cash - items[0].price >= 60 && remainingRounds(state) > 0 ? 'stock-compass' : 'pass';
  }
  if (state.phase === 'roll') {
    if (player.inventory?.barrier) {
      const tile = botTrap(state);
      if (tile != null) return 'place-barrier-' + tile;
    }
    // Prefer a late-game precision move when it reaches a clearly profitable stop.
    if (state.players.length > 1 && state.round >= 8 && player.inventory?.compass) {
      const roads = Array.from({length:6}, (_, i) => untilBarrier(walkBoard(player.position, i + 1, board.length).path,state.barriers));
      const values = roads.map(path => routeValue(state, path, 0));
      const best = Math.max(...values);
      if (best >= 55) return 'use-compass-' + (values.indexOf(best) + 1);
    }
    return 'roll';
  }
  if (state.phase === 'route') {
    const { route, street, shortcut } = routeOptions(state);
    return routeValue(state, shortcut, route.fare) > routeValue(state, street, 0) ? route.id : 'street';
  }
  if (state.phase === 'event') {
    const card = news.find(item => item.id === state.eventId);
    if (player.cash - card.cost < 45) return 'collect';
    if (card.bonus === 'race') return card.amount / 2 - card.cost > card.payout ? 'accept' : 'collect';
    const remainingTurns = remainingRounds(state);
    const minimumTurns = card.bonus === 'marketBonus' ? 6 : 3;
    return remainingTurns >= minimumTurns && !player[card.bonus] ? 'accept' : 'collect';
  }
  const tile = board[player.position];
  const owned = state.shops[tile.id];
  // A stall that opens early gets several rounds of turnover. Keep a float for visiting rivals.
  const reserve = remainingRounds(state) >= 3 ? 45 : 75;
  if (state.phase === 'buyout') {
    const joinsOwn = [-1,1].some(direction => state.shops[adjacentShop(tile.id,direction)]?.owner === state.current);
    return remainingRounds(state) >= 3 && joinsOwn && player.cash - buyoutPrice(tile, owned.level) >= reserve ? 'buyout' : 'pass';
  }
  if (!owned) {
    const completesStreet = districts.get(tile.group).every(other =>
      other.id === tile.id || state.shops[other.id]?.owner === state.current);
    return player.cash > tile.price && botShouldBuy(player.cash, tile.price, reserve, completesStreet) ? 'buy' : 'pass';
  }
  return player.cash - tile.upgradeCosts[owned.level - 1] >= reserve ? 'upgrade' : 'pass';
}
