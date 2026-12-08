/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { act, modelView, newGame, view } from '../src/engine.mjs';
import { rollDice } from '../src/forge/rules.mjs';

function whaleAt(position, cash, round = 1) {
  const state = newGame({inviteWhale:true,botCount:1,personaName:'你'}, 1);
  state.current = 1;
  state.round = round;
  Object.assign(state.players[1], {position,cash});
  state.shops[1] = {owner:0,level:1};
  state.shops[5] = {owner:1,level:2};
  return state;
}

function allFaces() {
  const pairs = new Map();
  for (let seed = 0; seed < 10000 && pairs.size < 36; seed++) {
    pairs.set(rollDice(seed).dice.join(','), seed);
  }
  assert.equal(pairs.size,36);
  return pairs;
}

// Run both of the engine's legal continuations of a real throw. A fare that
// exhausts cash ends movement at the junction, even when a route points farther.
function outcomes(afterRoll) {
  if (afterRoll.phase !== 'route') return [afterRoll];
  return ['street',afterRoll.routeId].map(action => act(afterRoll,action).state);
}

function checkLandings(row, endings) {
  const options = endings.length === 1 ? [row] : row;
  assert.equal(options.length,endings.length);
  for (const [index,ending] of endings.entries()) {
    assert.equal(typeof options[index],'string');
    const id = options[index].match(/^\D*(\d+)/u);
    assert.ok(id,options[index]);
    assert.equal(Number(id[1]),ending.lastLanding,options[index]);
  }
}

function actualFacts(state, start) {
  const frame = state.trail.at(-1);
  // Read the rule's receipt so a fully covered chain does not count as cash rent.
  const paid = frame.event?.body.match(/实付 (\d+) 贝币/u);
  const actualRent = Number(paid?.[1] ?? 0);
  const kind = frame.event?.kind;
  let net = state.players[start.current].cash - start.players[start.current].cash;
  if (kind === 'cost' || kind === 'reward') {
    // This receipt is revealed by the real roll. It cannot enter the preview.
    const amount = Number(frame.event.body.match(/(?:收入|支出) (\d+) 贝币/u)[1]);
    net -= kind === 'reward' ? amount : -amount;
  }
  return {
    net, actualRent,
    付租:actualRent > 0,
    可开店:state.phase === 'buy',
    事件:['cost','reward','choice'].includes(kind),
    领码头款:state.trail.some(f => f.cashSteps?.some(entry => entry.step > 0 && entry.delta > 0)),
  };
}

test('逐步落点与普通36面的必然、可能，均和规则逐骰逐路线结算相符', () => {
  const pairs = allFaces();
  const withCredit = whaleAt(17,122,2);
  Object.assign(withCredit.players[1],{rentCredit:68,pierBonus:58});
  const chain = whaleAt(6,40);
  for (const id of [9,10,11]) chain.shops[id] = {owner:0,level:2};
  const blockedFork = whaleAt(4,320);
  blockedFork.barriers = [{tile:6,seat:0}];
  const blockedIsland = whaleAt(21,40);
  blockedIsland.mapId = 'island';
  blockedIsland.barriers = [{tile:4,seat:0},{tile:12,seat:2}];
  for (const state of [whaleAt(0,320),whaleAt(6,18),whaleAt(23,1),whaleAt(14,11,2),withCredit,chain,blockedFork,blockedIsland]) {
    const preview = view(state).骰面速查;
    assert.equal(preview.逐步落点.length,12);
    const counts = {付租:[0,0],可开店:[0,0],领码头款:[0,0],事件:[0,0],遇岔:0};
    let minNet = 0, maxNet = 0, maxRent = 0;
    for (const [faces,seed] of pairs) {
      const rolled = act({...state,seed},'roll').state;
      const dice = rolled.trail.at(-1).move.dice;
      assert.equal(dice.join(','),faces);
      const endings = outcomes(rolled);
      checkLandings(preview.逐步落点[dice[0]+dice[1]-1],endings);
      if (rolled.phase === 'route') counts.遇岔++;
      const results = endings.map(end => actualFacts(end,state));
      const row = preview.逐步落点[dice[0]+dice[1]-1];
      for (const [index,actual] of results.entries()) {
        const text = Array.isArray(row) ? row[index] : row;
        const balance = text.match(/(抽牌前|落地|岔口)余(\d+)/u);
        assert.ok(balance,text);
        assert.equal(Number(balance[2]),state.players[state.current].cash + actual.net,text);
        assert.equal(balance[1] === '抽牌前',actual.事件,text);
      }
      const nets = results.map(result => result.net);
      minNet += Math.min(...nets);
      maxNet += Math.max(...nets);
      maxRent = Math.max(maxRent,...results.map(result => result.actualRent));
      for (const key of ['付租','可开店','领码头款','事件']) {
        if (results.every(result => result[key])) counts[key][0]++;
        if (results.some(result => result[key])) counts[key][1]++;
      }
    }
    assert.deepEqual(preview.普通36,counts);
    assert.deepEqual(preview.普通平均净现金,[minNet,maxNet].map(sum => Number((sum/36).toFixed(2))));
    assert.equal(preview.普通最高实付租,maxRent);
    for (let step = 1; step <= 6; step++) {
      checkLandings(preview.逐步落点[step-1],outcomes(act(state,'use-compass-'+step).state));
    }
    assert.deepEqual(preview,view({...state,seed:3456}).骰面速查,'不读未来骰点或事件');
  }
});

