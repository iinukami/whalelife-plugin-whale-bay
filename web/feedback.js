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

// Candidate columns are ordered from the right edge of the map inward.
function* popupSlots(area, width, obstacles) {
  const gap = 10;
  const columns = [area.right, ...obstacles.map(r => r.left)].sort((a,b) => b-a);
  const rows = [area.bottom, ...obstacles.map(r => r.top)].sort((a,b) => b-a);
  for (const edge of columns) {
    const left = edge-gap-width;
    if (left < area.left+gap || edge > area.right) continue;
    const column = obstacles.filter(r => r.right+gap > left && r.left < edge);
    for (const clearance of [gap, 4]) {
      for (const base of rows) {
        if (base > area.bottom) continue;
        let top = area.top+clearance;
        for (const r of column) {
          if (r.top < base) top = Math.max(top,r.bottom+clearance);
        }
        const bottom = base-clearance;
        if (bottom > top) yield {left,bottom,height:bottom-top,width};
      }
    }
  }
}

function findPopupLane(area, widths, desiredHeight, obstacles) {
  let largest;
  for (const width of widths) {
    if (width <= 0) continue;
    for (const slot of popupSlots(area,width,obstacles)) {
      if (slot.height >= desiredHeight) return slot;
      if (!largest || slot.height*slot.width > largest.height*largest.width) largest = slot;
    }
  }
  return largest;
}

export function placeCallCard(area, width, height, ...obstacles) {
  const slot = findPopupLane(area,[width],height,obstacles.filter(Boolean));
  return slot && slot.height >= height ? {left:slot.left,top:slot.bottom-height} : null;
}

function speechCard(match, message) {
  const card = document.createElement('div');
  card.className = 'wb-call-card wb-speech-card';
  card.dataset.seq = String(message.seq);
  const author = document.createElement('div');
  author.className = 'wb-speech-author';
  const name = document.createElement('b');
  name.textContent = match.view.players[message.seat].name;
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'wb-speech-dismiss';
  dismiss.textContent = '×';
  dismiss.title = '关闭这条发言';
  dismiss.setAttribute('aria-label',dismiss.title);
  author.append(pawnIcon(match,message.seat),name,dismiss);
  const words = document.createElement('p');
  words.className = 'wb-speech-text';
  const aside = /^（[^（）\r\n]{1,50}）(?=\s*\S)/u.exec(message.text);
  if (aside) {
    const direction = document.createElement('span');
    direction.className = 'wb-speech-aside';
    direction.textContent = aside[0];
    words.append(direction,message.text.slice(aside[0].length));
  } else words.textContent = message.text;
  card.append(author,words);
  return card;
}

