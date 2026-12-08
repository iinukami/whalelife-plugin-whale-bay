/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
const catalog = [
  {
    id: 'crab', name: '招潮蟹', color: '#b54732', ink: '#69392b',
    art: `
      <g fill="#e26842">
        <path d="M18 39 8 34 4 39m15 4L8 41l-3 6m15-1-8 3-2 6m36-16 10-5 4 5m-15 4 11-2 3 6m-15-1 8 3 2 6" fill="none" stroke-width="3.4"/>
        <path d="M19 35C15 34 12 31 11 27 4 26 2 18 5 13l6 7 2-11c7 3 9 14 3 19l7 5zm26 0c4-1 7-4 8-8 7-1 9-9 6-14l-6 7-2-11c-7 3-9 14-3 19l-7 5z"/>
        <path d="M15 39c0-8 7-13 17-13s17 5 17 13c0 9-8 15-17 15s-17-6-17-15z"/>
      </g>
      <path d="M19 41c4 7 14 10 25 5-3 5-7 7-12 7-6 0-11-3-13-6z" fill="#aa3e2f" stroke="none"/>
      <path d="M23 31c3-2 5-3 8-3" fill="none" stroke="#ffc485" stroke-width="3.2"/>
      <path d="m26 29-1-5m13 5 1-5" fill="none" stroke-width="3"/>
      <g fill="#fff5d5"><circle cx="25" cy="22" r="3"/><circle cx="39" cy="22" r="3"/></g>
      <g fill="#402f28" stroke="none"><circle cx="26" cy="22" r="1.3"/><circle cx="38" cy="22" r="1.3"/></g>
      <path d="M28 37q4 3 8 0" fill="none" stroke-width="1.8"/>
    `,
  }, {
    id: 'whale', name: '小蓝鲸', color: '#286b91', ink: '#244653',
    art: `
      <path d="M9 33c5-8 16-11 26-7 8 3 12 5 18-2-4-2-6-5-6-10 5 0 9 3 10 6l5-4c1 7-1 12-6 14-1 10-10 19-23 22-12 3-23 0-28-8-2-4-1-8 4-11z" fill="#4e9ab0"/>
      <path d="M6 40c5 5 14 6 21 5 11 0 17-3 23-7-6 10-18 15-29 14-7 0-13-4-15-9z" stroke="none" fill="#e6e9cb"/>
      <path d="M27 39c5 0 9 3 11 8-6 1-12-2-14-6z" fill="#397d95" stroke-width="1.8"/>
      <path d="M13 31q5-4 12-4" fill="none" stroke="#a8d6cb" stroke-width="3"/>
      <circle cx="14" cy="38" r="2.4" fill="#1c3742" stroke="none"/><circle cx="14.7" cy="37.2" r=".65" fill="white" stroke="none"/>
      <path d="M4 42q3 4 8 2" fill="none" stroke-width="1.7"/>
      <path d="M26 22c0-6-3-10-8-10m8 10c0-7 2-13 7-14" fill="none" stroke="#367d8c" stroke-width="3.5"/>
      <circle cx="16" cy="11" r="2.1" fill="#7fc1c1" stroke="none"/><circle cx="35" cy="7" r="2" fill="#7fc1c1" stroke="none"/>
    `,
  }, {
    id: 'gull', name: '白海鸥', color: '#4b6478', ink: '#354857',
    art: `
      <path d="m29 48-1 7-7 1m18-9-1 7-5 2" stroke="#b67428" stroke-width="3.3" fill="none"/>
      <path d="M8 30c2-3 5-4 8-5 0-10 5-16 13-16 8 0 13 6 13 13v8l16-2-8 12 6-1c-6 8-13 12-22 12-10 0-17-7-19-16z" fill="#faf0d3"/>
      <path d="M7 27 17 24l2 7-14 2c-2-1-1-3 2-6z" fill="#e9ac46" stroke-width="1.8"/>
      <path d="M29 30c7-3 12 1 16 2l13-4c-3 7-10 14-18 14-6 0-11-4-11-8z" fill="#829bab"/>
      <path d="m46 34 12-6-6 9-8 3z" fill="#344957" stroke="none"/>
      <path d="M22 38c3 6 9 9 16 9" fill="none" stroke="#d5bd8e" stroke-width="2"/>
      <circle cx="24" cy="23" r="2.4" fill="#263b47" stroke="none"/>
    `,
  }, {
    id: 'octopus', name: '紫章鱼', color: '#88659b', ink: '#533e66',
    art: `
      <path d="M15 30c0-13 7-21 17-21 11 0 17 8 17 19 0 6-1 8-2 11 3 5 6 7 8 4 2-2 1-5 4-5 4 0 4 7 0 11-6 5-12 1-15-1 0 5-3 10-8 9-4-1-4-4-4-7-2 6-6 9-10 7-3-2-3-5-2-10-4 5-10 8-15 4-4-4-2-9 1-9 3 0 2 4 5 4 3-1 5-5 7-8-2-3-3-6-3-8z" fill="#aa82b0"/>
      <path d="M19 27c0-6 4-12 10-13" fill="none" stroke="#e3c2cf" stroke-width="3.5"/>
      <path d="M17 37c3 5 2 11-3 13m13-11c2 4 0 11-2 14m14-13c4 3 4 7 2 11m9-6c2 1 5 1 7 0" fill="none" stroke="#805b92" stroke-width="2.5"/>
      <g fill="#422f50" stroke="none"><circle cx="25" cy="32" r="2.3"/><circle cx="40" cy="32" r="2.3"/></g>
      <path d="M30 36q3 2 6-1" fill="none" stroke-width="1.8"/>
    `,
  }, {
    id: 'turtle', name: '翡翠龟', color: '#387c61', ink: '#2c514a',
    art: `
      <g fill="#8cab80">
        <path d="M24 22c-7-6-16-1-17-2 0 6 5 13 12 13zm0 22c-6 2-10 8-8 12 6 0 12-5 13-9zm18-8c6 2 13 8 13 13-4 1-12-3-16-7zM13 36l-8-2 7 7z"/>
        <path d="M39 20c3-6 7-10 12-10 5 0 8 3 8 7 0 6-6 12-13 13l-7-4z"/>
      </g>
      <path d="M12 40c-3-8 1-19 11-24 9-5 20-2 24 5 4 8 1 19-8 25-10 6-23 4-27-6z" fill="#569878"/>
      <path d="m24 26 7-5 8 4-1 9-7 6-8-5z" fill="#88ad7d" stroke-width="1.9"/>
      <path d="m24 26-5-4m12-1 1-5m7 9 6-3m-7 12 6 4m-13 2 1 7m-9-12-9 3" stroke-width="1.8" fill="none"/>
      <path d="M17 29c2-5 5-8 10-10" fill="none" stroke="#c8d9a0" stroke-width="2.2"/>
      <circle cx="53" cy="16" r="2" fill="#213e3c" stroke="none"/>
    `,
  }, {
    id: 'seahorse', name: '金海马', color: '#a16a26', ink: '#715035',
    art: `
      <path d="m23 34-9-3 6 10-6 2 10 4z" fill="#dd9967"/>
      <path d="M33 11 32 5l7 4 4-5 2 8c5 2 7 7 8 12l7 4-2 6-12-3c-5 3-10 0-10 4 0 4 7 8 7 15 0 7-6 12-13 12-7 0-12-5-12-11 0-4 3-8 7-8 4 0 7 3 6 6 0 3-4 4-6 2 1 4 4 5 7 3 4-2 2-5-2-8-5-3-10-7-10-13 0-8 5-11 11-13-2 1-5 1-8 0 3-4 6-8 10-9z" fill="#e2af54"/>
      <path d="M43 15c3 2 5 5 5 9" fill="none" stroke="#ffe4a2" stroke-width="2.7"/>
      <path d="m26 30 6 2m-6 4 6 2m-3 5 5 0" stroke="#bb813d" stroke-width="2.1" fill="none"/>
      <circle cx="43" cy="23" r="2.3" fill="#4a3d32" stroke="none"/>
      <path d="m55 28-1 3" fill="none" stroke-width="1.65"/>
    `,
  },
];

