/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { act, newGame, view } from '../src/engine.mjs';
import { api, gameId, withIsolatedHost } from './isolated-host.mjs';
import { readModelTable, requestModelTable } from './model-table.mjs';

const outside = '日常会话夹具：蓝色线轴放在最左边。';
const atTable = '本桌消息夹具：我们在码头街逛逛。';
const interruption = '改主意了，这家面包房请留给我。';
const plan = {kind:'buy-empty', tiles:'any', maxPrice:90, keepCash:200};
const reply = value => ({text:JSON.stringify(value), toolCalls:[], usage:{}});

async function putAtWhaleTurn({root, app}, sessionId, scenario, {cash, unread = false} = {}) {
  // Seed 1 reaches the bakery (85), seed 2 reaches a choice of routes.
  const seed = scenario === 'radio' ? 0 : scenario === 'junction' ? 2 : 1;
  let state = newGame({inviteWhale:true, botCount:0}, seed);
  state.current = 1;
  if (scenario === 'radio') {
    state.players[1].cash = cash;
    state = act(state,'use-compass-3').state;
    assert.equal(state.eventId,'radio');
  }
  if (scenario === 'compass-fork') {
    state.round = 5;
    state.players[1].position = 6;
  }
  if (scenario === 'empty-bag') state.players[1].inventory.compass = 0;
  if (scenario === 'wish') state.players[0].position = 12;
  if (scenario === 'rival') state.shops[5] = {owner:0, level:1};
  if (scenario === 'at-shop-with-chat') state.players[1].inventory.compass = 0;
  if (scenario === 'at-shop' || scenario === 'at-shop-with-chat') state = act(state,'roll').state;
  const id = randomUUID(), at = new Date().toISOString();
  const record = {
    id, sessionId, gameId, title:'鲸湾商街', startedAt:at, version:1,
    roles:['human','whale'], state, view:view(state), moves:[],
    events:[{seq:1, round:1, kind:'chat', seat:0, at, text:atTable}],
    seenChat:unread ? 0 : 1, finished:false, keepReflection:false, contextMode:'off', reflectionStatus:'off',
  };
  if (scenario === 'at-shop-with-chat') {
    for (let i = 0; i < 16; i++) {
      record.events.push({seq:i + 2, round:1, kind:'action', seat:0, at, text:`早前的测试行动 ${i + 1}`});
    }
    record.events.push({seq:18, round:1, kind:'chat', seat:0, at, text:interruption});
    record.seenChat = 0;
  }
  await writeFile(join(root,'plugins/games/data/matches',id+'.json'),JSON.stringify(record),{flag:'wx'});
  await app.runtime.action('games','reload');
  return id;
}

async function waitForIdle(json) {
  for (let attempts = 0; attempts < 150; attempts++) {
    const state = await json(api);
    assert.ok(!state.error,state.error);
    if (!state.busy) return;
    await delay(40);
  }
  assert.fail('鲸鲸未完成回合');
}

async function resumeAndRead(json,id) {
  await json(api,{op:'retry',id});
  await waitForIdle(json);
  const {match} = await json(api+'?id='+id);
  assert.equal(match.view.current,0);
  return match;
}

function checkMoves(moves,initial,ids) {
  assert.equal(moves.length,ids.length);
  let before = initial;
  for (const [index,move] of moves.entries()) {
    const expected = before.actions.find(choice => choice.id === ids[index]);
    assert.ok(expected,ids[index] + ' 是该步可选的行动');
    // Earlier platform versions record the action's public label only.
    assert.equal(move.action,expected.label);
    if (Object.hasOwn(move,'actionId')) assert.equal(move.actionId,expected.id);
    before = move.view;
  }
}