export function attachCallPopups(board, dialog, currentMatch) {
  const rail = document.createElement('aside');
  rail.className = 'wb-call-rail';
  rail.setAttribute('aria-label','桌边发言');
  document.body.append(rail);
  const fullscreen = matchMedia('(display-mode: fullscreen)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const entries = new Map();
  let visible = false;

  function enabled() {
    return !document.hidden && (document.fullscreenElement || fullscreen.matches || document.body.classList.contains('maximized'));
  }
  function clear() {
    for (const entry of entries.values()) {
      clearTimeout(entry.timer);
      entry.motion?.cancel();
    }
    entries.clear();
    rail.replaceChildren();
    visible = false;
  }
  function timeCard(card) {
    const entry = entries.get(card);
    if (!entry) return;
    const reading = !card.inert && card.classList.contains('wb-speech-card') && card.matches(':hover, :focus-within');
    if (visible && !reading && entry.timer == null) {
      card.style.animationPlayState = 'running';
      entry.deadline = performance.now()+entry.remaining;
      entry.timer = setTimeout(() => dismiss(card),entry.remaining);
    } else if ((!visible || reading) && entry.timer != null) {
      card.style.animationPlayState = 'paused';
      entry.remaining = Math.max(0,entry.deadline-performance.now());
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }
  function position() {
    if (!entries.size) return;
    if (!enabled()) { clear(); return; }
    const area = board.querySelector('.wb-viewport')?.getBoundingClientRect();
    const floating = dialog.open && dialog.classList.contains('wb-floating');
    let slot;
    if (area && (!dialog.open || floating)) {
      rail.style.maxWidth = '';
      const width = Math.min(rail.offsetWidth,area.width-20);
      const pane = floating ? dialog.getBoundingClientRect() : null;
      const camera = board.querySelector('.wb-camera-tools')?.getBoundingClientRect();
      const obstacles = [pane,camera].filter(Boolean);
      const widths = [width];
      if (pane) {
        const sides = [area.right-pane.right-20,pane.left-area.left-20];
        widths.push(...sides.filter(n => n >= 240 && n < width).sort((a,b) => b-a));
      }
      const speech = rail.querySelector('.wb-speech-card');
      const wanted = speech ? Math.min(area.height * .72,480) : rail.scrollHeight;
      // Reserve a continuous lane for incoming speech, even when the first bubble is short.
      slot = findPopupLane(area,widths,wanted,obstacles);
    }
    visible = Boolean(slot && slot.height >= 55);
    rail.style.visibility = visible ? 'visible' : 'hidden';
    if (visible) {
      rail.style.left = slot.left+'px';
      rail.style.bottom = (window.innerHeight-slot.bottom)+'px';
      rail.style.maxWidth = slot.width+'px';
      rail.style.setProperty('--wb-bubble-height',Math.floor(slot.height)+'px');
    }
    const focused = document.activeElement;
    for (const card of entries.keys()) {
      // Don't leave a keyboard reader inside a bubble that was pushed off the map.
      card.inert = !visible || card.offsetTop+card.offsetHeight <= 0;
      const words = card.querySelector('.wb-speech-text');
      if (words && !card.inert) words.tabIndex = words.scrollHeight > words.clientHeight ? 0 : -1;
      timeCard(card);
    }
    if (visible && focused?.closest('.wb-call-card[inert]')) {
      rail.querySelector('.wb-speech-card:not([inert]) .wb-speech-dismiss')?.focus({preventScroll:true});
    }
  }
  function insert(card, duration) {
    const oldTops = new Map();
    if (visible && !reducedMotion.matches) {
      for (const previous of entries.keys()) oldTops.set(previous,previous.getBoundingClientRect().top);
    }
    const entry = {remaining:duration,timer:null,motion:null};
    entries.set(card,entry);
    card.style.setProperty('--wb-popup-duration',duration+'ms');
    card.style.animationPlayState = 'paused';
    rail.append(card);
    position();
    if (!visible) return;
    for (const [previous,top] of oldTops) {
      const oldEntry = entries.get(previous);
      oldEntry.motion?.cancel();
      const delta = top-previous.getBoundingClientRect().top;
      if (delta > 1) oldEntry.motion = previous.animate(
        [{transform:'translateY('+delta+'px)'},{transform:'none'}],{duration:240,easing:'ease-out'});
    }
  }
  function dismiss(card) {
    const entry = entries.get(card);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.motion?.cancel();
    entries.delete(card);
    card.remove();
    position();
  }
  function say(match,event) {
    if (!enabled() || !match || match.id!==currentMatch()?.id || event.kind!=='chat' ||
        match.view.players[event.seat]?.role!=='whale' || typeof event.text!=='string' || !event.text.trim()) return;
    const card = speechCard(match,event);
    const update = () => timeCard(card);
    card.addEventListener('pointerenter',update);
    card.addEventListener('pointerleave',update);
    card.addEventListener('focusin',update);
    card.addEventListener('focusout',() => queueMicrotask(update));
    card.querySelector('.wb-speech-dismiss').addEventListener('click',() => dismiss(card));
    insert(card,Math.max(7500,Math.min(60000,2600+[...event.text].length*160)));
  }
  board.addEventListener('whale-bay:calls',({detail}) => {
    const match = currentMatch();
    if (!enabled() || !match || match.id !== detail.matchId || !detail.calls?.length) return;
    const card = document.createElement('div');
    card.className = 'wb-call-card';
    card.setAttribute('aria-hidden','true'); // The activity log also announces these reactions.
    for (const call of detail.calls) card.append(callLine(match,call,false));
    insert(card,6000);
  });
  new MutationObserver(position).observe(dialog,{attributes:true,attributeFilter:['open','class','style']});
  new MutationObserver(position).observe(document.body,{attributes:true,attributeFilter:['class']});
  const resize = new ResizeObserver(position);
  resize.observe(board);
  resize.observe(dialog);
  window.addEventListener('resize',position);
  fullscreen.addEventListener('change',position);
  document.addEventListener('fullscreenchange',position);
  document.addEventListener('visibilitychange',() => { if (document.hidden) clear(); });
  window.addEventListener('pagehide',clear);
  return {clear,say};
}
