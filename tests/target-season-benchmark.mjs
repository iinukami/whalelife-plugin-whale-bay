/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeTable } from './model-table.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const shops083 = '72647b39658b15ac4e8d911601b1db0e2139db8b';
const shops084 = '3d7cf4376fa03c022422dce03d6965fd23a10e7a';
const shops090 = '5bf25a75596493d7369c678dfa929e3fab4298b6';
const games019 = 'cf5b0c161b06687cecc666727ad7b3622ff4aada';
const games0110 = 'dd2cb05599f59126a80f60094f395da87d99653d';
const at = '2026-01-01T00:00:00.000Z';
const load = (root, path) => import(pathToFileURL(join(root, path)));

async function temporaryModules(t) {
  const tempRoot = await realpath(tmpdir());
  const scratch = await mkdtemp(join(tempRoot,'shops-target-season-'));
  t.after(async () => {
    assert.equal(dirname(await realpath(scratch)),tempRoot);
    await rm(scratch,{recursive:true});
  });
  return scratch;
}

// Read the original modules and their dependencies without modifying either checkout.
async function extractModules(root, revision, dest, folders) {
  const git = (...args) => execFileSync('git', ['-c', 'safe.directory=' + resolve(root).replaceAll('\\','/'),
    '-C', root, ...args], {encoding:'utf8'});
  const names = git('ls-tree','-r','--name-only',revision,'--',...folders).trim().split('\n');
  for (const name of names.filter(path => path.endsWith('.mjs'))) {
    const file = join(dest,name);
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,git('show',revision + ':' + name));
  }
  return dest;
}

function initialRun(engine, parent, estimateTokens, settings = {}) {
  const state = engine.newGame({inviteWhale:true,personaName:'鲸鲸',botCount:2,...settings},1);
  return {
    engine, parent, estimateTokens, state,
    events:[{seq:1,at,round:1,kind:'system',seat:null,text:state.players.length + ' 位玩家已入座'}],
    requests:[], forced:0, planned:0, nextPlan:null,
  };
}

// A scripted whale has two preferences. It keeps the ordinary dice until round seven,
// then spends a compass for its selected shop if buying leaves at least 35 shells.
function fixedChoice(run, desk) {
  const {engine,state} = run;
  const seat = desk.current, player = desk.players[seat], target = player.purchaseTarget;
  if (player.role !== 'whale') return {action:engine.bot(state)};
  const ids = new Set(desk.actions.map(action => action.id));
  const forecast = engine.modelView(desk,{seat,mode:'turn'}).购地心愿;
  const way = forecast?.走法?.find(path => path.买后余 >= 35 &&
    (desk.phase !== 'roll' || path.遥控步数?.length));
  switch (desk.phase) {
    case 'roll': {
      const wanted = desk.round === 1 ? 23 : desk.round === 6 ? 13 : target;
      let action = desk.round >= 7 && way ? 'use-compass-' + way.遥控步数[0] : 'roll';
      if ([1,6].includes(desk.round) && ids.has(action + '@' + wanted)) action += '@' + wanted;
      const spec = engine.turnPlanSpec(desk,{seat});
      const plan = spec?.eligibleTiles?.includes(wanted)
        ? {kind:'buy-empty',tiles:[wanted],maxPrice:200,keepCash:0} : undefined;
      return {action,plan};
    }
    case 'route': return {action:way && way.路线 !== '沿街' ? desk.routeChoice.routeId : 'street'};
    case 'buy':
    case 'buyout': return {action:target === player.position && ids.has(desk.phase) ? desk.phase : 'pass'};
    case 'market': return {action:ids.has('stock-compass') && !player.inventory.compass ? 'stock-compass' : 'pass'};
    case 'upgrade': return {action:'pass'};
    default: return {action:ids.has('collect') ? 'collect' : desk.actions[0].id};
  }
}