const ns = 'http://www.w3.org/2000/svg';
const pieces = new Map(catalog.map(piece => [piece.id, piece]));
const defaultPair = { human:'crab', whale:'whale' };
const keyPrefix = 'whalelife.whale-bay-shops.pawns.v1:';
const pairs = new Map();
const prototypes = new Map();
const mountedPickers = new WeakMap();

function tableKey(match) {
  return typeof match?.id === 'string' && match.id !== 'preview' ? match.id : '';
}

function readPair(key) {
  if (pairs.has(key)) return pairs.get(key);
  let value;
  try { value = JSON.parse(localStorage.getItem(keyPrefix + key)); } catch { /* Storage can be disabled. */ }
  if (value && pieces.has(value.human) && pieces.has(value.whale) && value.human !== value.whale) {
    pairs.set(key, value);
    return value;
  }
  const pair = key ? { ...readPair('') } : { ...defaultPair };
  // Pin existing and new tables on first view so another table's pre-game choices cannot change them.
  if (key) savePair(key, pair);
  else pairs.set(key, pair);
  return pair;
}

function savePair(key, pair) {
  pairs.set(key, pair);
  try { localStorage.setItem(keyPrefix + key, JSON.stringify(pair)); } catch { /* Keep this window's copy. */ }
}

function pawnSlot(match, seat) {
  const roles = match?.roles ?? match?.view?.players?.map(player => player.role) ?? [];
  const role = roles[seat];
  if (role === 'human' || role === 'whale') return role;
  if (role === 'bot') return String(roles.slice(0, seat).filter(entry => entry === 'bot').length);
  return seat === 0 ? 'human' : String(Math.max(0, seat - 1));
}

