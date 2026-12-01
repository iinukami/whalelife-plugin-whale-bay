/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
const roles = { human: '玩家', whale: '鲸鲸', bot: '机器人' };
const kindNames = { pier: '码头', event: '港湾事件', market: '集市', shop: '铺面' };
const descriptions = {
  pier: '经过或抵达码头可以领取营业款。',
  market: '抵达集市可领取经营收益。',
  event: '在这处地标会遇到港湾事件。',
};
const marks = { reward: '收款', cost: '支出', rent: '店费', buy: '开店', upgrade: '扩建', choice: '港湾事件', market: '赶集', pier: '回港' };
const landmarks = new Set([0, 6, 12, 18]);
const scenes = new WeakMap();
const movingScenes = new Set();
// Percentage coordinates on the painted atlas. The main street crosses the central
// bridges, with a waterborne return between the guesthouse and the home pier.
const stops = [
  [6.2, 82], [10.1, 71.7], [18.5, 65.8], [26.3, 57.3], [32.3, 46.9], [23.5, 39.6],
  [14.8, 33.1], [7.8, 24.8], [17.2, 21.6], [26.2, 26.3], [42.2, 30.3], [55.2, 20.5],
  [85.8, 23.1], [76.2, 28.8], [65, 31.1], [55.2, 43.2], [63, 45.4], [68, 52.8],
  [77.4, 66.3], [88.2, 61.9], [93.3, 71.7], [85.3, 77.6], [74.8, 76.6], [65.7, 74.2],
];
const bends = {
  '0/1': [[7, 78]], '2/3': [[23.1, 60.8]], '3/4': [[29.7, 52.2]], '4/5': [[28.6, 46.3]],
  '6/7': [[9.6, 31]], '7/8': [[11.4, 23.1]], '8/9': [[20.1, 24.8]], '9/10': [[29.5, 25.6], [33, 29], [39.1, 29]],
  '10/11': [[46.9, 31.2], [50.8, 28.2]], '11/12': [[59.1, 23.6], [62.6, 27.1], [70, 27.5], [75, 24.5], [82.6, 23.4]],
  '12/13': [[82, 26.2]], '13/14': [[72.4, 30.8]], '14/15': [[61.1, 33.4], [56.8, 36.9]],
  '15/16': [[59.1, 46.6]], '16/17': [[66.1, 47.6]], '17/18': [[65.6, 57.3], [69.4, 60.5], [73.3, 62.1]],
  '18/19': [[79.8, 63.4], [84.4, 61.4]], '20/21': [[89.4, 74.3]], '21/22': [[80.9, 75.2]],
  '23/0': [[63, 79], [57, 84.5], [47, 88.5], [36.4, 89.6], [26, 87.4], [14, 82.2]],
  '6/15': [[19.1, 32.7], [23, 33.7], [27.8, 38.1], [30.5, 42.3], [35.3, 47], [39.4, 52], [44, 54.3], [49.8, 51.2]],
  '18/4': [[73, 61.7], [69.2, 56], [67.4, 49.6], [63.7, 44.5], [59.3, 46.8], [55.3, 46], [52.6, 42.7], [47.3, 39.9], [43.8, 40.7], [39, 44.7], [36, 47.2]],
};
const bearing = (from, to) => [stops[from], ...(bends[from + '/' + to] || []), stops[to]];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className)
    node.className = className;
  if (text != null)
    node.textContent = String(text);
  return node;
}

function pawn(player, seat) {
  const p = element('span', 'wb-pawn', seat + 1);
  p.dataset.seat = seat;
  p.title = (seat + 1) + ' 号 · ' + player.name;
  return p;
}

export function renderPlayers({ match, root }) {
  const { players, current } = match.view;
  const strip = element('div', 'wb-seats');
  players.forEach((player, seat) => {
    const card = element('div', 'wb-seat');
    if (!match.finished && seat === current)
      card.setAttribute('aria-current', 'true');
    const heading = element('div', 'wb-seat-heading');
    heading.append(pawn(player, seat), element('strong', 'wb-seat-name', player.name));
    const balance = element('p', 'wb-seat-balance');
    balance.append(element('b', '', player.cash), document.createTextNode(' 贝币'));
    if (Number.isInteger(player.shopCount))
      balance.append(document.createTextNode(' · ' + player.shopCount + ' 铺'));
    card.append(heading, balance);
    const benefits = [
      [player.marketBonus, '赶集加成'], [player.pierBonus, '回港加成'], [player.rentCredit, '店费抵扣'],
    ].filter(([amount]) => amount > 0).map(([amount, label]) => label + ' ' + amount + ' 贝币');
    if (benefits.length)
      card.append(element('small', 'wb-seat-benefits', benefits.join(' · ')));
    const role = roles[player.role];
    if (role && role !== player.name)
      card.append(element('small', 'wb-seat-role', role));
    strip.append(card);
  });
  root.replaceChildren(strip);
}