function checkPacket(packet, desk, events, spec) {
  assert.ok(packet?.view,'桌面应随第一次请求送达');
  const decoded = decodeTable(packet);
  assert.deepEqual(decoded.events,events.slice(-16),'每条近期事件的原文、归属、顺序和回执必须保留');
  assert.equal(packet.beforeSeq,events.length > 16 ? events.at(-16).seq : undefined);
  if (packet.view.actionOptions) assert.equal(packet.view.actionOptions.parameter,spec.parameter);
  const byId = actions => new Map(actions.map(option => [option.id,option]));
  assert.equal(decoded.view.actions.length,desk.actions.length);
  assert.deepEqual(byId(decoded.view.actions),byId(desk.actions),'所有组合的含义和所有可选行动应保留');
}

function checkQuote(summary, run, desk) {
  const {phase} = desk, player = desk.players[desk.current], plot = desk.board[player.position];
  if (!['buy','buyout','upgrade','market'].includes(phase)) return;
  assert.equal(summary.本席现金 ?? summary.席况?.[desk.current]?.[1],player.cash);
  const action = phase === 'market' ? 'stock-compass' : phase;
  assert.ok(desk.actions.some(option => option.id === action));
  const after = run.engine.view(run.engine.act(run.state,action).state);
  const paid = after.players[desk.current];
  if (phase === 'market') {
    assert.equal(summary.集市补货.买后现金,paid.cash);
    assert.equal(summary.集市补货.买后遥控骰,paid.inventory.compass);
  } else if (summary.当前交易?.现价 !== undefined) {
    const offer = summary.当前交易, acquired = after.board[plot.id];
    assert.equal(offer.店,plot.name);
    assert.equal(offer.现价,player.cash - paid.cash);
    assert.equal(offer.交易后余额,paid.cash);
    if (phase === 'buyout') {
      const seller = desk.players[plot.owner];
      assert.equal(offer.业主,plot.owner + '号' + (seller.role === 'human' && seller.name === '你' ? '玩家' : seller.name));
      assert.equal(offer.租金已结清,true);
    }
    if (paid.cash > 0) {
      assert.deepEqual(offer.成交后,{等级:acquired.level,连铺数:acquired.chain?.length ?? 1,
        整段租金:acquired.chainRent ?? acquired.rent});
    }
  } else {
    const row = summary.地图[plot.id];
    assert.equal(row[0],plot.name);
    const price = player.cash - paid.cash;
    if (phase === 'upgrade') {
      assert.ok(summary.actions.find(option => option.id === action).label.includes(price + ' 贝币'));
    } else assert.equal(row[phase === 'buy' ? 1 : 4],price);
    if (phase === 'buyout') assert.equal(row[1],plot.owner);
  }
}