async function play(scenario) {
  let result;
  await withIsolatedHost(async host => {
    const {app, json} = host, session = await app.sessions.current();
    app.llm.chat = async () => ({text:'收到。',toolCalls:[],usage:{}});
    await app.sessions.chat(session,outside,() => {});
    const id = await putAtWhaleTurn(host,session,scenario);
    const initial = (await json(api+'?id='+id)).match.view;
    const decisions = [];
    let reads = 0, requests = 0, firstChars = 0, chars = 0, interrupted = false;
    app.llm.chat = async ({messages, tools = []}) => {
      assert.ok(++requests <= 12,'模型调用超过本用例的上限');
      const size = JSON.stringify({messages,tools}).length;
      if (requests === 1) firstChars = size;
      chars += size;
      const data = readModelTable(messages);
      if (!data) {
        reads++;
        return requestModelTable();
      }
      const supplied = messages.at(-1).role !== 'tool';
      if (supplied) {
        const offered = tools.map(tool => tool.function.name);
        assert.ok(offered.includes('games_table_now'),'仍可补读完整地图或更早的对话');
        assert.ok(!offered.includes('games_view_frame'),'商街无需图像工具');
      }
      const text = JSON.stringify(messages);
      assert.ok(text.includes(outside), '全量档保留日常对话');
      assert.equal(data.game,'鲸湾商街');
      assert.ok(data.events.some(event => event.text === atTable));
      const phase = data.view.phase, heard = data.events.some(event => event.text === interruption);
      const planned = data.turnPlanSpec != null;
      decisions.push({phase,heard,planned,supplied});
      let answer;
      if (phase === 'roll') {
        answer = {action:'roll'};
        if (scenario !== 'unplanned' && planned && !heard) {
          answer.plan = scenario === 'over-budget' ? {...plan,maxPrice:84} : plan;
        }
        if (scenario === 'interrupt' && !interrupted) {
          interrupted = true;
          await json(api,{op:'chat',id,text:interruption,requestId:randomUUID()});
        }
      } else if (phase === 'route') {
        const points = data.view.岔路落点;
        assert.deepEqual(points ? [points.沿街,points.捷径] : [data.view.routeChoice.streetTo,data.view.routeChoice.shortcutTo],
          [7,15], '两条路线的落点均可供决策');
        answer = {action:'street'};
      } else if (phase === 'buyout') {
        if (data.viewIsSummary) {
          const offer = data.view.当前交易;
          assert.equal(offer.店,'水手面包房');
          assert.equal(offer.业主,'0号玩家');
          assert.equal(offer.租金已结清,true);
          assert.equal(offer.现价,170);
          assert.equal(offer.交易后余额,134);
          assert.equal(data.view.本席现金,304);
          assert.equal(data.view.地图,undefined);
        } else {
          const {name,owner,level,rent,buyoutPrice} = data.view.board[5];
          assert.deepEqual([name,owner,level,rent,buyoutPrice],['水手面包房',0,1,16,170]);
          assert.equal(data.view.players[1].cash,304);
        }
        answer = {action:'buyout'};
      } else if (phase === 'buy') {
        if (scenario !== 'junction') {
          assert.equal(data.viewIsSummary ? data.view.当前交易.现价 : data.view.board[5].price,85);
          if (data.viewIsSummary) assert.equal(data.view.当前交易.交易后余额,235);
        }
        answer = {action:heard || ['junction','over-budget'].includes(scenario) ? 'pass' : 'buy'};
      }
      else assert.fail('意外决策阶段 ' + phase);
      assert.ok(data.view.actions.some(choice => choice.id === answer.action));
      return reply(answer);
    };

    const match = await resumeAndRead(json,id);
    const moves = match.moves.filter(move => move.seat === 1);
    const targets = {
      planned:['roll','buy'], unplanned:['roll','buy'], rival:['roll','buyout'],
      interrupt:['roll','pass'], 'over-budget':['roll','pass'], junction:['roll','street','pass'],
    };
    checkMoves(moves,initial,targets[scenario]);
    assert.equal(match.events.filter(event => event.kind === 'action').length,moves.length);
    const land = moves[0].view;
    if (scenario !== 'junction') {
      assert.equal(land.players[1].position,5);
      assert.deepEqual(land.dice,[4,1]);
    }
    const final = match.view;
    if (scenario === 'planned' || scenario === 'unplanned') {
      assert.equal(land.board[5].owner,null);
      assert.equal(final.board[5].owner,1);
      assert.equal(final.players[1].cash,235);
    } else if (scenario === 'interrupt' || scenario === 'over-budget') {
      assert.ok(decisions.some(row => row.phase === 'buy' && (scenario === 'over-budget' || row.heard)),
        '到店重新决定，并读到在途插话');
      assert.equal(final.board[5].owner,null);
      assert.equal(final.players[1].cash,320);
    } else if (scenario === 'rival') {
      assert.ok(decisions.some(row => row.phase === 'buyout'),'鲸鲸实际看到收购局面');
      assert.equal(land.board[5].owner,0);
      assert.equal(final.board[5].owner,1);
      assert.equal(final.players[1].cash,134);
      assert.equal(final.players[0].cash,506);
    } else {
      assert.deepEqual(decisions.map(row => row.phase),['roll','route','buy']);
      assert.equal(final.board[7].owner,null);
    }
    const inline = reads === 0, canPlan = decisions[0]?.planned;
    const expectedData = process.env.WHALELIFE_EXPECT_TASK_DATA;
    if (expectedData !== undefined) {
      assert.ok(['true','false'].includes(expectedData));
      assert.ok(decisions.every(row => row.supplied === (expectedData === 'true')),
        '每次普通决策的首笔是否携带棋盘应和指定组合一致');
    }
    if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS === '1') {
      assert.ok(inline && canPlan,'联调必须使用支持首包棋盘和计划的宿主、父插件和商街发行包');
    }
    if (scenario === 'planned') {
      assert.deepEqual(decisions.map(row => row.phase),canPlan ? ['roll'] : ['roll','buy']);
    }
    if (scenario === 'planned' && canPlan) {
      assert.equal(moves[1].automatic,'plan');
      assert.equal(moves[1].planFromSeq,moves[0].seq);
      assert.equal(match.events.find(event => event.seq === moves[1].seq).planFromSeq,moves[0].seq);
    } else {
      assert.ok(moves.every(move => move.automatic !== 'plan'),'每一步应来自鲸鲸当时的选择');
    }
    if (scenario === 'unplanned') assert.deepEqual(decisions.map(row => row.phase),['roll','buy']);
    assert.equal(reads,decisions.filter(row => !row.supplied).length);
    assert.equal(requests,decisions.length + reads);
    let ordinary = '';
    app.llm.chat = async ({messages}) => {
      ordinary = JSON.stringify(messages);
      return {text:'好。',toolCalls:[],usage:{}};
    };
    await app.sessions.chat(session,'继续刚才的话。',() => {});
    assert.ok(ordinary.includes(outside));
    assert.ok(!ordinary.includes(atTable),'桌面材料留在游戏任务中');
    assert.ok(!ordinary.includes('buy-empty'),'条件计划没有写回日常会话');
    result = {requests, firstChars, chars, inline, canPlan, final};
  });
  return result;
}

