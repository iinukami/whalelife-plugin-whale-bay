/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('首次开桌和再开一桌都继承大厅的上下文设置，游戏只提交座位选择', {timeout:90000}, () =>
  withIsolatedHost(async ({ origin, json }) => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({locale:'zh-CN'});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const lobby = await context.newPage();
      await lobby.goto(origin + '/plugins/games/lobby#settings');
      const game = await context.newPage();
      const form = game.locator('#start-form');
      const invite = form.locator('#invite-whale');
      const contextChoice = /带回会话|局后|感想|上下文|仅本桌|只带本桌|全量/;
      const initial = (await json(api)).settings;
      const hasArchiveModes = Object.hasOwn(initial, 'contextMode');
      const hasInputModes = Object.hasOwn(initial, 'inputContextMode');
      const inputOptions = lobby.locator('input[name="input-context-mode"]');
      const inputOption = mode => lobby.locator('input[name="input-context-mode"][value="' + mode + '"]');
      const {inputContext} = await json('/plugins/games/catalog');
      const tableAvailable = inputContext?.tableAvailable === true;
      if (process.env.WHALELIFE_EXPECT_TABLE_CONTEXT === '1') {
        assert.ok(hasInputModes && tableAvailable, '本轮联调要求宿主支持游戏仅携带本桌上下文');
      }
      if (hasInputModes) {
        await lobby.locator('#input-context-setting:not(:disabled)').waitFor();
        assert.deepEqual(await inputOptions.evaluateAll(options => options.map(option => option.value).sort()), ['full','table']);
        assert.equal(initial.inputContextMode, 'full');
        assert.ok(await inputOption('full').isChecked());
        assert.equal(await inputOption('table').isEnabled(), tableAvailable);
      }

      async function setLobbyChoice(choice, checked = true) {
        await choice.waitFor();
        if (await choice.isChecked() !== checked) {
          const saved = lobby.waitForResponse(response => response.url() === origin + api && response.request().method() === 'POST');
          await choice.setChecked(checked);
          assert.ok((await saved).ok());
        }
      }

      async function setLobbyMode(mode) {
        if (hasArchiveModes) {
          await setLobbyChoice(lobby.locator('input[name="context-mode"][value="' + mode + '"]'));
        } else {
          await setLobbyChoice(lobby.locator('#keep-reflection'), mode !== 'off');
        }
        const {settings} = await json(api);
        assert.equal(settings.keepReflection, mode !== 'off');
        if (hasArchiveModes) assert.equal(settings.contextMode, mode);
      }

      async function startFromForm(invited, mode, inputMode = 'full') {
        await invite.setChecked(invited);
        await form.getByLabel('机器人店主').selectOption('0');
        for (const role of ['combobox','radio','checkbox']) {
          assert.equal(await form.getByRole(role,{name:contextChoice}).count(), 0);
        }
        assert.equal(await form.getByText(/局后带回会话/).count(), 0);
        // Change the parent preference after the game's form has already been displayed.
        await setLobbyMode(mode);
        if (hasInputModes) await setLobbyChoice(inputOption(inputMode));
        const result = game.waitForResponse(response => response.url() === origin + api && response.request().method() === 'POST');
        await form.getByRole('button', {name:'开一桌'}).click();
        const response = await result;
        assert.ok(response.ok());
        assert.deepEqual(response.request().postDataJSON(), {op:'start', gameId, seating:{inviteWhale:invited, botCount:0}});
        const { active, settings } = await json(api);
        assert.equal(active.id, (await response.json()).id);
        if (hasArchiveModes) assert.equal(active.contextMode, invited ? mode : 'off');
        assert.equal(active.keepReflection, invited && mode !== 'off');
        assert.equal(settings.keepReflection, mode !== 'off');
        if (hasInputModes) {
          assert.equal(active.inputContextMode, inputMode);
          assert.equal(settings.inputContextMode, inputMode);
          assert.equal(settings.contextMode, mode);
        }
        assert.deepEqual(active.roles, invited ? ['human','whale'] : ['human']);
        return active;
      }

      await game.goto(origin + table);
      let solo = await startFromForm(false, hasArchiveModes ? 'full' : 'summary');
      const sessionAtStart = (await json('/api/session/current')).id;
      const restart = game.getByRole('button', {name:'重新开局', exact:true});
      for (let i = 0; !solo.finished; i++) {
        assert.ok(i < 75, '隔离单人桌应能结算');
        await json(api, {op:'action', id:solo.id, version:solo.version, action:solo.view.actions[0].id});
        solo = (await json(api)).active;
      }
      await game.reload();
      await game.getByRole('button', {name:'再开一桌'}).waitFor();
      await restart.click();
      const second = await startFromForm(true, 'summary', tableAvailable ? 'table' : 'full');
      assert.notEqual(second.id, solo.id);
      assert.equal((await json('/api/session/current')).id, sessionAtStart);
      const archived = (await json(api + '?id=' + encodeURIComponent(solo.id))).match;
      assert.ok(archived.finished);
      assert.deepEqual(archived.events, solo.events);
      if (tableAvailable) {
        await setLobbyChoice(inputOption('full'));
        const {active, settings} = await json(api);
        assert.equal(active.id, second.id);
        assert.equal(active.inputContextMode, 'table', '已经开始的一桌保留原来的带入范围');
        assert.equal(settings.inputContextMode, 'full');
        assert.equal(settings.contextMode, 'summary');
      }
      for (const mode of hasArchiveModes ? ['off','full'] : ['off']) {
        await json('/api/session/current', {create:true});
        await game.reload();
        await startFromForm(true, mode, tableAvailable && mode === 'full' ? 'table' : 'full');
      }
    } finally {
      await browser.close();
    }
  }));

