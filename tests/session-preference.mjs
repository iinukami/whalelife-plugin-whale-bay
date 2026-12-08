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
      const invite = form.getByLabel('邀请鲸鲸同桌');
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
