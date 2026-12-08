/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { act, bot, newGame, view } from '../src/engine.mjs';
import { api, gameId, withIsolatedHost } from './isolated-host.mjs';
import { readModelTable, requestModelTable } from './model-table.mjs';

// The reference game and the host exercise exactly the same player decisions.
function spendDie(desk) {
  return desk.actions.find(action => action.id === 'use-compass-2')?.id ?? desk.actions[0].id;
}

function keepDie(desk) {
  const preferred = desk.phase === 'market' ? 'pass' : 'roll';
  return desk.actions.find(action => action.id === preferred)?.id ?? desk.actions[0].id;
}

function verifyReplay(match, initial, pickAction, requests, includesFarewells) {
  let state = initial;
  let moveIndex = 0, requestIndex = 0;
  const receipts = [], farewellRounds = [];
  const optionList = actions => actions.map(({id,label}) => [id,label]).sort(([a],[b]) => a.localeCompare(b));
  function checkAction(move,round,seat,id,label) {
    assert.deepEqual([move.round,move.seat,move.action],[round,seat,label]);
    if (move.actionId !== undefined || process.env.WHALELIFE_EXPECT_DIRECT_TURNS !== '0') assert.equal(move.actionId,id);
  }
  while (state.phase !== 'finished') {
    assert.ok(moveIndex < 400);
    const desk = view(state);
    const seat = state.current;
    const id = state.players[seat].role === 'bot' ? bot(state) : pickAction(desk);
    const move = match.moves[moveIndex++];
    const chosen = desk.actions.find(option => option.id === id);
    checkAction(move,desk.round,seat,id,chosen.label);
    receipts.push({round:move.round,seat,id,automatic:move.automatic ?? null});
    if (state.players[seat].role === 'whale' && !move.automatic) {
      const packet = requests[requestIndex++];
      assert.deepEqual([packet.round,packet.current,packet.phase],[desk.round,seat,desk.phase]);
      assert.deepEqual(optionList(packet.actions),optionList(desk.actions),'所有合法走法和说明都应送达本席');
    }
    state = act(state,id).state;
    const next = view(state);
    const newlyOut = next.players.filter(p => p.eliminated && !desk.players[p.seat].eliminated);
    const farewellDue = includesFarewells && (next.finished ||
      (!desk.players[1].eliminated && newlyOut.some(p => p.role !== 'bot')));
    if (farewellDue) {
      const pending = move.view;
      const acknowledgment = match.moves[moveIndex++];
      const {actions} = pending;
      assert.deepEqual(actions.map(a => a.id),['farewell']);
      assert.deepEqual(pending,{...next,actions,current:1,round:desk.round,phase:'farewell',finished:false,routeChoice:null,
        farewell:{seat:1,round:desk.round,ending:next.finished ? 'finished' : null,eliminatedSeats:newlyOut.map(p=>p.seat)}});
      checkAction(acknowledgment,desk.round,1,'farewell',actions[0].label);
      assert.equal(acknowledgment.automatic,undefined);
      const frame = {seq:state.seq+1,round:desk.round,seat:1};
      state = {...state,seq:frame.seq,trail:[...state.trail,frame].slice(-16)};
      assert.deepEqual(acknowledgment.view,view(state),'发言只追加一个回放帧，走法、现金、产权及下一行动必须完整保留');
      farewellRounds.push(desk.round);
    } else assert.deepEqual(move.view,next);
  }
  assert.equal(moveIndex,match.moves.length);
  assert.equal(requestIndex,requests.length);
  assert.deepEqual(match.view,view(state));
  return {receipts,farewellRounds};
}

