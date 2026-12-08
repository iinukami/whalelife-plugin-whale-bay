/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {newGame,view} from '../src/engine.mjs';
import {api,gameId,withIsolatedHost} from './isolated-host.mjs';
import {readModelTable,requestModelTable} from './model-table.mjs';

const persona = '人格夹具：遇到潮声就想吹口哨。';
const outside = '桌外夹具：周末去找黄铜纽扣。';
const line = '这一站就到这儿啦，给守到最后的店主摇个铃！';
const answer = value => ({text:JSON.stringify(value),toolCalls:[],usage:{}});
const atTable = (json, id) => json(api+'?id='+id).then(result=>result.match);
const whaleTalk = match => match.events.filter(e=>e.kind==='chat' && match.roles[e.seat]==='whale').map(e=>e.text);

async function idle(json) {
  for (let i=0; i<350; i++) {
    const state = await json(api);
    if (!state.busy) return state;
    await delay(35);
  }
  assert.fail('等待离场发言超时');
}

// The platform opens and owns the table. Replace only this isolated fixture's
// initial board so the next real action hits the exact boundary under test.
async function openAt(host,state) {
  const {json,root,app} = host;
  const seating = {inviteWhale:state.players.some(p=>p.role==='whale'), botCount:state.players.filter(p=>p.role==='bot').length};
  const {id} = await json(api,{op:'start',gameId,seating});
  await idle(json);
  const path = join(root,'plugins/games/data/matches',id+'.json');
  const record = JSON.parse(await readFile(path,'utf8'));
  record.state = state;
  record.view = view(state);
  record.moves[0].view = record.view;
  await writeFile(path,JSON.stringify(record));
  await app.runtime.action('games','reload');
  return (await json(api)).active;
}

function observeModel(app, respond) {
  const decisions = [];
  let calls = 0;
  app.llm.chat = async ({messages}) => {
    assert.ok(++calls<=18,'离场反应没有重复调度的理由');
    const data = readModelTable(messages);
    if (!data) return requestModelTable();
    decisions.push(data);
    return answer(await respond(data,JSON.stringify(messages)));
  };
  return {decisions,requests:()=>calls};
}

for (const inputMode of ['full','table']) {
  test('真实桌聊记录一次收场发言，沿用受邀人格和开桌输入档位 · '+inputMode,{timeout:60000},t=>
    withIsolatedHost(async host=>{
      const {app,root,json} = host;
      const catalog = await json('/plugins/games/catalog');
      if (inputMode==='table' && !catalog.inputContext?.tableAvailable) {
        assert.notEqual(process.env.WHALELIFE_EXPECT_TABLE_CONTEXT,'1');
        t.skip('此宿主和父插件未提供仅本桌上下文'); return;
      }
      await writeFile(join(root,'fixture.md'),persona);
      app.llm.chat = async ()=>answer('好。');
      await app.sessions.chat(await app.sessions.current(),outside,()=>{});
      await json(api,{op:'settings',keepReflection:false,...(catalog.inputContext && {inputContextMode:inputMode})});
      const before = newGame({inviteWhale:true,botCount:1},4);
      if (inputMode==='full') {
        before.round=18;
        before.current=2;
        before.phase='buy';
        before.players[2].position=1;
      }
      const original = await openAt(host,before);
      const observed = observeModel(app,(data,messages)=>{
        assert.equal(data.mode,'turn');
        assert.deepEqual(data.view.actions.map(a=>a.id),['farewell']);
        assert.equal(data.seat,1);
        assert.ok(messages.includes(persona));
        assert.equal(messages.includes(outside),inputMode==='full');
        assert.match(JSON.stringify(data.view),/say/i,'商街提供真实发言的提示');
        assert.match(data.view.本席结果,inputMode==='table' ? /提前收桌.*未判定胜负/ : /获胜/);
        assert.equal(data.view.地图,undefined,'收场用量不必携带整张24格地图');
        return {action:'farewell',say:line};
      });
      if (inputMode==='table') await json(api,{op:'settings',inputContextMode:'full'});
      await json(api,inputMode==='full' ? {op:'retry',id:original.id}
        : {op:'action',id:original.id,version:original.version,action:'end-season'});
      const run = await idle(json);
      assert.ok(!run.error,run.error);
      const saved = await atTable(json,original.id);
      assert.equal(saved.finished,true);
      assert.equal(saved.view.endReason,inputMode==='table'?'restart':undefined);
      assert.deepEqual(whaleTalk(saved),[line]);
      assert.equal(saved.events.filter(e=>e.kind==='chat').length,1,'无需代人发提问');
      assert.equal(saved.moves.filter(m=>m.actionId==='farewell').length,1);
      assert.equal(observed.decisions.length,1);
      if (process.env.WHALELIFE_EXPECT_DIRECT_TURNS==='1') assert.equal(observed.requests(),1);
      const count=observed.requests();
      await app.runtime.action('games','reload');
      assert.deepEqual((await atTable(json,saved.id)).events,saved.events);
      assert.equal((await host.request(api,{op:'retry',id:saved.id})).status,400);
      assert.equal(observed.requests(),count,'终盘读回、插件重载和误点重试都不补说');
    }));
}