test('同一盘面分别授权买店和逐步决定，对比真实请求与结算', {timeout:90000}, async t => {
  const planned = await play('planned'), unplanned = await play('unplanned');
  assert.deepEqual(planned.final,unplanned.final,'相同的决定应产生相同的最终棋面和移动轨迹');
  if (planned.canPlan) {
    assert.ok(planned.requests < unplanned.requests);
    assert.ok(planned.chars < unplanned.chars);
  }
  t.diagnostic('授权购买/逐步决定的请求数 '+planned.requests+'/'+unplanned.requests+
    '，首笔输入字符数 '+planned.firstChars+'/'+unplanned.firstChars+
    '，累计 messages 与 tools 序列化字符数 '+planned.chars+'/'+unplanned.chars+'。');
});

test('原桌原盘面再次询问时，鲸鲸可以作出不同选择', {timeout:45000}, () =>
  withIsolatedHost(async host => {
    const {app,json,root} = host, session = await app.sessions.current();
    const id = await putAtWhaleTurn(host,session,'at-shop');
    const path = join(root,'plugins/games/data/matches',id+'.json');
    const snapshot = await readFile(path);
    const boards = [];
    for (const action of ['buy','pass']) {
      // Restore the same isolated save without restarting the model, host, or plugins.
      if (action === 'pass') await writeFile(path,snapshot);
      app.llm.chat = async ({messages}) => {
        const table = readModelTable(messages);
        if (!table) return requestModelTable();
        assert.equal(table.view.phase,'buy');
        boards.push(table);
        return reply({action});
      };
      const match = await resumeAndRead(json,id);
      checkMoves(match.moves,JSON.parse(snapshot).view,[action]);
      assert.equal(match.view.board[5].owner,action === 'buy' ? 1 : null);
    }
    assert.equal(boards.length,2,'两次询问都到达模型');
    assert.deepEqual(boards[0],boards[1],'同一个桌面材料也不能复用之前的决定');
  }));