function drawRoutes(canvas, view) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  function path(points) {
    ctx.beginPath();
    points.forEach(([x, y], i) => {
      x *= canvas.width / 100;
      y *= canvas.height / 100;
      if (i === 0)
        ctx.moveTo(x, y);
      else
        ctx.lineTo(x, y);
    });
  }
  function ink(points, strokes) {
    path(points);
    for (const [color, width, dash] of strokes) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  const lane = [['#4b4029d9', 11], ['#ffe5a8', 7], ['#c08344', 2, [5, 9]]];
  const water = [['#164551cc', 8], ['#fff1bf', 3.6, [8, 9]]];
  for (let i = 0; i < stops.length; i++) {
    const next = (i + 1) % stops.length;
    ink(bearing(i, next), next === 0 ? water : lane);
  }
  for (const route of view.routes || []) {
    const selected = view.routeChoice?.routeId === route.id;
    const inkColor = route.open === false ? '#746b58' : route.id === 'bridge' ? '#98482d' : '#176376';
    ink(bearing(route.from, route.to), [[selected ? '#fff3a3' : '#fff4d9', selected ? 12 : 7.5], [inkColor, 4.5, [7, 9]]]);
  }
  // The printed chevrons give the traveling direction away from the numbered stops.
  for (const [a, b] of [[1, 2], [4, 5], [7, 8], [10, 11], [12, 13], [16, 17], [20, 21], [23, 0]]) {
    const line = bearing(a, b);
    const middle = Math.floor((line.length - 1) / 2);
    const [x, y] = line[middle];
    const [u, v] = line[middle + 1];
    ctx.save();
    ctx.translate((x + u) * canvas.width / 200, (y + v) * canvas.height / 200);
    ctx.rotate(Math.atan2((v - y) * canvas.height, (u - x) * canvas.width));
    ctx.beginPath();
    ctx.moveTo(-4, -4);
    ctx.lineTo(3, 0);
    ctx.lineTo(-4, 4);
    ctx.lineWidth = 3;
    ctx.strokeStyle = a === 23 ? '#fff1bf' : '#784927';
    ctx.stroke();
    ctx.restore();
  }
}

function placeDescription(tile, players, view) {
  let text = descriptions[tile.kind] || '';
  if (tile.kind === 'shop') {
    if (tile.owner == null)
      text = '空铺 · 售价 ' + tile.price + ' 贝币 · 基础店费 ' + tile.rent + ' 贝币';
    else
      text = (players[tile.owner]?.name || '店主') + '的店 · ' + tile.level + ' 级 · 店费 ' + tile.rent + ' 贝币'
        + (tile.upgradeCost > 0 ? ' · 扩建 ' + tile.upgradeCost + ' 贝币' : '');
  }
  const route = view.routes?.find(r => r.from === tile.id);
  if (!route) return text;
  const service = route.parity === 1 ? '奇数轮' : '偶数轮';
  return text + '　' + service + '经过时可走' + route.name + '至' + view.board[route.to].name + '（' + route.fare + ' 贝币）。';
}

function selectStop(scene, index) {
  const tile = scene.view.board[index];
  if (!tile) return;
  if (scene.selected != null)
    scene.buttons[scene.selected]?.setAttribute('aria-pressed', 'false');
  scene.selected = index;
  scene.buttons[index].setAttribute('aria-pressed', 'true');
  if (!scene.details) return;
  const name = element('strong', 'wb-detail-title', tile.name);
  const area = element('span', 'wb-detail-area', tile.group || kindNames[tile.kind]);
  const terms = element('span', 'wb-detail-terms', placeDescription(tile, scene.view.players, scene.view));
  scene.details.replaceChildren(area, name, terms);
  scene.details.hidden = false;
}

