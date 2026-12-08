/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import assert from 'node:assert/strict';
import test from 'node:test';
import {act, newGame} from '../src/engine.mjs';
import {farewellTurns} from '../src/farewell.mjs';

test('打烊发言使用实际并列名次，主动重开时不宣告胜者', () => {
  const game = farewellTurns({act,newGame});
  const initial = newGame({inviteWhale:true,botCount:0},4);
  const speaker = {seat:1};
  assert.equal(game.speechTurn(game.view(initial),speaker),null);
  const stopped = game.view(game.act(initial,'end-season').state);
  assert.deepEqual(game.speechTurn(stopped,speaker).result,{结局:'玩家提前收桌，未判定胜负'});

  const last = {...initial,round:18,current:1,phase:'buy'};
  last.players[1].position = 1;
  const settled = game.view(game.act(last,'pass').state);
  assert.equal(game.speechTurn(settled,{seat:0}),null);
  assert.deepEqual(game.speechTurn(settled,speaker),{action:'farewell',result:{
    结局:'已结算',最终排名:['你 第1名，净资产320贝币','鲸鲸 第1名，净资产320贝币'],
  }});
});