function pieceForSlot(key, slot) {
  const pair = readPair(key);
  if (slot === 'human' || slot === 'whale') return pieces.get(pair[slot]);
  const available = catalog.filter(piece => piece.id !== pair.human && piece.id !== pair.whale);
  return available[Number(slot)] || available[0];
}

export function pawnForSeat(match, seat) {
  return pieceForSlot(tableKey(match), pawnSlot(match, seat));
}

// Each face is drawn in its own contrasting ink so the silhouettes also read at chat-avatar size.
function iconOf(piece) {
  if (!prototypes.has(piece.id)) {
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', 'harbour-pawn');
    svg.dataset.pawnId = piece.id;
    const drawing = document.createElementNS(ns, 'g');
    drawing.setAttribute('stroke', piece.ink);
    drawing.setAttribute('stroke-width', '2.6');
    drawing.setAttribute('stroke-linecap', 'round');
    drawing.setAttribute('stroke-linejoin', 'round');
    drawing.innerHTML = piece.art;
    svg.append(drawing);
    prototypes.set(piece.id, svg);
  }
  return prototypes.get(piece.id).cloneNode(true);
}

export function pawnIcon(match, seat) {
  const key = tableKey(match);
  const slot = pawnSlot(match, seat);
  const icon = iconOf(pieceForSlot(key, slot));
  icon.dataset.pawnTable = key;
  icon.dataset.pawnSlot = slot;
  return icon;
}

function redraw(key) {
  for (const icon of document.querySelectorAll('svg[data-pawn-table]')) {
    if (icon.dataset.pawnTable !== key) continue;
    const chosen = pieceForSlot(key, icon.dataset.pawnSlot);
    if (icon.dataset.pawnId === chosen.id) continue;
    const updated = iconOf(chosen);
    icon.dataset.pawnId = chosen.id;
    icon.replaceChildren(...updated.children);
  }
  for (const holder of document.querySelectorAll('[data-pawn-picker]')) {
    const picker = mountedPickers.get(holder);
    if (picker?.key() === key) picker.update();
  }
  window.dispatchEvent(new CustomEvent('whale-bay:pawns-changed', { detail:{ matchId:key || null } }));
}