test('交易首读保留可选动作、当前桌聊和早先待答发言，完整盘面仍可补读', {timeout:45000}, () =>
  withIsolatedHost(async host => {
    const {app,json} = host;
    const id = await putAtWhaleTurn(host,await app.sessions.current(),'at-shop-with-chat');
    const before = (await json(api+'?id='+id)).match.view;
    let sawSummary = false, sawFullBoard = false;
    app.llm.chat = async ({messages}) => {
      if (messages.at(-1)?.role === 'tool') {
        const {result} = JSON.parse(messages.at(-1).content);
        if (result?.view && !result.mode) {
          assert.deepEqual(result.view,before);
          sawFullBoard = true;
          return reply({action:'pass@5'});
        }
      }
      const table = readModelTable(messages);
      if (!table) return requestModelTable();
      assert.equal(table.view.phase,'buy');
      assert.deepEqual(table.view.actions,before.actions);
      if (table.actionEventFields) {
        const wire = readModelTable(messages,{raw:true});
        assert.ok(wire.events.some(Array.isArray));
        assert.ok(wire.events.some(e => e.kind === 'chat' && e.text === interruption && e.seat === 0));
      }
      assert.ok(table.events.some(e => e.kind === 'chat' && e.text === interruption && e.seat === 0));
      if (!table.viewIsSummary) return reply({action:'pass@5'});
      sawSummary = true;
      assert.equal(table.view.地图,undefined);
      assert.equal(table.view.当前交易.店,'水手面包房');
      assert.ok(table.unansweredChat.some(e => e.kind === 'chat' && e.text === atTable && e.seat === 0));
      return {text:'',usage:{},toolCalls:[{id:randomUUID(),name:'games_table_now',arguments:'{"fullView":true}'}]};
    };
    const result = await resumeAndRead(json,id);
    assert.equal(sawFullBoard,sawSummary);
    if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS === '1') assert.ok(sawSummary);
    assert.equal(result.view.players[1].purchaseTarget,5);
    assert.equal(result.view.board[5].owner,null);
    assert.equal(result.view.players[1].cash,320);
  }));

test('同桌同盘面附带落点和风险，鲸鲸既可保留遥控骰也可用它走五格', {timeout:45000}, () =>
  withIsolatedHost(async host => {
    const {app,json,root} = host;
    const id = await putAtWhaleTurn(host,await app.sessions.current(),'planned');
    const path = join(root,'plugins/games/data/matches',id+'.json');
    const snapshot = await readFile(path);
    const initial = JSON.parse(snapshot).view;
    assert.equal(initial.骰面速查.逐步落点.length,12,'完整盘面保留普通骰全部落点');
    const rolls = [];
    for (const action of ['roll','use-compass-5','use-compass-5@5']) {
      if (action !== 'roll') await writeFile(path,snapshot);
      let requests = 0;
      app.llm.chat = async ({messages}) => {
        requests++;
        const table = readModelTable(messages);
        if (!table) return requestModelTable();
        if (table.view.phase === 'buy') return reply({action:'buy'});
        assert.equal(table.view.phase,'roll');
        assert.deepEqual(table.view.actions.map(choice => choice.id),initial.actions.map(choice => choice.id));
        const preview = table.view.骰面速查;
        assert.ok(preview,'风险摘要已经送达作决定的模型');
        assert.equal(preview.遥控落点.length,6);
        assert.match(preview.遥控落点[4],/^5 落地余320 可开85→余235/u);
        assert.equal(preview.普通平均净现金.length,2);
        assert.ok(Number.isFinite(preview.普通最高实付租));
        rolls.push({preview,actions:table.view.actions});
        return reply({action,plan});
      };
      const match = await resumeAndRead(json,id);
      checkMoves(match.moves,initial,[action,'buy']);
      assert.deepEqual(match.moves[0].view.dice,action === 'roll' ? [4,1] : [5]);
      assert.equal(match.view.players[1].inventory.compass,action === 'roll' ? 1 : 0);
      assert.equal(match.view.board[5].owner,1);
      assert.equal(match.view.players[1].cash,235);
      assert.equal(match.view.players[1].purchaseTarget,undefined);
      if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS === '1') assert.equal(requests,1);
    }
    assert.equal(rolls.length,3);
    assert.deepEqual(rolls[0],rolls[1]);
    assert.deepEqual(rolls[0],rolls[2]);
  }));