function newScene(board, details, match, preview) {
  const section = element('div', 'wb-map');
  section.setAttribute('role', 'group');
  section.setAttribute('aria-label', '鲸湾商街地图，选择地点查看店铺或路线');
  const port = element('div', 'wb-viewport');
  const stage = element('div', 'wb-atlas');
  const canvas = element('canvas', 'wb-routes');
  canvas.width = 1500;
  canvas.height = 960;
  canvas.setAttribute('aria-hidden', 'true');
  stage.append(canvas);
  port.append(stage);

  const zoom = element('button', 'wb-zoom', '＋');
  zoom.type = 'button';
  zoom.setAttribute('aria-pressed', 'false');
  zoom.setAttribute('aria-label', '放大地图');
  zoom.title = '放大地图';

  const toast = element('div', 'wb-toast');
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  const dice = element('div', 'wb-dice-tray');
  dice.hidden = true;
  dice.setAttribute('aria-hidden', 'true');
  const scene = {
    board, details, section, stage, toast, dice, canvas,
    matchId: match.id, preview, view: match.view,
    buttons: [], tokens: [], positions: [], selected: null,
    queue: [], playing: false, lastSeq: null, notified: false, epoch: 0,
  };

  const legend = element('div', 'wb-route-key');
  const streets = element('span', 'wb-key-main', '街道');
  const shortcuts = element('span', 'wb-key-cut', '支线');
  shortcuts.hidden = !match.view.routes?.length;
  legend.append(streets, shortcuts);
  section.append(port, legend, zoom, dice, toast);
  board.replaceChildren(section);

  match.view.board.forEach((tile, i) => {
    const button = element('button', 'wb-tile');
    button.type = 'button';
    button.dataset.tile = i;
    button.dataset.kind = tile.kind;
    button.style.left = stops[i][0] + '%';
    button.style.top = stops[i][1] + '%';
    if (landmarks.has(i))
      button.dataset.landmark = 'true';
    button.dataset.district = String(Math.floor(i / 6));
    const disc = element('span', 'wb-disc', String(i + 1).padStart(2, '0'));
    const label = element('span', 'wb-site-label', tile.name);
    const owner = element('span', 'wb-owner');
    owner.hidden = true;
    button.append(disc, label, owner);
    button.setAttribute('aria-pressed', 'false');
    stage.append(button);
    scene.buttons.push(button);
    button.addEventListener('click', () => selectStop(scene, i));
  });
  for (const route of match.view.routes || []) {
    const label = element('span', 'wb-spur-label', route.name + ' · ' + (route.parity === 1 ? '奇数轮' : '偶数轮'));
    label.dataset.route = route.id;
    stage.append(label);
  }

  zoom.addEventListener('click', () => {
    const zoomed = !section.classList.contains('wb-zoomed');
    section.classList.toggle('wb-zoomed', zoomed);
    zoom.setAttribute('aria-pressed', String(zoomed));
    zoom.textContent = zoomed ? '−' : '＋';
    zoom.title = zoomed ? '还原地图' : '放大地图';
    zoom.setAttribute('aria-label', zoom.title);
    if (zoomed) {
      const [x, y] = stops[scene.selected ?? 0];
      port.scrollLeft = stage.clientWidth * x / 100 - port.clientWidth / 2;
      port.scrollTop = stage.clientHeight * y / 100 - port.clientHeight / 2;
    } else {
      port.scrollLeft = 0;
      port.scrollTop = 0;
    }
  });

  // Horizontal or vertical touch scroll works natively. Desktop drag pans the zoomed sheet.
  let drag = null;
  port.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !section.classList.contains('wb-zoomed') || e.target.closest('button')) return;
    drag = { x: e.clientX, y: e.clientY, left: port.scrollLeft, top: port.scrollTop };
    port.setPointerCapture(e.pointerId);
  });
  port.addEventListener('pointermove', e => {
    if (!drag) return;
    port.scrollLeft = drag.left + drag.x - e.clientX;
    port.scrollTop = drag.top + drag.y - e.clientY;
  });
  port.addEventListener('lostpointercapture', () => { drag = null; });
  scenes.set(board, scene);
  return scene;
}

function positionPawns(scene, positions) {
  scene.positions = [...positions];
  scene.tokens.forEach((token, seat) => {
    const pos = positions[seat];
    if (!stops[pos]) return;
    token.style.left = stops[pos][0] + '%';
    token.style.top = stops[pos][1] + '%';
    const count = positions.filter(p => p === pos).length;
    const index = positions.slice(0, seat).filter(p => p === pos).length;
    token.style.setProperty('--fan-x', (index - (count - 1) / 2) * 9 + 'px');
    token.style.zIndex = String(25 + index);
  });
}