async function playStep(run, desk, choice) {
  const {engine,parent,state,events} = run;
  const seat = desk.current, player = desk.players[seat], round = desk.round;
  let {action,plan} = choice;
  let automatic;
  const fromSeq = events.length;
  if (player.role === 'whale') {
    if (run.nextPlan) {
      assert.equal(action,run.nextPlan);
      automatic = 'plan';
      run.planned++;
    } else if (desk.actions.length === 1 && desk.actions[0].forced) {
      automatic = 'forced';
      run.forced++;
    } else {
      const modelView = run.fullPrompt ? desk : engine.modelView(desk,{seat,mode:'turn',recentActionTexts:parent.recentActionTexts(events,'turn')});
      const modelActions = await engine.modelActions?.(desk,{seat});
      const whale = parent.createWhale({tools:{registerTransient(){}}, sessions:{transientTaskData:true,
        async runTransient(input) {
          const packet = input.task.data;
          checkPacket(packet,desk,events,modelActions);
          if (run.fullPrompt) assert.deepEqual(packet.view.board,desk.board);
          else checkQuote(packet.view,run,desk);
          const json = JSON.stringify(packet);
          const variant = packet.view.actionOptions && modelActions.variants.find(option => option.id === action);
          // Exercise both supported reply forms for the two voluntary target declarations.
          const useOption = variant && round === 1;
          run.requests.push({seq:fromSeq+1,round,phase:desk.phase,target:player.purchaseTarget,action,
            tokens:run.estimateTokens(json),bytes:Buffer.byteLength(json),instructionTokens:run.estimateTokens(input.text),
            packedEvents:packet.events.some(Array.isArray),packedActions:Boolean(packet.view.actionOptions),
            optionReply:variant ? (useOption ? 'parameter' : 'id') : undefined});
          return JSON.stringify(useOption ? {action:variant.base,actionOption:variant.value,plan} : {action,plan});
        },
      }});
      const reply = await whale.decide({sessionId:'fixture-table',mode:'turn',
        match:{title:'鲸湾商街',roles:desk.players.map(p => p.role),view:desk,modelView,
          events,startedAt:at,personaId:'fixture'},turnPlanSpec:engine.turnPlanSpec(desk,{seat}),modelActions});
      assert.equal(reply.action,action);
      plan = reply.plan;
    }
  }
  assert.ok(desk.actions.some(option => option.id === action));
  const moved = engine.act(state,action);
  events.push({seq:fromSeq + 1,at,round,kind:'action',seat,text:moved.events.join(' '),
    ...(automatic && {automatic}),...(automatic === 'plan' && {planFromSeq:fromSeq})});
  run.state = moved.state;
  run.nextPlan = !automatic && plan ? engine.resolveTurnPlan(desk,engine.view(moved.state),{seat,action,plan}) : null;
}

function stats(run) {
  const targetRolls = run.requests.filter(entry => entry.phase === 'roll' && entry.target != null);
  const sum = (rows,field) => rows.reduce((total,row) => total + row[field],0);
  return {rounds:run.state.round,moves:run.events.length - 1,requests:run.requests.length,
    forced:run.forced,planned:run.planned,tokens:sum(run.requests,'tokens'),bytes:sum(run.requests,'bytes'),
    targetRolls:targetRolls.length,targetRollTokens:sum(targetRolls,'tokens'),targetRollBytes:sum(targetRolls,'bytes')};
}

function promptStats(run) {
  const byPhase = {};
  for (const {phase,tokens} of run.requests) byPhase[phase] = (byPhase[phase] ?? 0) + tokens;
  const instructions = run.requests.reduce((total,r) => total + r.instructionTokens,0);
  return {instructions,dataAndInstructions:stats(run).tokens + instructions,byPhase,
    packedEvents:run.requests.filter(r => r.packedEvents).length,
    packedActions:run.requests.filter(r => r.packedActions).length,
    optionReplies:run.requests.map(r => r.optionReply).filter(Boolean)};
}

