/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import { bot, modelActions, modelView, resolveTurnPlan, seatLabel, turnPlanSpec, view } from './engine.mjs';

function farewellAfter(before, after) {
  const seat = after.players.findIndex(player => player.role === 'whale');
  if (seat < 0) return null;
  const eliminatedSeats = after.players.flatMap((player, i) =>
    player.eliminated && !before.players[i].eliminated ? [i] : []);
  const ending = after.phase === 'finished' && before.phase !== 'finished'
    ? after.endReason === 'restart' ? 'restart' : 'finished'
    : null;
  const leaving = eliminatedSeats.some(i => i === seat || after.players[i].role === 'human');
  if (!ending && (!leaving || before.players[seat].eliminated)) return null;
  return {seat, round:before.round, ending, eliminatedSeats};
}

function outcome(desk) {
  const {ending, seat, eliminatedSeats} = desk.farewell;
  if (!ending) return eliminatedSeats.includes(seat) ? '本席出局，其他店主继续。' : '玩家出局，对局继续。';
  if (ending === 'restart') return '玩家提前收桌，未判定胜负。';
  const winners = desk.rankings.filter(entry => entry.rank === 1 && !desk.players[entry.seat].eliminated)
    .map(entry => entry.seat);
  if (!winners.length) return '全部店主出局，无人获胜。';
  const result = winners.includes(seat) ? (winners.length > 1 ? '本席并列获胜' : '本席获胜') : '本席未获胜';
  return result + '，' + (winners.length > 1 ? '并列第一的席号' : '胜者席号') + '为 ' + winners.join('、') + '。';
}

// The platform owns the invited persona and table chat. Keep the resolved board
// intact while it gives the speaking seat a chance to respond.
export function farewellTurns(setup) {
  return {
    newGame:setup.newGame, bot, modelActions, turnPlanSpec, resolveTurnPlan,
    act(state, action) {
      if (state.farewell) {
        if (action !== 'farewell') throw Error('当前正在桌边致意。');
        const {farewell, ...resumed} = state;
        const seq = state.seq + 1;
        const frame = {seq, seat:farewell.seat, round:farewell.round};
        return {state:{...resumed,seq,trail:[...state.trail.slice(-15),frame]}, events:[]};
      }
      const result = setup.act(state, action);
      const farewell = farewellAfter(state,result.state);
      if (farewell) result.state = {...result.state, farewell};
      return result;
    },
    view(state) {
      const desk = view(state);
      if (!state.farewell) return desk;
      const farewell = structuredClone(state.farewell);
      return {...desk, farewell, current:farewell.seat, round:farewell.round, finished:false,
        phase:'farewell', routeChoice:null, actions:[{id:'farewell',label:'结束桌边致意'}]};
    },
    speechTurn(desk, {seat}) {
      const turn = desk.farewell;
      if (!turn || turn.seat !== seat) return null;
      const name = i => seatLabel(desk, i);
      const result = {};
      if (turn.eliminatedSeats.length) result.本步出局 = turn.eliminatedSeats.map(name);
      if (turn.ending === 'finished') {
        result.结局 = desk.players.every(p => p.eliminated) ? '全员出局，无人获胜' : '已结算';
        result.最终排名 = desk.rankings.map(({seat,rank,worth}) => `${name(seat)} 第${rank}名，净资产${worth}贝币`);
      } else if (turn.ending === 'restart') result.结局 = '玩家提前收桌，未判定胜负';
      else result.结局 = '对局继续';
      return {action:'farewell', result};
    },
    modelView(desk, options) {
      if (!desk.farewell) return modelView(desk,options);
      return {
        phase:'farewell',
        rules:'这一步的结果已经确定。按你的性格对同桌说一句简短的话，返回 {"action":"farewell","say":"你想说的话"}。',
        本席结果:outcome(desk), 本步出局席:desk.farewell.eliminatedSeats,
        各席净资产:desk.players.map(p => p.netWorth),
      };
    },
  };
}