test('连铺和抵租券按整段结算，实付、出局和可收购价与实际动作一致', () => {
  const state = whaleAt(8,1);
  for (const id of [9,10,11]) state.shops[id] = {owner:0, level:id === 10 ? 2 : 1};
  const plot = view(state).board[10];
  assert.equal(plot.chainRent,78);
  assert.equal(plot.buyoutPrice,300);
  for (const [cash,credit] of [[400,20],[358,20],[357,20],[25,20],[58,20],[25,90]]) {
    Object.assign(state.players[1],{cash,rentCredit:credit});
    const row = modelView(view(state)).骰面速查.遥控落点[1];
    const after = act(state,'use-compass-2').state;
    const paid = cash - after.players[1].cash;
    const covered = credit - after.players[1].rentCredit;
    assert.ok(row.includes('向0号实付租' + paid + ' 本席券抵' + covered),row);
    assert.equal(covered,Math.min(78,credit));
    assert.equal(paid,Math.min(78-covered,cash));
    assert.equal(row.includes('可收购300'),after.phase === 'buyout',row);
    if (after.phase === 'buyout') assert.ok(row.includes('可收购300→余' + (after.players[1].cash - 300)),row);
    assert.equal(row.includes('付清出局'),after.players[1].cash === 300,row);
    assert.equal(row.endsWith(' 出局'),Boolean(after.players[1].eliminated),row);
  }
});

test('捷径先扣路费，无法再走时停在岔口；负面事件只提示可能损失', () => {
  const state = whaleAt(6,18);
  for (const cash of [17,18,19,50]) {
    state.players[1].cash = cash;
    const row = modelView(view(state)).骰面速查.遥控落点[0];
    const rolled = act(state,'use-compass-1').state;
    if (cash < 18) {
      assert.equal(rolled.lastLanding,7);
      assert.equal(rolled.phase,'roll');
      assert.equal(row,'7 开80不足 落地余17');
      continue;
    }
    const shortcut = act(rolled,'ferry').state;
    assert.equal(shortcut.players[1].position,cash === 18 ? 6 : 15);
    if (cash === 18) {
      assert.equal(row[1],'6 路费-18 岔口余0 出局');
      assert.equal(shortcut.players[1].eliminated,true);
    } else {
      assert.equal(row[1],`15 路费-18 抽牌前余${cash-18} 事件待揭 可能支出` + (cash === 19 ? '1并出局' : '18'));
    }
  }
});