// Set WHALELIFE_HOST and WHALELIFE_GAMES to local source directories.
// WHALELIFE_BASE_GAMES optionally points to an extracted 0.1.9 (no Git history needed there).
test('同一购地策略走完十八轮，逐步核对行动、资产、父插件首包与输入估算', async t => {
  const host = process.env.WHALELIFE_HOST, games = process.env.WHALELIFE_GAMES;
  assert.ok(host && games,'请设置 WHALELIFE_HOST 和 WHALELIFE_GAMES');
  const scratch = await temporaryModules(t);
  const {estimateTokens} = await load(host,'core/memory-engine.ts');
  const oldGame = await extractModules(repo,shops083,join(scratch,'shops'),['src','vendor']);
  const oldGames = process.env.WHALELIFE_BASE_GAMES ||
    await extractModules(games,games019,join(scratch,'games'),['src']);
  const oldParent = await load(oldGames,'src/whale.mjs');
  const compactGames = await extractModules(games,games0110,join(scratch,'games0110'),['src']);
  // Both engines in this historical comparison must implement the rules that
  // produced the original 153 moves, including old rent and market inventory.
  const comparable = await extractModules(repo,shops084,join(scratch,'shops084'),['src','vendor']);
  const optimizedEngine = await load(comparable,'src/engine.mjs');
  const baseline = initialRun(await load(oldGame,'src/engine.mjs'),oldParent,estimateTokens);
  const childOnly = initialRun(optimizedEngine,oldParent,estimateTokens);
  const combined = initialRun(optimizedEngine,await load(compactGames,'src/whale.mjs'),estimateTokens);
  while (baseline.state.phase !== 'finished') {
    assert.ok(baseline.events.length <= 153);
    const oldView = baseline.engine.view(baseline.state);
    const choice = fixedChoice(baseline,oldView);
    await playStep(baseline,oldView,choice);
    for (const run of [childOnly,combined]) {
      const desk = run.engine.view(run.state);
      const choices = desk => desk.actions.map(option => [option.id,option.forced === true]);
      assert.deepEqual(choices(desk),choices(oldView));
      const actual = fixedChoice(run,desk);
      assert.deepEqual(actual,choice,'同一套替身策略在新盘面应选到相同走法');
      await playStep(run,desk,actual);
      assert.deepEqual(run.state,baseline.state,'同一次行动的骰点、轨迹、现金、产权、道具与心愿应一致');
      assert.deepEqual(run.events.at(-1),baseline.events.at(-1));
      assert.equal(run.nextPlan,baseline.nextPlan);
    }
  }
  const sequence = run => run.requests.map(({round,phase,target,action}) => [round,phase,target,action]);
  for (const run of [childOnly,combined]) assert.deepEqual(sequence(run),sequence(baseline));
  const combinedPrompts = promptStats(combined);
  if (combinedPrompts.packedActions) assert.deepEqual(combinedPrompts.optionReplies,['parameter','id']);
  assert.deepEqual(stats(baseline),{rounds:18,moves:153,requests:38,forced:3,planned:1,
    tokens:107343,bytes:249091,targetRolls:6,targetRollTokens:17890,targetRollBytes:41900});
  t.diagnostic(JSON.stringify({baseline:stats(baseline),childOnly:stats(childOnly),combined:stats(combined),
    gameRevisions:[shops083,shops084], parentRevisions:[games019,games0110],
    prompts:{baseline:promptStats(baseline),childOnly:promptStats(childOnly),combined:combinedPrompts},
    scope:'tokens 为父插件首笔 task.data 估算。instructions 另计 task.text。固定策略和模型替身，无供应商推理、缓存或账单。'}));
});

// Spend the starting die to reach a real market on either map. Buy one
// barrier there and deploy it using the ordinary first decision of a later turn.
function barrierSeasonChoice(run, desk) {
  const whale = desk.players[desk.current];
  if (whale.role !== 'whale') return fixedChoice(run,desk);
  if (desk.round === 1 && desk.phase === 'roll') return {action:'use-compass-6'};
  if (desk.round === 1 && desk.phase === 'route') return {action:'street'};
  if (desk.phase === 'market' && !run.requests.some(r => r.action === 'stock-barrier') &&
      desk.actions.some(option => option.id === 'stock-barrier')) return {action:'stock-barrier'};
  if (desk.phase === 'roll' && whale.inventory?.barrier) {
    const note = run.engine.modelView(desk).路障选点;
    const target = note.选点.find(([id,odds]) => id !== whale.position && odds === 36);
    return {action:'place-barrier-' + (target?.[0] ?? whale.position)};
  }
  return fixedChoice(run,desk);
}