function refreshTiles(scene, view) {
  view.board.forEach((tile, index) => {
    const btn = scene.buttons[index];
    const owner = btn.lastElementChild;
    btn.title = tile.name + ' · ' + placeDescription(tile, view.players, view);
    btn.setAttribute('aria-label', btn.title);
    owner.hidden = tile.owner == null;
    if (tile.owner != null) {
      owner.dataset.seat = tile.owner;
      owner.textContent = (tile.owner + 1) + '·' + tile.level;
    }
    btn.classList.toggle('wb-junction', view.routeChoice?.routeId != null && view.routes?.some(r => r.id === view.routeChoice.routeId && r.from === index));
  });
  while (scene.tokens.length > view.players.length)
    scene.tokens.pop().remove();
  for (let seat = scene.tokens.length; seat < view.players.length; seat++) {
    const player = view.players[seat];
    const token = element('span', 'wb-piece');
    token.dataset.seat = seat;
    token.setAttribute('aria-label', player.name + '的棋子');
    token.title = player.name;
    token.append(element('b', 'wb-piece-body', seat + 1));
    scene.stage.append(token);
    scene.tokens.push(token);
  }
  const key = (view.routes || []).map(r => r.id + '/' + r.open).join() + ':' + (view.routeChoice?.routeId || '');
  if (scene.routeKey !== key) {
    drawRoutes(scene.canvas, view);
    scene.routeKey = key;
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const attached = s => scenes.get(s.board) === s && s.section.isConnected;

function setMotion(scene, active) {
  if (scene.playing === active) return;
  scene.playing = active;
  if (active)
    movingScenes.add(scene);
  else
    movingScenes.delete(scene);
  scene.board.dispatchEvent(new CustomEvent('whale-bay:motion', {
    bubbles: true, detail: { active, matchId: scene.matchId },
  }));
}

function cancelMotion(scene) {
  scene.epoch++;
  scene.queue.length = 0;
  scene.flight?.cancel();
  scene.tokens.forEach(token => token.classList.remove('wb-moving'));
  scene.dice.classList.remove('rolling');
  positionPawns(scene, scene.view.players.map(p => p.position));
  setMotion(scene, false);
}
function cancelActiveAnimations() {
  for (const scene of movingScenes) cancelMotion(scene);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelActiveAnimations();
});
window.addEventListener('pagehide', cancelActiveAnimations);

function cue(scene, kind) {
  if (!attached(scene) || document.hidden) return;
  scene.section.dispatchEvent(new CustomEvent('whale-bay:sound', { bubbles: true, detail: { cue: kind } }));
}

function showDice(scene, values, rolling) {
  scene.dice.replaceChildren();
  for (const value of values || []) {
    const face = element('span', 'wb-die');
    face.dataset.value = String(value);
    const pips = ({ 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] })[value] || [];
    for (const n of pips) {
      const p = element('i');
      p.style.gridArea = (Math.floor((n - 1) / 3) + 1) + '/' + ((n - 1) % 3 + 1);
      face.append(p);
    }
    scene.dice.append(face);
  }
  scene.dice.hidden = !scene.dice.childElementCount;
  scene.dice.classList.toggle('rolling', rolling);
}

function showEvent(scene, entry) {
  const event = entry.event;
  if (!event) return;
  const tag = element('span', 'wb-ticket-type', marks[event.kind] || '港湾消息');
  const title = element('strong', 'wb-ticket-title', event.title);
  const body = element('span', 'wb-ticket-copy', event.body);
  scene.toast.replaceChildren(tag, title, body);
  scene.toast.dataset.kind = event.kind;
  scene.toast.hidden = false;
  const sound = ['buy', 'upgrade', 'rent', 'market'].includes(event.kind) ? event.kind : 'event';
  cue(scene, sound);
  clearTimeout(scene.hideToast);
  scene.hideToast = setTimeout(() => { scene.toast.hidden = true; }, event.kind === 'choice' ? 5200 : 3400);
}

