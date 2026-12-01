/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { api, gameId, table, withIsolatedHost } from './isolated-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('首次开桌和再开一桌均由大厅决定局后内容，游戏只提交座位选择', {timeout:90000}, () =>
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
      const modeChoice = form.getByRole('combobox', {name:/带回会话|局后|感想/});

      async function setLobbyMode(mode) {
        const choice = lobby.locator('input[name="context-mode"][value="' + mode + '"]');
        await choice.waitFor();
        if (!await choice.isChecked()) {
          const saved = lobby.waitForResponse(response => response.url() === origin + api && response.request().method() === 'POST');
          await choice.check();
          assert.ok((await saved).ok());
        }
        assert.equal((await json(api)).settings.contextMode, mode);
      }

      async function startFromForm(invited, mode) {
        await invite.setChecked(invited);
        await form.getByLabel('机器人店主').selectOption('0');
        assert.equal(await modeChoice.count(), 0);
        assert.equal(await form.getByText(/局后带回会话/).count(), 0);
        // Change the parent preference after the game's form has already been displayed.
        await setLobbyMode(mode);
        const result = game.waitForResponse(response => response.url() === origin + api && response.request().method() === 'POST');
        await form.getByRole('button', {name:'开一桌'}).click();
        const response = await result;
        assert.ok(response.ok());
        assert.deepEqual(response.request().postDataJSON(), {op:'start', gameId, seating:{inviteWhale:invited, botCount:0}});
        const { active, settings } = await json(api);
        assert.equal(active.id, (await response.json()).id);
        assert.equal(active.contextMode, invited ? mode : 'off');
        assert.equal(active.keepReflection, invited && mode !== 'off');
        assert.equal(settings.contextMode, mode);
        assert.deepEqual(active.roles, invited ? ['human','whale'] : ['human']);
        return active;
      }

      await game.goto(origin + table);
      let solo = await startFromForm(false, 'full');
      for (let i = 0; !solo.finished; i++) {
        assert.ok(i < 75, '隔离单人桌应能结算');
        await json(api, {op:'action', id:solo.id, version:solo.version, action:solo.view.actions[0].id});
        solo = (await json(api)).active;
      }
      await game.reload();
      await game.getByRole('button', {name:'再开一桌'}).click();
      const second = await startFromForm(true, 'summary');
      assert.notEqual(second.id, solo.id);
      for (const mode of ['off','full']) {
        await json('/api/session/current', {create:true});
        await game.reload();
        await startFromForm(true, mode);
      }
    } finally {
      await browser.close();
    }
  }));