test('两张现版地图逐步对比0.9.0、当前决策摘要及完整盘面，逐笔核对走法与输入', async t => {
  const host = process.env.WHALELIFE_HOST, games = process.env.WHALELIFE_GAMES;
  assert.ok(host && games,'请设置 WHALELIFE_HOST 和 WHALELIFE_GAMES');
  const {estimateTokens} = await load(host,'core/memory-engine.ts');
  const engine = await load(repo,'src/engine.mjs'), parent = await load(games,'src/whale.mjs');
  const scratch = await temporaryModules(t);
  const original = await extractModules(repo,shops090,join(scratch,'shops090'),['src','vendor']);
  const originalEngine = await load(original,'src/engine.mjs');
  for (const [mapId,botCount] of [['harbor',2],['island',4]]) {
    const previous = initialRun(originalEngine,parent,estimateTokens,{mapId,botCount});
    const compact = initialRun(engine,parent,estimateTokens,{mapId,botCount});
    const full = initialRun(engine,parent,estimateTokens,{mapId,botCount});
    full.fullPrompt = true;
    while (compact.state.phase !== 'finished') {
      assert.ok(compact.events.length < 400);
      const desk = engine.view(compact.state), choice = barrierSeasonChoice(compact,desk);
      const before = originalEngine.view(previous.state);
      // The current game also lets the human close an unfinished table on their turn.
      const expectedOptions = before.actions.map(a=>[a.id,a.label]);
      if (desk.players[desk.current].role === 'human') expectedOptions.push(['end-season','提前结束本局']);
      assert.deepEqual(desk.actions.map(a=>[a.id,a.label]),expectedOptions);
      assert.deepEqual(barrierSeasonChoice(previous,before),choice);
      await playStep(previous,before,choice);
      await playStep(compact,desk,choice);
      assert.deepEqual(previous.state,compact.state);
      assert.equal(previous.events.at(-1).text,compact.events.at(-1).text);
      const other = engine.view(full.state);
      assert.deepEqual(barrierSeasonChoice(full,other),choice);
      await playStep(full,other,choice);
      assert.deepEqual(compact.state,full.state);
      assert.deepEqual(compact.events.at(-1),full.events.at(-1));
    }
    assert.deepEqual(compact.requests.map(r => r.action),full.requests.map(r => r.action));
    // If a formerly requested action becomes local, verify the real event and its exact result.
    const sent = new Map(compact.requests.map(r => [r.seq,r]));
    const omitted = previous.requests.filter(({seq}) => !sent.has(seq));
    for (const request of omitted) assert.equal(compact.events[request.seq-1].automatic,'forced');
    assert.deepEqual(previous.requests.filter(r => sent.has(r.seq)).map(r => [r.seq,r.phase,r.action]),
      compact.requests.map(r => [r.seq,r.phase,r.action]));
    const placements = compact.requests.filter(r => r.action.startsWith('place-barrier-'));
    assert.equal(placements.length,1);
    assert.equal(compact.requests.filter(r => r.action === 'stock-barrier').length,1);
    assert.ok(stats(compact).tokens < stats(full).tokens);
    assert.ok(stats(compact).tokens < stats(previous).tokens,'同一策略的首笔桌面输入应低于0.9.0');
    const plain = compact.requests.filter(r => r.phase === 'roll' && !r.action.startsWith('place-barrier-'));
    t.diagnostic(JSON.stringify({mapId,seats:botCount+2,previous:stats(previous),summary:stats(compact),full:stats(full),
      phases:{previous:promptStats(previous).byPhase,current:promptStats(compact).byPhase},
      instructions:{previous:promptStats(previous).instructions,current:promptStats(compact).instructions},
      localSteps:omitted.map(r=>[r.round,r.phase,r.action]),
      previousPlacementTokens:previous.requests.find(r => r.action.startsWith('place-barrier-')).tokens,
      placement:{round:placements[0].round,action:placements[0].action,inputTokens:placements[0].tokens},
      ordinaryRollRequests:plain.length,ordinaryRollMeanInputTokens:plain.length ?
        Math.round(plain.reduce((sum,r) => sum + r.tokens,0) / plain.length) : null,
      rankings:engine.view(compact.state).rankings,
      scope:'同规则，同一模型替身；token 为首笔 task.data 输入估算，无实际计费。'}));
  }
});