test('真人破产与终盘同一步，仅留一次告别；失败后可从同一结果重试',{timeout:60000},()=>
  withIsolatedHost(async host=>{
    const {json,app} = host;
    await json(api,{op:'settings',keepReflection:false});
    const before = newGame({inviteWhale:true,botCount:0},3);
    before.phase='buy';
    before.players[0].position=1;
    before.players[0].cash=55;
    const original = await openAt(host,before);
    let valid = false;
    const observed = observeModel(app,data=>{
      assert.deepEqual(data.view.actions.map(a=>a.id),['farewell']);
      assert.deepEqual(data.view.本步出局席,[0]);
      assert.match(data.view.本席结果,/本席获胜/);
      return valid ? {action:'farewell',say:line} : {action:'无效的测试动作'};
    });
    await json(api,{op:'action',id:original.id,version:original.version,action:'buy'});
    const first = await idle(json);
    assert.ok(first.error,'不合法的回答应留在原桌等待重试');
    const pending = await atTable(json,original.id);
    assert.equal(pending.view.players[0].eliminated,true);
    assert.equal(pending.view.players[0].cash,0);
    assert.equal(pending.finished,false);
    assert.deepEqual(whaleTalk(pending),[]);
    assert.equal(observed.decisions.length,1);
    const countBeforeReload=observed.requests();
    await app.runtime.action('games','reload');
    assert.deepEqual((await atTable(json,pending.id)).events,pending.events);
    assert.equal(observed.requests(),countBeforeReload);
    valid=true;
    await json(api,{op:'retry',id:pending.id});
    const second = await idle(json);
    assert.ok(!second.error,second.error);
    const saved = await atTable(json,original.id);
    assert.ok(saved.finished);
    assert.deepEqual(saved.view.players,pending.view.players);
    assert.deepEqual(saved.view.board,pending.view.board);
    assert.equal(saved.moves.filter(m=>m.actionId==='buy').length,1,'重试不会再次购铺扣钱');
    assert.equal(saved.moves.filter(m=>m.actionId==='farewell').length,1);
    assert.deepEqual(whaleTalk(saved),[line]);
    assert.equal(observed.decisions.length,2);
    assert.deepEqual(observed.decisions[0].view,observed.decisions[1].view,'重试仍面对原本那笔结果');
  }));

test('鲸鲸先出局时可以只确认不发言，恢复其他店主的行动',{timeout:60000},()=>
  withIsolatedHost(async host=>{
    const {app,json} = host;
    await json(api,{op:'settings',keepReflection:false});
    const before = newGame({inviteWhale:true,botCount:1},6);
    before.current=1;
    before.players[1].cash=2;
    before.players[1].inventory.compass=0;
    before.shops[5]={owner:2,level:1};
    const original = await openAt(host,before);
    const observed = observeModel(app,data=>{
      const [choice] = data.view.actions;
      assert.ok(['roll','farewell'].includes(choice.id));
      return {action:choice.id};
    });
    await json(api,{op:'retry',id:original.id});
    const run = await idle(json);
    assert.ok(!run.error,run.error);
    const saved = await atTable(json,original.id);
    assert.equal(saved.view.players[1].eliminated,true);
    assert.equal(saved.finished,false);
    assert.equal(saved.view.current,0,'其余玩家可接着走棋');
    assert.equal(saved.moves.filter(m=>m.actionId==='farewell').length,1);
    assert.equal(observed.decisions.filter(d=>d.view.actions[0].id==='farewell').length,1);
    assert.deepEqual(whaleTalk(saved),[],'没有 say 就不冒写角色台词');
    await json(api,{op:'action',id:saved.id,version:saved.version,action:'end-season'});
    assert.equal((await idle(json)).active.finished,true);
    assert.equal(observed.decisions.filter(d=>d.view.actions[0].id==='farewell').length,2,'终盘是独立于早先淘汰的新结果');
  }));

test('真人先出局，鲸鲸会在原桌安慰，然后继续到最后收场',{timeout:60000},()=>
  withIsolatedHost(async host=>{
    const {app,json} = host;
    await json(api,{op:'settings',keepReflection:false});
    const before = newGame({inviteWhale:true,botCount:1,roundLimit:1},6);
    before.phase='buy';
    before.players[0].position=1;
    before.players[0].cash=55;
    before.players[1].inventory.compass=0;
    const original = await openAt(host,before);
    const condolence = '给你留把椅子，一起看最后这圈吧。';
    const observed = observeModel(app,data=>{
      const options = data.view.actions.map(a=>a.id);
      if (options.includes('farewell')) {
        return {action:'farewell',say:data.view.本步出局席.includes(0) ? condolence : line};
      }
      return {action:['roll','pass','street','collect'].find(id=>options.includes(id)) ?? options[0]};
    });
    await json(api,{op:'action',id:original.id,version:original.version,action:'buy'});
    const run=await idle(json);
    assert.ok(!run.error,run.error);
    const saved=await atTable(json,original.id);
    assert.ok(saved.finished);
    const reactions = observed.decisions.filter(d=>d.view.phase==='farewell');
    assert.equal(reactions.length,2);
    assert.deepEqual(reactions[0].view.本步出局席,[0]);
    assert.match(reactions[0].view.本席结果,/玩家出局.*继续/);
    assert.deepEqual(whaleTalk(saved),[condolence,line]);
    assert.equal(saved.moves.filter(m=>m.actionId==='farewell').length,2);
  }));
