/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import { pawnForSeat, pawnIcon } from './pawns.js';
import { creatureReaction } from './sound.js';

export function seatCall(match, seat, delta, balance, kind) {
  const player = match.view.players[seat];
  if (!player || !['whale','bot'].includes(player.role)) return null;
  const reaction = creatureReaction(pawnForSeat(match,seat).id,delta,balance,kind);
  return reaction && {...reaction, seat, delta, name:player.name};
}

// Fares and pier income occur along the route. Only the remainder settles on arrival,
// including when the two cancel out and there is no net change for this seat.
export function landingCash(frame) {
  const left = new Map((frame.cashChanges || []).map(({seat,delta}) => [seat,delta]));
  for (const {seat,delta} of frame.cashSteps || []) left.set(seat,(left.get(seat) || 0)-delta);
  return [...left].filter(([,delta]) => delta).map(([seat,delta]) => ({seat,delta}));
}

function frameCalls(match, frame, endingCash) {
  const cash = [...endingCash], calls = [];
  for (const {seat,delta} of frame.cashChanges || []) cash[seat] -= delta;
  function apply({seat,delta}, kind) {
    cash[seat] += delta;
    const call = seatCall(match,seat,delta,cash[seat],kind);
    if (call) calls.push(call);
  }
  for (const step of frame.cashSteps || []) apply(step);
  for (const change of landingCash(frame)) apply(change,frame.event?.kind);
  return calls;
}

export function createCallHistory() {
  const bySeq = new Map();
  function remember(match, view, frames = view.trail || []) {
    const endingCash = view.players.map(player => player.cash);
    for (let i = frames.length - 1; i >= 0; i--) {
      const frame = frames[i];
      if (!bySeq.has(frame.seq)) bySeq.set(frame.seq,frameCalls(match,frame,endingCash));
      for (const {seat,delta} of frame.cashChanges || []) endingCash[seat] -= delta;
    }
  }
  return { bySeq, remember };
}

function callLine(match, call, compact) {
  const line = document.createElement('span');
  line.className = 'wb-call-line';
  line.dataset.mood = call.mood;
  line.dataset.seat = call.seat;
  const name = document.createElement('b');
  name.textContent = call.name;
  const sound = document.createElement('em');
  sound.textContent = call.call;
  const amount = (call.delta > 0 ? '收入 ' : '支出 ') + Math.abs(call.delta) + ' 贝币';
  const context = document.createElement('small');
  context.textContent = (call.delta > 0 ? '＋' : '−') + Math.abs(call.delta) + ' 贝币';
  line.setAttribute('aria-label',call.name + '的叫声，' + call.call + '，' + amount);
  line.append(pawnIcon(match,call.seat),name,sound);
  if (!compact) line.append(context);
  else line.title = amount;
  return line;
}

export function appendNoteCalls(row, match, calls) {
  if (!calls?.length || row.querySelector('.wb-note-calls')) return;
  const group = document.createElement('span');
  group.className = 'wb-note-calls';
  for (const call of calls) group.append(callLine(match,call,true));
  row.append(group);
}

// Position in viewport pixels so zooming/following the board cannot move the subtitles.
// Prefer the right edge, moving alongside a dragged chat window if neither end is clear.
export function placeCallCard(area, width, height, ...obstacles) {
  const gap = 10;
  const occupied = obstacles.filter(Boolean);
  const columns = [area.right, ...occupied.map(r => r.left)].sort((a,b) => b-a);
  const rows = [area.bottom, ...occupied.map(r => r.top)].sort((a,b) => b-a);
  for (const edge of columns) {
    const left = edge-gap-width;
    if (left < area.left+gap || edge > area.right) continue;
    for (const base of rows) {
      const top = base-gap-height;
      if (top < area.top+gap || base > area.bottom) continue;
      const fits = occupied.every(r => r.right+gap <= left || r.left >= edge ||
        r.bottom+gap <= top || r.top >= base);
      if (fits) return {left,top};
    }
  }
  return null;
}

export function attachCallPopups(board, dialog, currentMatch) {
  const rail = document.createElement('aside');
  rail.className = 'wb-call-rail';
  rail.setAttribute('aria-hidden','true'); // The same subtitles have accessible text in the activity log.
  document.body.append(rail);
  const timers = new Map();
  function remove(card) {
    clearTimeout(timers.get(card));
    timers.delete(card);
    card.remove();
  }
  function clear() { for (const card of timers.keys()) remove(card); }
  function position() {
    if (!rail.childElementCount) return;
    const area = board.querySelector('.wb-viewport')?.getBoundingClientRect();
    const floats = dialog.open && dialog.classList.contains('wb-floating');
    const location = area && placeCallCard(area,rail.offsetWidth,rail.offsetHeight,
      floats ? dialog.getBoundingClientRect() : null,board.querySelector('.wb-camera-tools')?.getBoundingClientRect());
    rail.style.visibility = location ? 'visible' : 'hidden';
    if (location) {
      rail.style.left = location.left + 'px';
      rail.style.top = location.top + 'px';
    }
  }
  board.addEventListener('whale-bay:calls',({detail}) => {
    const match = currentMatch();
    if (!document.fullscreenElement || document.hidden || !match || match.id !== detail.matchId) return;
    const card = document.createElement('div');
    card.className = 'wb-call-card';
    for (const call of detail.calls) card.append(callLine(match,call,false));
    if (rail.childElementCount >= 2) remove(rail.firstElementChild);
    rail.append(card);
    timers.set(card,setTimeout(() => { remove(card); position(); },4400));
    position();
  });
  new MutationObserver(position).observe(dialog,{attributes:true,attributeFilter:['open','class','style']});
  const resize = new ResizeObserver(position);
  resize.observe(board);
  resize.observe(dialog);
  window.addEventListener('resize',position);
  document.addEventListener('fullscreenchange',() => { if (!document.fullscreenElement) clear(); });
  document.addEventListener('visibilitychange',() => { if (document.hidden) clear(); });
  window.addEventListener('pagehide',clear);
  return clear;
}