async function travel(scene, entry, epoch, deadline) {
  const { move, seat } = entry;
  const current = () => scene.epoch === epoch && attached(scene) && !document.hidden;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fast = scene.queue.length > 3;
  if (move) {
    scene.toast.hidden = true;
    if (move.kind === 'ferry' || move.kind === 'bridge')
      cue(scene, move.kind);
    if (move.roll) {
      showDice(scene, move.dice || scene.view.dice, !reduced);
      cue(scene, 'roll');
      if (!reduced)
        await sleep(fast ? 160 : 430);
      if (!current()) return;
      scene.dice.classList.remove('rolling');
    }
    const token = scene.tokens[seat];
    let from = move.from;
    for (const to of move.path || []) {
      if (!current()) return;
      if (!reduced && performance.now() < deadline && token) {
        const points = bearing(from, to);
        const duration = fast ? 58 : 115;
        const frames = points.map(([x, y]) => ({ left: x + '%', top: y + '%' }));
        const animation = token.animate(frames, { duration, easing: 'linear' });
        scene.flight = animation;
        token.classList.add('wb-moving');
        cue(scene, 'step');
        await animation.finished.catch(() => { });
      }
      if (!current()) return;
      scene.positions[seat] = to;
      positionPawns(scene, scene.positions);
      from = to;
    }
    token?.classList.remove('wb-moving');
    if (move.path?.length) {
      cue(scene, 'land');
      selectStop(scene, move.path.at(-1));
    }
  }
  if (entry.event)
    showEvent(scene, entry);
  if (scene.queue.length && !reduced)
    await sleep(fast ? 80 : 220);
}

async function playTrail(scene) {
  if (scene.playing) return;
  const epoch = scene.epoch;
  const deadline = performance.now() + 2500;
  setMotion(scene, true);
  try {
    while (scene.queue.length && attached(scene) && scene.epoch === epoch) {
      // A poll can return several completed bot turns. Keep the controls responsive.
      if (performance.now() >= deadline) {
        const last = scene.queue.findLast(frame => frame.event);
        scene.queue.length = 0;
        showDice(scene, scene.view.dice, false);
        if (last)
          showEvent(scene, last);
        break;
      }
      await travel(scene, scene.queue.shift(), epoch, deadline);
    }
  } finally {
    if (scene.epoch === epoch) {
      scene.flight = null;
      scene.tokens.forEach(token => token.classList.remove('wb-moving'));
      if (attached(scene)) {
        positionPawns(scene, scene.view.players.map(p => p.position));
        if (scene.view.finished && !scene.notified) {
          scene.notified = true;
          cue(scene, 'finish');
        }
      }
      setMotion(scene, false);
    }
  }
}

export function renderBoard({ match, board, details, preview = false, live = board.id === 'board' }) {
  const view = match.view;
  let scene = scenes.get(board);
  const fresh = !scene || scene.matchId !== match.id || scene.section.parentElement !== board || scene.preview !== preview;
  if (fresh) {
    if (scene?.playing)
      cancelMotion(scene);
    scene = newScene(board, details, match, preview);
  }
  scene.view = view;
  refreshTiles(scene, view);
  const trail = Array.isArray(view.trail) ? view.trail : [];
  const seq = view.seq ?? 0;
  if (fresh || preview || !live || document.hidden || scene.lastSeq == null || seq < scene.lastSeq) {
    if (scene.playing)
      cancelMotion(scene);
    positionPawns(scene, view.players.map(p => p.position));
    showDice(scene, view.dice, false);
    const landing = view.lastLanding ?? view.players[view.current]?.position ?? 0;
    selectStop(scene, preview && scene.selected != null ? scene.selected : landing);
    scene.notified = view.finished;
  } else if (seq > scene.lastSeq) {
    const changes = trail.filter(item => item.seq > scene.lastSeq);
    scene.queue.push(...changes);
    if (!changes.length && !scene.playing)
      positionPawns(scene, view.players.map(p => p.position));
    if (changes.length)
      void playTrail(scene);
  } else if (!scene.playing) {
    positionPawns(scene, view.players.map(p => p.position));
  }
  scene.lastSeq = seq;
  if (!fresh && scene.selected != null)
    selectStop(scene, scene.selected);
}

export function renderRanking({ match, root }) {
  const { rankings, players } = match.view;
  const heading = element('h3', 'wb-ledger-title', '净资产结算');
  const list = element('ol', 'wb-ledger');
  (rankings || []).forEach((entry, i) => {
    const player = players[entry.seat];
    const row = element('li', 'wb-ledger-row');
    row.append(
      element('span', 'wb-rank', '第 ' + (entry.rank ?? i + 1) + ' 名'),
      pawn(player, entry.seat),
      element('strong', 'wb-ledger-name', player.name),
      element('strong', 'wb-ledger-worth', (entry.worth ?? entry.total) + ' 贝币'),
    );
    list.append(row);
  });
  root.replaceChildren(heading, list);
}