test('鲸鲸随掷骰记下购地心愿，重载后可改目标、取消或在店前改主意', {timeout:90000}, () =>
  withIsolatedHost(async host => {
    const {app,json,root} = host, session = await app.sessions.current();
    const id = await putAtWhaleTurn(host,session,'wish');
    const path = join(root,'plugins/games/data/matches',id+'.json');
    const responses = [], decisions = [];
    let calls = 0, groupedReplies = 0;
    app.llm.chat = async ({messages}) => {
      calls++;
      const table = readModelTable(messages);
      if (!table) return requestModelTable();
      const decide = responses.shift();
      assert.ok(decide,'记住目标不应增加一次模型决策');
      decisions.push(table.view.phase);
      const answer = decide(table);
      assert.ok(table.view.actions.some(option => option.id === answer.action),answer.action+' 应为合法行动');
      if (table.view.actionOptions && answer.action.includes('@')) {
        const [base,value] = answer.action.split('@');
        assert.ok(table.view.actionOptions.allowed.some(([id,values]) => id === base && values.includes(value)));
        groupedReplies++;
        return reply({...answer,action:base,actionOption:value});
      }
      return reply(answer);
    };
    responses.push(table => {
      assert.equal(table.view.购地心愿?.格,undefined);
      return {action:'roll@13',say:'我想开海图书局。'};
    }, table => {
      assert.equal(table.view.phase,'buy');
      return {action:'pass'};
    });
    const first = await resumeAndRead(json,id);
    assert.deepEqual(decisions,['roll','buy']);
    assert.equal(first.moves[0].view.players[1].purchaseTarget,13);
    assert.equal(first.view.board[5].owner,null);
    assert.ok(first.events.some(event => event.kind === 'chat' && event.seat === 1 && event.text === '我想开海图书局。'));
    assert.equal(first.view.players[0].purchaseTarget,undefined);
    const saved = await readFile(path);
    assert.equal(JSON.parse(saved).state.players[1].purchaseTarget,13,'心愿和棋局一起持久化');

    // The human can buy the whale's target before its next turn.
    for (const branch of ['买','留着以后买','取消']) {
      if (branch !== '买') await writeFile(path,saved);
      await app.runtime.action('games','reload');
      const baseMove = first.moves.length;
      responses.push(table => {
        assert.equal(table.view.phase,'roll');
        const target = table.viewIsSummary ? table.view.购地心愿?.格 : table.view.players[1].purchaseTarget;
        assert.equal(target,13,'下一轮仍看到自己上一轮选的店');
        if (table.viewIsSummary) {
          const goal = table.view.购地心愿;
          if (branch === '留着以后买') {
            assert.equal(goal.收购价,190);
            assert.deepEqual(goal.走法,[{路线:'直达',落地余:302,买后余:112,普通点数:[8]}],'新业主收租后才可出价');
          } else {
            assert.equal(goal.开店价,95);
            assert.deepEqual(goal.走法,[{路线:'直达',落地余:320,买后余:225,普通点数:[8]}]);
          }
        }
        return {action:branch === '取消' ? 'roll@clear' : 'use-compass-2@7'};
      });
      if (branch !== '取消') responses.push(table => {
        assert.equal(table.view.phase,'buy');
        if (table.viewIsSummary) {
          assert.equal(table.view.购地心愿.已到店,true);
          assert.equal(table.view.购地心愿.买后余,240);
        }
        return {action:branch === '买' ? 'buy' : 'pass'};
      });
      // In the clear branch this save's ordinary dice reach the public pier shelter (tile 15).
      for (const action of ['use-compass-1',branch === '留着以后买' ? 'buy' : 'pass']) {
        const {match} = await json(api+'?id='+id);
        assert.equal(match.view.current,0);
        assert.ok(!match.view.actions.some(option => option.id.includes('@')),'普通玩家的操作不混入鲸鲸的目标');
        await json(api,{op:'action',id,version:match.version,action});
      }
      await waitForIdle(json);
      const {match} = await json(api+'?id='+id);
      const moves = match.moves.slice(baseMove).filter(move => move.seat === 1);
      checkMoves(moves.slice(0,1),match.moves[baseMove + 1].view,[branch === '取消' ? 'roll@clear' : 'use-compass-2@7']);
      assert.equal(moves[0].view.players[1].purchaseTarget,branch === '取消' ? undefined : 7);
      assert.equal(match.view.players[1].purchaseTarget,branch === '留着以后买' ? 7 : undefined);
      if (branch !== '取消') {
        assert.equal(moves[0].view.board[7].owner,null,'想要这间店仍需实际确认买下');
        assert.equal(moves[1].automatic,undefined);
        assert.equal(match.view.board[7].owner,branch === '买' ? 1 : null);
      }
      assert.equal(responses.length,0);
    }
    const other = await putAtWhaleTurn(host,session,'planned');
    responses.push(table => {
      assert.equal(table.view.购地心愿?.格,undefined,'同会话另一桌不继承心愿');
      return {action:'roll',say:'这局的鱼丸摊也有意思。'};
    }, () => ({action:'pass'}));
    const separate = await resumeAndRead(json,other);
    assert.equal(separate.view.players[1].purchaseTarget,undefined,'单纯桌聊不会替鲸鲸设目标');
    assert.equal(responses.length,0);
    if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS === '1') assert.equal(calls,decisions.length);
    if (process.env.WHALELIFE_EXPECT_GROUPED_ACTIONS === '1') assert.ok(groupedReplies > 0);
  }));

