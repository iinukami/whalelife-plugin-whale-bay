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
    // A short desktop can leave just a narrow strip between the chat and camera.
    for (const clearance of [gap, 4]) {
      for (const base of rows) {
        const top = base-clearance-height;
        if (top < area.top+clearance || base > area.bottom) continue;
        const fits = occupied.every(r => r.right+gap <= left || r.left >= edge ||
          r.bottom+clearance <= top || r.top >= base);
        if (fits) return {left,top};
      }
    }
  }
  return null;
}

// Break at a nearby sentence boundary, preserving the original text and emoji.
function speechPages(text) {
  const parts = [];
  let page = [], lastBreak = 0, lines = 1;
  const graphemes = new Intl.Segmenter('zh-CN',{granularity:'grapheme'}).segment(text);
  for (const {segment} of graphemes) {
    page.push(segment);
    if (/[。！？!?；;，、,\s]/u.test(segment)) lastBreak = page.length;
    if (segment.includes('\n')) lines++;
    if (page.length >= 72 || lines > 4) {
      const end = lastBreak >= 42 || lines > 4 ? lastBreak : page.length;
      parts.push(page.slice(0,end).join(''));
      page = page.slice(end);
      lines = 1;
      lastBreak = 0;
    }
  }
  if (page.length) parts.push(page.join(''));
  return parts;
}

function speechCard(match, message) {
  const card = document.createElement('div');
  card.className = 'wb-call-card wb-speech-card';
  card.dataset.seq = String(message.seq);
  card.dataset.page = String(message.page);
  card.dataset.pages = String(message.pages);
  const author = document.createElement('div');
  author.className = 'wb-speech-author';
  const name = document.createElement('b');
  name.textContent = match.view.players[message.seat].name;
  author.append(pawnIcon(match,message.seat),name);
  if (message.pages > 1) {
    const page = document.createElement('small');
    page.className = 'wb-speech-page';
    page.textContent = message.page + ' / ' + message.pages;
    author.append(page);
  }
  const words = document.createElement('p');
  words.className = 'wb-speech-text';
  words.textContent = message.text;
  card.append(author,words);
  return card;
}

export function attachCallPopups(board, dialog, currentMatch) {
  const rail = document.createElement('aside');
  rail.className = 'wb-call-rail';
  rail.setAttribute('aria-hidden','true'); // The same subtitles have accessible text in the activity log.
  document.body.append(rail);
  const fullscreen = matchMedia('(display-mode: fullscreen)');
  const speeches = [];
  let pendingCall, active, timer, deadline, remaining;
  function enabled() {
    return !document.hidden && (document.fullscreenElement || fullscreen.matches || document.body.classList.contains('maximized'));
  }
  function removeCard() {
    clearTimeout(timer);
    timer = null;
    active = null;
    rail.replaceChildren();
  }
  function clear() {
    speeches.length = 0;
    pendingCall = null;
    removeCard();
  }
  function playNext() {
    removeCard();
    if (!enabled()) { clear(); return; }
    const match = currentMatch();
    const item = speeches.shift() ?? pendingCall;
    if (!item) return;
    if (item.matchId !== match?.id) { clear(); return; }
    let card;
    if (item.calls) {
      pendingCall = null;
      card = document.createElement('div');
      card.className = 'wb-call-card';
      for (const call of item.calls) card.append(callLine(match,call,false));
      remaining = 6000;
    } else {
      card = speechCard(match,item);
      remaining = Math.max(6500,Math.min(13500,1900 + [...item.text].length * 150));
    }
    card.style.setProperty('--wb-popup-duration',remaining+'ms');
    card.style.animationPlayState = 'paused';
    active = item;
    rail.append(card);
    position();
  }
  function position() {
    if (!active) return;
    if (!enabled()) { clear(); return; }
    const area = board.querySelector('.wb-viewport')?.getBoundingClientRect();
    const floats = dialog.open && dialog.classList.contains('wb-floating');
    const pane = floats ? dialog.getBoundingClientRect() : null;
    const controls = board.querySelector('.wb-camera-tools')?.getBoundingClientRect();
    rail.style.maxWidth = '';
    const findRoom = () => area && (!dialog.open || floats) &&
      placeCallCard(area,rail.offsetWidth,rail.offsetHeight,pane,controls);
    let location = findRoom();
    if (area && !location && (!dialog.open || floats)) {
      const preferred = rail.offsetWidth;
      const widths = [area.width-20,...(pane ? [pane.left-area.left-20,area.right-pane.right-20] : [])];
      for (const width of widths.filter(n => n>=240 && n<preferred).sort((a,b) => b-a)) {
        rail.style.maxWidth = Math.floor(width)+'px';
        location = findRoom();
        if (location) break;
      }
    }
    rail.style.visibility = location ? 'visible' : 'hidden';
    if (location) {
      rail.style.left = location.left + 'px';
      rail.style.top = location.top + 'px';
      if (timer == null) {
        rail.firstElementChild.style.animationPlayState = 'running';
        deadline = performance.now()+remaining;
        timer = setTimeout(playNext,remaining);
      }
    } else if (timer != null) {
      // Keep a line until there has actually been enough room and time to read it.
      rail.firstElementChild.style.animationPlayState = 'paused';
      remaining = Math.max(0,deadline-performance.now());
      clearTimeout(timer);
      timer = null;
    }
  }
  function say(match,event) {
    if (!enabled() || !match || match.id!==currentMatch()?.id || event.kind!=='chat' ||
        match.view.players[event.seat]?.role!=='whale' || typeof event.text!=='string' || !event.text.trim()) return;
    const pages = speechPages(event.text);
    pages.forEach((text,index) => speeches.push({matchId:match.id,seat:event.seat,seq:event.seq,text,page:index+1,pages:pages.length}));
    if (!active || active.calls) playNext();
  }
  board.addEventListener('whale-bay:calls',({detail}) => {
    const match = currentMatch();
    if (!enabled() || !match || match.id !== detail.matchId || !detail.calls?.length) return;
    pendingCall = {matchId:match.id,calls:detail.calls};
    if (!active) playNext();
  });
  new MutationObserver(position).observe(dialog,{attributes:true,attributeFilter:['open','class','style']});
  new MutationObserver(position).observe(document.body,{attributes:true,attributeFilter:['class']});
  const resize = new ResizeObserver(position);
  resize.observe(board);
  resize.observe(dialog);
  resize.observe(rail);
  window.addEventListener('resize',position);
  fullscreen.addEventListener('change',position);
  document.addEventListener('fullscreenchange',position);
  document.addEventListener('visibilitychange',() => { if (document.hidden) clear(); });
  window.addEventListener('pagehide',clear);
  return {clear,say};
}