test('邀请和重开使用当前人格名，同名席位和旧桌棋子仍能区分', {timeout:75000}, () =>
  withIsolatedHost(async ({app, origin, json}) => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
    try {
      const context = await browser.newContext({locale:'zh-CN', viewport:{width:1440,height:900}});
      assert.ok((await context.request.post(origin + '/api/login', {data:{}})).ok());
      const page = await context.newPage();
      const form = page.locator('#start-form');
      const statusUrl = origin + api;
      const status = await json(api);
      const legacy = {...status};
      delete legacy.inviteeName;
      await page.route(statusUrl, route => route.fulfill({json:legacy}));
      await page.goto(origin + table);
      await form.locator('#start:not(:disabled)').waitFor();
      await form.getByLabel('邀请本地 AI同桌', {exact:true}).waitFor({state:'attached'});
      await form.getByRole('button', {name:'本地 AI的棋子', exact:true}).waitFor();
      legacy.inviteeName = '你';
      await form.getByRole('button', {name:'你（受邀 AI）的棋子', exact:true}).click();
      await form.getByRole('group', {name:'给你（受邀 AI）选棋子', exact:true}).waitFor();
      assert.equal(await form.getByRole('button', {name:'你的棋子', exact:true}).count(), 1);
      await page.unroute(statusUrl);
      if (typeof status.inviteeName !== 'string') {
        await page.reload();
        await form.getByRole('button', {name:'本地 AI的棋子', exact:true}).waitFor();
        return;
      }

      const config = await json('/api/model-config');
      // Use a real persona whose name is also the first local bot's name.
      const created = await json('/api/persona/config', {configRevision:config.revision, name:'阿帆',
        model:'mock', prompt:'你是隔离测试的海港店主。', activate:true});
      assert.equal((await json(api)).inviteeName, '阿帆');
      await json(api, {op:'settings', contextMode:'off'});
      await page.reload();
      await form.getByLabel('邀请阿帆同桌', {exact:true}).setChecked(true);
      await form.getByRole('button', {name:'阿帆的棋子', exact:true}).click();
      await form.getByRole('group', {name:'给阿帆选棋子', exact:true}).waitFor();
      await form.getByLabel('机器人店主').selectOption('1');
      await form.getByRole('button', {name:'开一桌'}).click();
      const roster = page.locator('#players .wb-seat-name');
      await roster.nth(2).waitFor();
      assert.deepEqual(await roster.allTextContents(), ['你','阿帆','阿帆']);
      const locate = page.locator('#game-board .wb-locate');
      assert.match(await locate.locator('option[value="player-1"]').textContent(), /阿帆.*受邀 AI/);
      assert.match(await locate.locator('option[value="player-2"]').textContent(), /阿帆.*机器人/);
      const oldId = (await json(api)).active.id;

      await json('/api/persona/config', {...created.persona, name:'溪梨', configRevision:created.config.revision, activate:false});
      assert.equal((await json(api)).inviteeName, '溪梨');
      await page.reload();
      await page.locator('#change-pawns').click();
      const dialog = page.locator('#desk-dialog');
      await dialog.getByRole('button', {name:'阿帆的棋子', exact:true}).waitFor();
      await page.locator('#close-dialog').click();
      assert.deepEqual(await roster.allTextContents(), ['你','阿帆','阿帆']);
      await page.getByRole('button', {name:'重新开局', exact:true}).click();
      await form.getByLabel('邀请溪梨同桌', {exact:true}).waitFor({state:'attached'});
      await form.getByRole('button', {name:'溪梨的棋子', exact:true}).waitFor();
      app.llm.chat = async () => ({text:'码头再见。', usage:{}, toolCalls:[]});
      await form.getByRole('button', {name:'结束本局并开新局'}).click();
      await roster.filter({hasText:'溪梨'}).waitFor();
      assert.deepEqual(await roster.allTextContents(), ['你','溪梨','阿帆']);
      const archived = (await json(api + '?id=' + oldId)).match;
      assert.deepEqual(archived.view.players.map(player => player.name), ['你','阿帆','阿帆']);
    } finally { await browser.close(); }
  }));