test('遥控可预选渡船，保留分步选路，新发言和普通骰仍在岔口询问', {timeout:90000}, () =>
  withIsolatedHost(async host => {
    const {app,json,root} = host;
    const id = await putAtWhaleTurn(host,await app.sessions.current(),'compass-fork');
    const path = join(root,'plugins/games/data/matches',id+'.json');
    const snapshot = await readFile(path), initial = JSON.parse(snapshot).view;
    const request = '到了岔口请沿街走。';
    const landings = [];
    for (const scenario of ['预选渡船','带心愿预选渡船','到岔口选渡船','到岔口选沿街','被插话','普通骰']) {
      if (scenario !== '预选渡船') await writeFile(path,snapshot);
      let diceAction = 'use-compass-4';
      if (scenario === '普通骰') diceAction = 'roll@13';
      if (scenario === '带心愿预选渡船') diceAction = 'use-compass-4@10';
      const deferred = scenario.startsWith('到岔口');
      const freshRoute = ['到岔口选沿街','被插话','普通骰'].includes(scenario) ? 'street' : 'ferry';
      const phases = [];
      let offered, posted = false;
      app.llm.chat = async ({messages}) => {
        const table = readModelTable(messages);
        if (!table) return requestModelTable();
        const phase = table.view.phase;
        phases.push(phase);
        if (phase === 'roll') {
          offered = table.turnPlanSpec?.compassRoute;
          if (offered) assert.deepEqual(offered.steps,[1,2,3,4,5,6]);
          if (scenario === '被插话' && !posted) {
            posted = true;
            await json(api,{op:'chat',id,text:request,requestId:randomUUID()});
          }
          return reply({action:diceAction,...(!deferred && {plan:{kind:'compass-route',route:'ferry'}})});
        }
        if (phase === 'route') {
          if (scenario === '被插话') assert.ok(table.events.some(e => e.text === request));
          return reply({action:freshRoute});
        }
        assert.ok(['market','buy'].includes(phase));
        return reply({action:'pass'});
      };
      const match = await resumeAndRead(json,id);
      if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS === '1') assert.ok(offered,'当前父插件应提供遥控选路计划');
      const planned = Boolean(offered && ['预选渡船','带心愿预选渡船'].includes(scenario));
      const route = planned ? 'ferry' : freshRoute;
      checkMoves(match.moves,initial,[diceAction,route,'pass']);
      assert.deepEqual(phases,['roll',...(planned ? [] : ['route']),route === 'ferry' ? 'market' : 'buy']);
      const [roll, fork, transaction] = match.moves;
      assert.equal(fork.automatic,planned ? 'plan' : undefined);
      if (planned) {
        assert.equal(fork.planFromSeq,roll.seq);
        assert.equal(match.events.find(e => e.seq === fork.seq).planFromSeq,roll.seq);
      }
      assert.equal(transaction.automatic,undefined,'补骰或买店仍要另外决定');
      if (scenario === '带心愿预选渡船') assert.equal(fork.view.players[1].purchaseTarget,10);
      else if (route === 'ferry') landings.push(fork.view);
    }
    assert.equal(landings.length,2);
    assert.deepEqual(landings[0],landings[1],'提前和分步选择同一渡船有相同落点、收支和道具数量');
  }));