test('领码头营业款后可付租并收购，落集市时先算到账收入再列补货', () => {
  const pier = whaleAt(23,1);
  pier.players[1].pierBonus = 58;
  const row = modelView(view(pier)).骰面速查.遥控落点[1];
  const crossed = act(pier,'use-compass-2').state;
  assert.equal(row,'1 码头+149（含本席券58） 向0号实付租10 落地余140 可收购110→余30');
  assert.equal(crossed.players[1].cash,140);
  assert.equal(crossed.phase,'buyout');

  const state = whaleAt(5,10,18);
  state.players[1].marketBonus = 70;
  const marketRow = modelView(view(state)).骰面速查.遥控落点[0];
  const market = act(state,'use-compass-1').state;
  assert.equal(marketRow,'6 集市+108（含本席券70） 落地余118 可补骰24→余94 或补路障48→余70');
  assert.equal(market.players[1].cash,118);
  const quote = modelView(view(market));
  const bought = act(market,'stock-compass').state.players[1];
  assert.deepEqual(quote.集市补货,{买后现金:bought.cash,买后遥控骰:bought.inventory.compass,后续最多掷骰回合:0});
  assert.equal(quote.骰面速查,undefined);
  for (const mode of ['chat','reflection','postgame']) assert.equal(modelView(view(market),{mode}).集市补货,undefined);
});

test('到了岔口只报接下来两条路的收支，已领的码头款不重复计入', () => {
  const state = whaleAt(23,1);
  const seed = allFaces().get('4,4');
  const before = view(state).骰面速查.逐步落点[7];
  assert.ok(before.every(option => option.includes('码头+91')));
  const atFork = act({...state,seed},'roll').state;
  assert.equal(atFork.phase,'route');
  assert.equal(atFork.players[1].cash,92);
  const fork = modelView(view(atFork));
  checkLandings(fork.路线收支,outcomes(atFork));
  assert.deepEqual(fork.路线收支,['7 落地余92 可开80→余12','15 路费-18 抽牌前余74 事件待揭 可能支出18']);
  assert.equal(fork.骰面速查,undefined);
  assert.equal(modelView(view(atFork),{mode:'chat'}).路线收支,undefined);
});

test('本席有无券均标明持有人，渡船、夜市领款及补骰由同一席结算', () => {
  const state = whaleAt(6,154);
  state.players[0].marketBonus = 152;
  state.players[2].rentCredit = 68;
  for (const bonus of [0,70]) {
    state.players[1].marketBonus = bonus;
    const desk = view(state), summary = modelView(desk);
    assert.deepEqual(summary.席况[0].at(-1),{'0号玩家':{'下次出摊加收':152}});
    assert.deepEqual(summary.席况[1].at(-1),{'1号你（本席）':bonus ? {'下次出摊加收':bonus} : '无券'});
    assert.deepEqual(summary.席况[2].at(-1),{'2号阿帆':{'可抵店费':68}});
    const atFork = act(state,'use-compass-4').state;
    const landing = act(atFork,'ferry').state;
    const restock = act(landing,'stock-compass').state;
    const options = summary.骰面速查.遥控落点[3];
    assert.deepEqual(modelView(view(atFork)).路线收支,options);
    assert.equal(options[0],'10 落地余154 可开100→余54');
    const income = 38 + bonus;
    const barrier = act(landing,'stock-barrier').state;
    assert.equal(options[1],`18 路费-18 集市+${income}${bonus ? '（含本席券70）' : ''} 落地余${landing.players[1].cash} 可补骰24→余${restock.players[1].cash} 或补路障48→余${barrier.players[1].cash}`);
    assert.equal(landing.players[1].cash,174 + bonus);
    assert.equal(restock.players[1].cash,150 + bonus);
    assert.equal(landing.players[0].marketBonus,152);
    assert.equal(landing.players[1].marketBonus,undefined);
    assert.deepEqual(modelView(desk,{mode:'chat'}).席况[0].at(-1),{'下次出摊加收':152});
  }
});

test('速查仅在鲸鲸本席有实际骰子选择时呈现', () => {
  const state = whaleAt(0,320), desk = view(state);
  assert.ok(modelView(desk).骰面速查);
  for (const mode of ['chat','reflection','postgame']) assert.equal(modelView(desk,{mode}).骰面速查,undefined);
  assert.equal(modelView(desk,{seat:0}).骰面速查,undefined);
  assert.equal(modelView(view({...state,current:0})).骰面速查,undefined);
  assert.equal(modelView(view(act(state,'use-compass-2').state)).骰面速查,undefined);
  assert.equal(modelView({...desk,items:[...desk.items,{id:'wind'}]}).骰面速查,undefined);
  state.players[1].inventory = {compass:0,wind:1};
  assert.deepEqual(view(state).actions.map(action => [action.id,action.forced]), [['roll',true]]);
  assert.equal(modelView(view(state)).骰面速查,undefined);
});
