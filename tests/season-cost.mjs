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

function referenceSeason(initial, pickAction) {
  let state = initial;
  const moves = [];
  while (state.phase !== 'finished') {
    assert.ok(moves.length < 400);
    const desk = view(state);
    const seat = state.current;
    const id = state.players[seat].role === 'bot' ? bot(state) : pickAction(desk);
    moves.push([state.round,seat,desk.actions.find(option => option.id === id).label]);
    state = act(state,id).state;
  }
  return {moves, final:view(state)};
}

const configurations = [[2, spendDie], [4, spendDie], [2, keepDie]];
const requestedBots = process.env.WHALELIFE_COST_BOTS;
if (requestedBots !== undefined) assert.ok([2,4].includes(Number(requestedBots)),'WHALELIFE_COST_BOTS 可设为 2 或 4');
for (const [botCount, pickAction] of configurations) {
  if (requestedBots !== undefined && Number(requestedBots) !== botCount) continue;
  const strategy = pickAction === keepDie ? '全程留骰' : '有骰就用';
  test((botCount + 2) + ' 席' + strategy + '打完十八轮，核对每一步并累计模型请求和输入', {timeout:150000}, t =>
  withIsolatedHost(async ({app,root,json}) => {
    const initial = newGame({inviteWhale:true,botCount},1);
    const reference = referenceSeason(initial, pickAction);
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
    let calls = 0, reads = 0, decisions = 0, rollChoices = 0, inputChars = 0, estimatedInputTokens = 0;
    app.llm.chat = async req => {
      const input = JSON.stringify({messages:req.messages,tools:req.tools ?? []});
      calls++;
      inputChars += input.length;
      estimatedInputTokens += estimateTokens(input);
      const board = readModelTable(req.messages);
      if (!board) {
        reads++;
        return requestModelTable();
      }
      decisions++;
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
    assert.deepEqual(match.moves.map(m => [m.round,m.seat,m.action]),reference.moves);
    assert.deepEqual(match.view,reference.final);
    const whaleMoves = match.moves.filter(m => m.seat === 1);
    const plans = whaleMoves.filter(m => m.automatic === 'plan').length;
    const forced = whaleMoves.filter(m => m.automatic === 'forced').length;
    assert.equal(decisions + plans + forced,whaleMoves.length);
    assert.equal(calls,reads + decisions);
    if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS !== '0') {
      assert.equal(reads,0,'普通决策首笔应已有盘面');
      if (pickAction === keepDie) assert.equal(rollChoices,18,'一直留骰时，每轮都应把用或留交给鲸鲸');
      else assert.ok(forced > 0,'背包用空且无人插话的普通掷骰应自动执行');
    }
    t.diagnostic(JSON.stringify({seats:initial.players.length,strategy,rollChoices,rounds:match.view.round,tableMoves:match.moves.length,actions:whaleMoves.length,
      modelRequests:calls,firstReads:reads,decisions,plans,forced,inputChars,estimatedInputTokens}));
  }));
}