test('Web 切换人格后，原桌保留受邀人格的模型，未绑人格的旧桌跟随当前邀请', {timeout:60000}, () =>
  withIsolatedHost(async host => {
    const {app,json,root} = host, session = await app.sessions.current();
    const invited = '受邀人格夹具：我在海边读潮汐。', observer = '旁观人格夹具：我在山上数松树。';
    await writeFile(join(root,'fixture.md'),invited);
    const settings = await json('/api/model-config');
    const first = {...settings.models[0],name:'海边模型'};
    const second = {...first,id:'observer-model',name:'山上模型',model:'mock-observer'};
    const configured = await json('/api/model-config',{
      revision:settings.revision, providers:settings.providers, models:[first,second],
      bindings:settings.bindings, personaModels:Object.fromEntries(settings.personas.map(row => [row.id,row.model])),
    });
    const created = await json('/api/persona/config',{
      configRevision:configured.revision, name:'山上旁观者', model:second.id, prompt:observer, activate:false,
    });
    let expected = invited, expectedModel = 'mock', ordinary = false;
    const seen = [];
    app.llm.chat = async ({provider,messages}) => {
      const system = messages[0].content;
      assert.ok(system.includes(expected));
      assert.ok(!system.includes(expected === invited ? observer : invited));
      assert.equal(provider.model,expectedModel,'实际发往该人格选择的模型');
      if (ordinary) {
        seen.push('普通会话');
        return {text:'我在山上。',toolCalls:[],usage:{}};
      }
      const board = readModelTable(messages);
      if (!board) return requestModelTable();
      assert.equal(board.game,'鲸湾商街');
      seen.push(board.mode);
      return reply(board.mode === 'chat' ? {say:'看见了。'} : {action:'pass'});
    };
    const {id} = await json(api,{op:'start',gameId,seating:{inviteWhale:true,botCount:0}});
    async function tableChat(text) {
      await json(api,{op:'chat',id,requestId:randomUUID(),text});
      await waitForIdle(json);
    }
    await tableChat('坐下来聊聊吧。');
    await json('/api/persona/config',{...created.persona,configRevision:created.config.revision,activate:true});
    assert.equal((await json('/api/status')).personaName,'山上旁观者');
    await app.runtime.action('games','reload');
    await tableChat('我们继续聊。');
    ordinary = true;
    expected = observer;
    expectedModel = second.model;
    await app.sessions.chat(session,'现在谁在普通会话？',() => {});
    ordinary = false;
    const oldId = await putAtWhaleTurn(host,session,'at-shop');
    const path = join(root,'plugins/games/data/matches',oldId+'.json');
    assert.equal(JSON.parse(await readFile(path)).personaId,undefined);
    await resumeAndRead(json,oldId);
    assert.equal(JSON.parse(await readFile(path)).personaId,created.persona.id);
    assert.deepEqual(seen,['chat','chat','普通会话','turn']);
  }));

