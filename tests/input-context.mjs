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
import { api, gameId, withIsolatedHost } from './isolated-host.mjs';
import { readModelTable, requestModelTable } from './model-table.mjs';

const persona = '人格夹具：用钟声形容码头的天气。';
const conversation = '普通会话夹具：周二要给草帽缝一枚蓝纽扣。';
const fact = '宿主记忆夹具：花房靠窗的椅子是绿色的。';
const tableChat = '桌聊夹具：这轮我们沿街走。';
const answer = '好，我在下家店等你。';
const start = {op:'start', gameId, seating:{inviteWhale:true, botCount:0}};

async function settled(json) {
  for (let attempt = 0; attempt < 250; attempt++) {
    const {active, busy, error} = await json(api);
    assert.ok(!error, error);
    if (!busy) return active;
    await delay(30);
  }
  assert.fail('受邀席位未完成游戏任务');
}

for (const mode of ['full','table']) {
  test('商街实际模型输入 · ' + (mode === 'full' ? '默认全量' : '仅本桌'), {timeout:60000}, t =>
    withIsolatedHost(async ({app, root, json}) => {
      const catalog = await json('/plugins/games/catalog');
      const supportsTable = catalog.inputContext?.tableAvailable === true;
      if (mode === 'table' && !supportsTable) {
        assert.notEqual(process.env.WHALELIFE_EXPECT_TABLE_CONTEXT,'1','正式联调需要实际支持仅本桌的父插件和宿主');
        t.skip('此父插件和宿主组合只提供全量会话输入');
        return;
      }
      if (catalog.inputContext) assert.equal(catalog.settings.inputContextMode,'full');
      const post = command => json(api, command);
      const session = await app.sessions.current();
      await writeFile(join(root,'fixture.md'),persona);
      await app.memory.addFact(fact);
      let ordinaryInput;
      const ordinaryChat = async ({messages}) => {
        ordinaryInput = JSON.stringify(messages);
        return {text:'记下了。', toolCalls:[], usage:{}};
      };
      app.llm.chat = ordinaryChat;
      await app.sessions.chat(session,conversation,() => {});

      const tasks = new Set();
      const observed = [];
      const offeredTools = new Set();
      let fallbackReads = 0;
      app.llm.chat = async ({messages, tools = []}) => {
        const input = JSON.stringify(messages);
        for (const tool of tools) offeredTools.add(tool.function.name);
        observed.push({persona:input.includes(persona),history:input.includes(conversation),fact:input.includes(fact)});
        const result = readModelTable(messages);
        if (!result) {
          fallbackReads++;
          return requestModelTable();
        }
        assert.equal(result.game,'鲸湾商街');
        assert.ok(result.events.some(event => event.text === tableChat), '本桌玩家的发言应出现在模型收到的本轮事件中');
        tasks.add(result.mode);
        const reply = result.mode === 'turn' ? {action:result.view.actions[0].id} : {say:answer};
        return {text:JSON.stringify(reply), toolCalls:[], usage:{}};
      };

      if (mode === 'table') await post({op:'settings',inputContextMode:mode});
      const {id} = await post(start);
      if (mode === 'table') {
        await post({op:'settings',inputContextMode:'full'});
        await app.runtime.action('games','reload');
        assert.equal((await json(api)).active.inputContextMode,'table');
      }
      await post({op:'chat',id,requestId:randomUUID(),text:tableChat});
      let match = await settled(json);
      assert.ok(match.events.some(event => event.kind === 'chat' && event.seat === 1 && event.text === answer));
      for (let i = 0; i < 4 && !tasks.has('turn'); i++) {
        await post({op:'action', id, version:match.version, action:match.view.actions[0].id});
        match = await settled(json);
      }
      assert.deepEqual([...tasks].sort(),['chat','turn']);
      if (process.env.WHALELIFE_EXPECT_TASK_DATA === 'true') {
        assert.equal(fallbackReads,0,'新桌首条聊天和后续行动都应首次请求即看到本桌');
      }
      if (mode === 'table') {
        assert.deepEqual([...offeredTools],['games_table_now'], '这款游戏只需读取本桌，模型不能请求桌外记忆工具');
      }
      assert.ok(match.events.some(event => event.kind === 'action' && event.seat === 1));
      for (const markers of observed) {
        assert.deepEqual(markers,{persona:true,history:mode === 'full',fact:mode === 'full'},
          '游戏每笔请求均应携带基础人格，并按开桌时的档位包含或排除桌外标记');
      }
      if (catalog.inputContext) assert.equal((await json(api + '?id=' + id)).match.inputContextMode,mode);

      app.llm.chat = ordinaryChat;
      await app.sessions.chat(session,'继续说说昨天的安排。',() => {});
      assert.ok(ordinaryInput.includes(conversation) && ordinaryInput.includes(fact), '原会话继续使用原有历史和记忆');
      assert.ok(!ordinaryInput.includes(tableChat), '未结算桌的桌聊仍只在本桌');
      if (mode === 'table') {
        await json('/api/session/current',{create:true});
        await post(start);
        assert.equal((await json(api)).active.inputContextMode,'full','下一桌采用大厅的新设置');
      }
    }));
}
