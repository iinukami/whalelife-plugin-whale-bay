/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import assert from 'node:assert/strict';
import test from 'node:test';
import {act, newGame} from '../src/engine.mjs';
import {farewellTurns} from '../src/farewell.mjs';

test('打烊发言使用实际并列名次，主动重开时不宣告胜者', () => {
  const game = farewellTurns({act,newGame});
  const initial = newGame({inviteWhale:true,botCount:0,personaName:'泡泡'},4);
  const speaker = {seat:1};
  assert.equal(game.speechTurn(game.view(initial),speaker),null);
  const stopped = game.view(game.act(initial,'end-season').state);
  assert.deepEqual(game.speechTurn(stopped,speaker).result,{结局:'玩家提前收桌，未判定胜负'});

  const last = {...initial,round:18,current:1,phase:'buy'};
  last.players[1].position = 1;
  const settled = game.view(game.act(last,'pass').state);
  assert.equal(game.speechTurn(settled,{seat:0}),null);
  assert.deepEqual(game.speechTurn(settled,speaker),{action:'farewell',result:{
    结局:'已结算',最终排名:['你 第1名，净资产320贝币','泡泡 第1名，净资产320贝币'],
  }});
});

test('收场时按席位区分同名的受邀人格和机器人', () => {
  const game = farewellTurns({act,newGame});
  const last = game.newGame({inviteWhale:true,botCount:1,personaName:'阿帆',roundLimit:1},4);
  Object.assign(last, {current:2,phase:'buy'});
  last.players[2].position = 1;
  const desk = game.view(game.act(last,'pass').state);
  assert.equal(game.speechTurn(desk,{seat:2}),null);
  assert.deepEqual(game.speechTurn(desk,{seat:1}).result.最终排名,[
    '你 第1名，净资产320贝币','阿帆（1号席） 第1名，净资产320贝币','阿帆（2号席） 第1名，净资产320贝币',
  ]);
});