test('鲸鲸的背包空时直接掷骰，抵达空铺仍然由鲸鲸出价', {timeout:45000}, () =>
  withIsolatedHost(async host => {
    const {app,json} = host;
    const id = await putAtWhaleTurn(host,await app.sessions.current(),'empty-bag');
    const phases = [];
    app.llm.chat = async ({messages}) => {
      const board = readModelTable(messages);
      if (!board) return requestModelTable();
      phases.push(board.view.phase);
      return reply({action:board.view.phase === 'roll' ? 'roll' : 'buy'});
    };
    const match = await resumeAndRead(json,id);
    if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS === '1') {
      assert.deepEqual(phases,['buy']);
      assert.equal(match.moves[0].automatic,'forced');
    }
    assert.equal(match.view.board[5].owner,1);
    assert.equal(match.view.players[1].cash,235);
  }));

for (const [name, cash, unread] of [
  ['事件只可领奖且没有新桌聊，领取款项不调用模型', 7, false],
  ['事件只可领奖但有待答桌聊，鲸鲸可以领奖并接话', 7, true],
  ['事件支出正好等于现金，领取和接受仍由鲸鲸选', 8, false],
]) {
  test(name, {timeout:45000}, () => withIsolatedHost(async host => {
    const {app,json} = host;
    const id = await putAtWhaleTurn(host,await app.sessions.current(),'radio',{cash,unread});
    const initial = (await json(api+'?id='+id)).match.view;
    const choices = cash < 8 ? ['collect'] : ['collect','accept'];
    assert.deepEqual(initial.actions.map(a => a.id),choices);
    assert.equal(initial.actions.some(a => a.forced),cash < 8);
    const action = cash < 8 ? 'collect' : 'accept';
    const said = '听见啦，我领了播音酬金。';
    let requests = 0, decisions = 0, farewells = 0;
    app.llm.chat = async ({messages}) => {
      requests++;
      const board = readModelTable(messages);
      if (!board) return requestModelTable();
      if (board.结果) {
        farewells++;
        return {text:'贝币花光啦，下次见。',usage:{},toolCalls:[]};
      }
      if (board.view.phase === 'farewell') {
        farewells++;
        assert.deepEqual(board.view.actions.map(a => a.id),['farewell']);
        return reply({action:'farewell',say:'贝币花光啦，下次见。'});
      }
      decisions++;
      assert.equal(board.view.phase,'event');
      assert.deepEqual(board.view.actions.map(a => a.id),choices);
      if (unread) assert.ok(board.events.some(e => e.kind === 'chat' && e.seat === 0 && e.text === atTable));
      return reply({action,...(unread && {say:said})});
    };
    const match = await resumeAndRead(json,id);
    const eliminated = action === 'accept';
    checkMoves(match.moves,initial,eliminated ? [action,'farewell'] : [action]);
    assert.equal(farewells,eliminated ? 1 : 0);
    assert.equal(match.view.players[1].cash,action === 'collect' ? cash + 22 : 0);
    assert.equal(match.view.players[1].eliminated,action === 'accept');
    assert.equal(match.events.some(e => e.kind === 'chat' && e.seat === 1 && e.text === said),unread);
    if (cash === 8 || unread) {
      assert.equal(decisions,1);
      assert.notEqual(match.moves[0].automatic,'forced');
    } else if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS !== '0') {
      assert.equal(requests,0);
      assert.equal(match.moves[0].automatic,'forced');
    }
  }));
}

for (const [scenario,name] of [['junction','岔路'],['rival','对手的店'],['interrupt','玩家在途插话'],['over-budget','超出鲸鲸自己定的开价']]) {
  test(name+'需要新局面和鲸鲸的下一次决定',{timeout:45000},() => play(scenario));
}