const configurations = [[2, spendDie], [4, spendDie], [2, keepDie]];
const requestedBots = process.env.WHALELIFE_COST_BOTS;
if (requestedBots !== undefined) assert.ok([2,4].includes(Number(requestedBots)),'WHALELIFE_COST_BOTS 可设为 2 或 4');
async function runSeason(botCount, pickAction, packagePath) {
  return withIsolatedHost(async ({app,root,json}) => {
    const initial = newGame({inviteWhale:true,personaName:'鲸鲸',botCount},1);
    const sessionId = await app.sessions.current(), id = randomUUID();
    // A fixed ordinary conversation makes the full-context comparison reproducible.
    app.llm.chat = async () => ({text:'记下了。',toolCalls:[],usage:{}});
    await app.sessions.chat(sessionId,'今天散步看到了红顶灯塔。',() => {});
    const table = {id,sessionId,gameId,title:'鲸湾商街',startedAt:'2026-01-01T00:00:00Z',
      state:initial,view:view(initial),roles:initial.players.map(p => p.role),version:1,moves:[],events:[],
      finished:false,keepReflection:false,reflectionStatus:'off',contextMode:'off',inputContextMode:'full',seenChat:0};
    await writeFile(join(root,'plugins/games/data/matches',id+'.json'),JSON.stringify(table),{flag:'wx'});
    await app.runtime.action('games','reload');

    const {estimateTokens} = await import(pathToFileURL(join(process.env.WHALELIFE_HOST,'core/memory-engine.ts')));
    let calls = 0, reads = 0, rollChoices = 0, inputChars = 0, estimatedInputTokens = 0;
    const requests = [], farewells = [];
    app.llm.chat = async req => {
      const input = JSON.stringify({messages:req.messages,tools:req.tools ?? []});
      calls++;
      inputChars += input.length;
      const tokens = estimateTokens(input);
      estimatedInputTokens += tokens;
      const board = readModelTable(req.messages);
      if (!board) {
        reads++;
        return requestModelTable();
      }
      if (board.结果) {
        assert.equal(req.tools?.length ?? 0,0);
        assert.ok(!input.includes('今天散步看到了红顶灯塔。'));
        farewells.push({round:board.轮数,inputTokens:tokens,chars:input.length});
        return {text:'能和大家一起逛商街真好。',usage:{},toolCalls:[]};
      }
      if (board.view.phase === 'farewell') {
        assert.deepEqual(board.view.actions.map(option => option.id),['farewell']);
        farewells.push({round:board.view.round,inputTokens:tokens,chars:input.length});
        return {text:JSON.stringify({action:'farewell',say:'能和大家一起逛商街真好。'}),usage:{},toolCalls:[]};
      }
      const {round,current,phase,actions} = board.view;
      requests.push({round,current,phase,actions});
      if (board.view.phase === 'roll' && board.view.actions.some(option => option.id === 'use-compass-2')) rollChoices++;
      const action = pickAction(board.view);
      const reply = {action};
      if (board.turnPlanSpec && (action === 'roll' || action.startsWith('use-compass-'))) {
        reply.plan = {kind:'buy-empty',tiles:'any',maxPrice:200,keepCash:0};
      }
      return {text:JSON.stringify(reply),usage:{},toolCalls:[]};
    };

    let humanSteps = 0;
    const deadline = Date.now() + 120000;
    for (;;) {
      assert.ok(Date.now() < deadline,'十八轮应在限时内完成');
      const {active,busy,error} = await json(api);
      assert.ok(!error,error);
      if (busy) { await delay(30); continue; }
      if (active.finished) break;
      assert.equal(active.roles[active.view.current],'human');
      assert.ok(++humanSteps < 100);
      await json(api,{op:'action',id,version:active.version,action:pickAction(active.view)});
    }
    const {match} = await json(api+'?id='+id);
    const {receipts,farewellRounds} = verifyReplay(match,initial,pickAction,requests,!packagePath);
    assert.deepEqual(farewells.map(f => f.round),farewellRounds);
    assert.deepEqual(farewellRounds,packagePath ? [] : pickAction === keepDie ? [14,18] : [18]);
    const whaleMoves = receipts.filter(m => m.seat === 1);
    const plans = whaleMoves.filter(m => m.automatic === 'plan').length;
    const forced = whaleMoves.filter(m => m.automatic === 'forced').length;
    const decisions = requests.length;
    assert.equal(decisions + plans + forced,whaleMoves.length);
    assert.equal(calls,reads + decisions + farewells.length);
    if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS !== '0') {
      assert.equal(reads,0,'普通决策首笔应已有盘面');
      assert.equal(decisions,pickAction === keepDie ? 32 : 13,'同一走法的常规决策请求数应保持原基线');
      if (pickAction === keepDie) assert.equal(rollChoices,18,'一直留骰时，每轮都应把用或留交给鲸鲸');
      else assert.ok(forced > 0,'背包用空且无人插话的普通掷骰应自动执行');
    }
    return {receipts,stats:{rounds:match.view.round,tableMoves:receipts.length,whaleMoves:whaleMoves.length,
      rollChoices,modelRequests:calls,firstReads:reads,decisions,plans,forced,inputChars,estimatedInputTokens,farewells}};
  },{packagePath});
}

// Provide the archived 0.9.4 package to measure the effect of a farewell on later inputs too.
for (const [botCount, pickAction] of configurations) {
  if (requestedBots !== undefined && Number(requestedBots) !== botCount) continue;
  const strategy = pickAction === keepDie ? '全程留骰' : '有骰就用';
  test((botCount + 2) + ' 席' + strategy + '打完十八轮，核对每一步并累计模型请求和输入', {timeout:300000}, async t => {
    const {receipts,stats} = await runSeason(botCount,pickAction);
    const result = {seats:botCount+2,strategy,...stats};
    if (process.env.WHALELIFE_COST_BASE_PACKAGE) {
      const base = await runSeason(botCount,pickAction,process.env.WHALELIFE_COST_BASE_PACKAGE);
      assert.deepEqual(receipts,base.receipts,'同盘的每步行动、计划及自动执行方式均应相同');
      const extraCalls = stats.modelRequests - base.stats.modelRequests;
      assert.equal(extraCalls,stats.farewells.length);
      const extraInput = stats.estimatedInputTokens - base.stats.estimatedInputTokens;
      const farewellInput = stats.farewells.reduce((total,f) => total + f.inputTokens,0);
      Object.assign(result,{baseModelRequests:base.stats.modelRequests,baseEstimatedInputTokens:base.stats.estimatedInputTokens,
        extraCalls,extraInput,farewellInput,otherInputDelta:extraInput - farewellInput});
    }
    t.diagnostic(JSON.stringify(result));
  });
}