window.addEventListener('storage', event => {
  if (event.key === null) {
    const keys = [...pairs.keys()];
    pairs.clear();
    for (const key of keys) redraw(key);
    return;
  }
  if (!event.key.startsWith(keyPrefix)) return;
  const key = event.key.slice(keyPrefix.length);
  pairs.delete(key);
  redraw(key);
});

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

export function mountPawnPicker(root) {
  let key = '';
  let personaName = '本地 AI';
  let role = 'human';
  root.dataset.pawnPicker = '';
  const shell = element('section', 'pawn-picker');
  shell.setAttribute('aria-label', '选择棋子');
  shell.append(element('h3', 'pawn-picker-title', '选择棋子'));
  const seats = element('div', 'pawn-picker-seats');
  seats.setAttribute('role', 'group');
  seats.setAttribute('aria-label', '选择要设置的角色');
  const seatNodes = {};
  for (const id of ['human', 'whale']) {
    const tab = element('button', 'pawn-picker-seat');
    tab.type = 'button';
    tab.dataset.pawnRole = id;
    const text = element('span', 'pawn-picker-seat-text');
    const label = element('small');
    const current = element('strong', 'pawn-picker-current');
    text.append(label, current);
    tab.append(element('span', 'pawn-picker-portrait'), text);
    tab.addEventListener('click', () => {
      role = id;
      update();
    });
    seatNodes[id] = { tab, label, current };
    seats.append(tab);
  }
  const rack = element('div', 'pawn-picker-rack');
  rack.setAttribute('role', 'group');
  const options = catalog.map(piece => {
    const option = element('button', 'pawn-picker-option');
    option.type = 'button';
    option.dataset.pawnOption = piece.id;
    option.setAttribute('aria-label', piece.name);
    option.append(iconOf(piece), element('span', '', piece.name));
    option.addEventListener('click', () => {
      const previous = readPair(key);
      if (previous[role] === piece.id) return;
      const other = role === 'human' ? 'whale' : 'human';
      const next = { ...previous, [role]:piece.id };
      if (next[other] === piece.id) next[other] = previous[role];
      savePair(key, next);
      redraw(key);
    });
    rack.append(option);
    return option;
  });
  shell.append(seats, rack);
  root.replaceChildren(shell);

  function update() {
    const pair = readPair(key);
    const owners = { human:'你', whale:personaName === '你' ? '你（受邀 AI）' : personaName };
    for (const id of ['human', 'whale']) {
      const { tab, label, current } = seatNodes[id];
      const title = owners[id] + '的棋子';
      if (label.textContent !== title) {
        label.textContent = title;
        tab.setAttribute('aria-label', title);
      }
      const piece = pieces.get(pair[id]);
      tab.setAttribute('aria-pressed', String(id === role));
      if (current.textContent !== piece.name) {
        tab.firstElementChild.replaceChildren(iconOf(piece));
        current.textContent = piece.name;
      }
    }
    const other = role === 'human' ? 'whale' : 'human';
    const owner = owners[role];
    rack.setAttribute('aria-label', '给' + owner + '选棋子');
    for (const option of options) {
      const chosen = option.dataset.pawnOption;
      option.setAttribute('aria-pressed', String(chosen === pair[role]));
      const hint = chosen === pair[other] ? '（与' + owners[other] + '交换）' : '';
      option.title = '给' + owner + '选' + pieces.get(chosen).name + hint;
    }
  }
  mountedPickers.set(root, { key:() => key, update });
  update();
  return {
    setMatch(value, name) {
      const next = tableKey(value);
      if (next === key && name === personaName) return;
      if (next !== key) role = 'human';
      key = next;
      personaName = name;
      update();
    },
  };
}
