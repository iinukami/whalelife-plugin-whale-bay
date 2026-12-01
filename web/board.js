/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { pawnForSeat, pawnIcon } from './pawns.js';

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
let visibilityRevision = 0;
let visibleSince = 0;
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

function pawn(match, seat) {
  const p = element('span', 'wb-pawn');
  p.dataset.seat = seat;
  p.title = match.view.players[seat].name;
  p.append(pawnIcon(match, seat));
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
    heading.append(pawn(match, seat), element('strong', 'wb-seat-name', player.name));
    const balance = element('p', 'wb-seat-balance');
    balance.append(element('b', '', player.cash), document.createTextNode(' 贝币'));
    if (player.shopCount > 0) {
      const shops = element('button', 'wb-shop-count', player.shopCount + ' 铺');
      shops.type = 'button';
      shops.setAttribute('aria-label', '在地图上查看' + player.name + '的 ' + player.shopCount + ' 家店铺');
      shops.addEventListener('click', () => {
        for (const map of root.ownerDocument.querySelectorAll('.wb-map')) {
          const scene = scenes.get(map.parentElement);
          if (scene?.matchId === match.id && !scene.preview) {
            openProperties(scene, seat);
            break;
          }
        }
      });
      balance.append(document.createTextNode(' · '), shops);
    } else if (player.shopCount === 0) {
      balance.append(document.createTextNode(' · 0 铺'));
    }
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
  const tile = scene.plots[index];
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
  if (scene.propertySeat != null) {
    const seat = scene.propertySeat;
    const menu = element('nav', 'wb-property-menu');
    menu.setAttribute('aria-label', scene.view.players[seat].name + '的店铺');
    for (const plot of scene.plots.filter(item => item.owner === seat)) {
      const shop = element('button', '', plot.name);
      shop.type = 'button';
      shop.setAttribute('aria-pressed', String(plot.id === index));
      shop.addEventListener('click', () => inspectTile(scene, plot.id, true));
      menu.append(shop);
    }
    scene.details.append(menu);
  }
  scene.details.hidden = false;
}

function openProperties(scene, seat) {
  const owned = scene.plots.filter(plot => plot.owner === seat);
  if (!owned.length) return;
  scene.propertySeat = seat;
  inspectTile(scene, owned[0].id, true);
  const box = scene.section.getBoundingClientRect();
  if (box.bottom < 40 || box.top > innerHeight - 50)
    scene.section.scrollIntoView({block: 'center', behavior: 'instant'});
}

function centerAt(scene, point, smooth = false) {
  if (!point || scene.camera === 'overview') return;
  const {stage, port} = scene;
  port.scrollTo({
    left: stage.clientWidth * point[0] / 100 - port.clientWidth / 2,
    top: stage.clientHeight * point[1] / 100 - port.clientHeight * .55,
    behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
  });
}

function cameraMode(scene, mode) {
  if (scene.camera !== mode) scene.cameraRevision++;
  scene.camera = mode;
  scene.section.dataset.camera = mode;
  scene.section.classList.toggle('wb-zoomed', mode !== 'overview');
  const overview = mode === 'overview';
  scene.zoom.textContent = overview ? '放大地图' : '全岛总览';
  scene.zoom.title = scene.zoom.textContent;
  scene.follow.hidden = scene.preview || mode !== 'browse';
}

function actorPoint(scene) {
  return scene.point || stops[scene.positions[scene.view.current] ?? 0];
}

function inspectTile(scene, tile, keepMenu = false) {
  if (!keepMenu) scene.propertySeat = null;
  if (!scene.preview || scene.camera !== 'overview') {
    cameraMode(scene, 'browse');
    centerAt(scene, stops[tile], true);
  }
  selectStop(scene, tile);
}

function newScene(board, details, match, preview) {
  const section = element('div', preview ? 'wb-map' : 'wb-map wb-playmap');
  section.setAttribute('role', 'group');
  section.setAttribute('aria-label', '鲸湾商街地图，选择地点查看店铺或路线');
  const port = element('div', 'wb-viewport');
  const stage = element('div', 'wb-atlas');
  const canvas = element('canvas', 'wb-routes');
  canvas.width = 1500;
  canvas.height = 960;
  canvas.setAttribute('aria-hidden', 'true');
  stage.append(canvas);
  const svgNS = 'http://www.w3.org/2000/svg';
  const trace = document.createElementNS(svgNS, 'svg');
  trace.setAttribute('class', 'wb-walk-trace');
  trace.setAttribute('viewBox', '0 0 1500 1000');
  trace.setAttribute('preserveAspectRatio', 'none');
  trace.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(svgNS, 'polyline');
  line.setAttribute('vector-effect', 'non-scaling-stroke');
  trace.append(line);
  stage.append(trace);
  port.append(stage);

  const controls = element('div', 'wb-camera-tools');
  const zoom = element('button', 'wb-zoom');
  zoom.type = 'button';
  const follow = element('button', 'wb-follow', '回到行动者');
  follow.type = 'button';
  controls.append(follow, zoom);

  const toast = element('div', 'wb-toast');
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  const dice = element('div', 'wb-dice-tray');
  dice.hidden = true;
  dice.setAttribute('aria-hidden', 'true');
  const scene = {
    board, details, section, stage, port, zoom, follow, toast, dice, canvas, line, cameraRevision:0,
    matchId: match.id, match, preview, view: match.view,
    plots: match.view.board.slice(), point: null, propertySeat: null, generation: visibilityRevision,
    buttons: [], tokens: [], positions: [], selected: null,
    queue: [], playing: false, lastSeq: null, notified: false, epoch: 0,
  };

  const legend = element('div', 'wb-route-key');
  const streets = element('span', 'wb-key-main', '街道');
  const shortcuts = element('span', 'wb-key-cut', '支线');
  shortcuts.hidden = !match.view.routes?.length;
  legend.append(streets, shortcuts);
  section.append(port, legend, controls, dice, toast);
  board.replaceChildren(section);
  cameraMode(scene, preview || board.id !== 'game-board' && board.id !== 'board' ? 'overview' : 'follow');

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
    const sign = element('span', 'wb-sign');
    sign.append(label, owner);
    button.append(disc, sign);
    button.setAttribute('aria-pressed', 'false');
    stage.append(button);
    scene.buttons.push(button);
    button.addEventListener('click', () => inspectTile(scene, i));
  });
  for (const route of match.view.routes || []) {
    const label = element('span', 'wb-spur-label', route.name + ' · ' + (route.parity === 1 ? '奇数轮' : '偶数轮'));
    label.dataset.route = route.id;
    stage.append(label);
  }

  zoom.addEventListener('click', () => {
    scene.propertySeat = null;
    cameraMode(scene, scene.camera === 'overview' ? preview ? 'browse' : 'follow' : 'overview');
    if (scene.camera === 'overview') port.scrollTo(0, 0);
    else centerAt(scene, preview ? stops[scene.selected ?? 0] : actorPoint(scene));
    if (scene.selected != null) selectStop(scene, scene.selected);
  });
  follow.addEventListener('click', () => {
    scene.propertySeat = null;
    cameraMode(scene, 'follow');
    centerAt(scene, actorPoint(scene), true);
    selectStop(scene, scene.positions[scene.playing ? scene.actor : scene.view.current] ?? 0);
  });

  // A tap inspects a shop; actual movement or a wheel gesture takes the camera out of follow mode.
  let drag = null;
  let suppressClick = false;
  const releaseFollow = () => {
    if (scene.camera === 'follow') cameraMode(scene, 'browse');
  };
  port.addEventListener('wheel', releaseFollow, { passive:true });
  port.addEventListener('touchmove', releaseFollow, { passive:true });
  port.addEventListener('pointerdown', e => {
    suppressClick = false;
    if (e.pointerType !== 'mouse' || e.button !== 0 || scene.camera === 'overview') return;
    drag = { x: e.clientX, y: e.clientY, left: port.scrollLeft, top: port.scrollTop, id:e.pointerId };
  });
  port.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id || !(e.buttons & 1)) { drag = null; return; }
    if (!suppressClick) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      suppressClick = true;
      releaseFollow();
      port.setPointerCapture(e.pointerId);
    }
    port.scrollLeft = drag.left + drag.x - e.clientX;
    port.scrollTop = drag.top + drag.y - e.clientY;
  });
  port.addEventListener('pointerup', () => { drag = null; });
  port.addEventListener('lostpointercapture', () => { drag = null; });
  port.addEventListener('click', e => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
  }, true);
  scene.resize = new ResizeObserver(() => {
    if (scene.camera === 'follow') centerAt(scene, actorPoint(scene));
  });
  scene.resize.observe(port);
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
    token.style.setProperty('--fan-index', index - (count - 1) / 2);
    token.style.zIndex = String(seat === scene.actor ? 40 : 25 + index);
  });
}

function paintTile(scene, tile) {
  const {view} = scene;
  const btn = scene.buttons[tile.id];
  const sign = btn.querySelector('.wb-owner');
  const mine = tile.owner != null && view.players[tile.owner]?.role === 'human';
  btn.title = tile.name + ' · ' + placeDescription(tile, view.players, view);
  btn.setAttribute('aria-label', btn.title);
  btn.classList.toggle('wb-owned', tile.owner != null);
  btn.classList.toggle('wb-mine', mine);
  sign.hidden = tile.owner == null;
  if (!sign.hidden) {
    btn.style.setProperty('--owner-color', pawnForSeat(scene.match, tile.owner).color);
    sign.textContent = (mine ? '我的' : view.players[tile.owner]?.name || '店主') + ' · ' + tile.level + '级';
  }
  btn.classList.toggle('wb-junction', view.routeChoice?.routeId != null && view.routes?.some(r => r.id === view.routeChoice.routeId && r.from === tile.id));
}

function syncPlots(scene) {
  scene.plots = scene.view.board.slice();
  for (const tile of scene.plots) paintTile(scene, tile);
}

window.addEventListener('whale-bay:pawns-changed', () => {
  for (const map of document.querySelectorAll('.wb-map')) {
    const scene = scenes.get(map.parentElement);
    if (scene) for (const tile of scene.plots) if (tile.owner != null) paintTile(scene, tile);
  }
});

function setupPieces(scene, match) {
  const {view} = match;
  while (scene.tokens.length > view.players.length)
    scene.tokens.pop().remove();
  for (let seat = scene.tokens.length; seat < view.players.length; seat++) {
    const player = view.players[seat];
    const token = element('span', 'wb-piece');
    token.dataset.seat = seat;
    token.setAttribute('aria-label', player.name + '的棋子');
    token.title = player.name;
    const body = element('span', 'wb-piece-body');
    body.append(pawnIcon(match, seat));
    token.append(body, element('span', 'wb-piece-name', player.name));
    scene.stage.append(token);
    scene.tokens.push(token);
  }
  const key = (view.routes || []).map(r => r.id + '/' + r.open).join() + ':' + (view.routeChoice?.routeId || '');
  if (scene.routeKey !== key) {
    drawRoutes(scene.canvas, view);
    scene.routeKey = key;
  }
}

function highlightActor(scene, seat) {
  scene.actor = seat;
  scene.tokens.forEach((token, i) => {
    token.classList.toggle('wb-current', i === seat);
    if (i === seat) token.style.zIndex = '40';
  });
}

function clearTrail(scene) {
  scene.line.removeAttribute('points');
  scene.buttons.forEach(button => button.classList.remove('wb-visited', 'wb-footfall', 'wb-next-stop', 'wb-new-shop'));
  for (const token of scene.tokens) {
    token.style.removeProperty('--walk-lift');
    token.querySelector('.wb-piece-name').textContent = token.title;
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
  clearTrail(scene);
  scene.tokens.forEach(token => token.classList.remove('wb-moving'));
  scene.dice.classList.remove('rolling');
  positionPawns(scene, scene.view.players.map(p => p.position));
  syncPlots(scene);
  scene.point = null;
  highlightActor(scene, scene.view.current);
  setMotion(scene, false);
}
function cancelActiveAnimations() {
  visibilityRevision++;
  for (const scene of movingScenes) cancelMotion(scene);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelActiveAnimations();
  else visibleSince = Date.now();
});
window.addEventListener('pagehide', cancelActiveAnimations);
window.addEventListener('pageshow', event => {
  if (event.persisted) visibleSince = Date.now();
});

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

function reportStep(scene, entry, phase, tile, step, total, text) {
  scene.board.dispatchEvent(new CustomEvent('whale-bay:step', { bubbles: true, detail: {
    matchId:scene.matchId, seq:entry.seq, seat:entry.seat, round:entry.round ?? scene.view.round,
    phase, tile, step, total, text,
  } }));
}

// Frame both ends of an ordinary block. A pawn can cross the screen before the
// camera needs to pan. Long harbour crossings still keep the actor in view.
function frameBlock(scene, destination) {
  const {port, stage} = scene;
  const before = [port.scrollLeft, port.scrollTop];
  const size = [port.clientWidth, port.clientHeight];
  const world = [stage.clientWidth, stage.clientHeight];
  const after = destination.map((percent, axis) => {
    const end = world[axis] * percent / 100;
    const relative = (end - before[axis]) / size[axis];
    if (relative >= (axis ? .31 : .23) && relative <= .78) return before[axis];
    return Math.max(0, Math.min(world[axis] - size[axis], end - size[axis] * (axis ? .58 : .5)));
  });
  return {before, after, size, world, revision:scene.cameraRevision};
}

function trackBlock(scene, framing, point, progress) {
  const t = progress * progress * (3 - 2 * progress);
  const [left, top] = point.map((percent, axis) => {
    const {before, after, world, size} = framing;
    const desired = before[axis] + (after[axis] - before[axis]) * t;
    const where = world[axis] * percent / 100;
    return Math.max(where - size[axis] * .88, Math.min(desired, where - size[axis] * (axis ? .22 : .12)));
  });
  scene.port.scrollTo({left, top, behavior:'instant'});
}

function tracePoint([x, y]) { return (x * 15).toFixed(1) + ',' + (y * 10).toFixed(1); }

// Each block uses the printed street geometry. The arc lifts the piece itself
// while its shadow, footprint and the visited route remain on the pavement.
function walkBlock(scene, token, points, prefix, fast, current) {
  const {clientWidth, clientHeight} = scene.stage;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [u, v] = points[i];
    lengths.push(lengths[i - 1] + Math.hypot((u - x) * clientWidth / 100, (v - y) * clientHeight / 100));
  }
  const distance = lengths.at(-1);
  const duration = (fast ? 260 : 355) + Math.min(fast ? 480 : 770, distance * (fast ? .72 : .96));
  const path = points.map(tracePoint);
  const destination = points.at(-1);
  let frame = frameBlock(scene, destination);
  let progressStart = 0;
  const start = performance.now();
  return new Promise(resolve => {
    function advance(now) {
      if (!current()) { resolve(); return; }
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      const travelled = progress * distance;
      let i = 1;
      while (i < lengths.length - 1 && travelled > lengths[i]) i++;
      const fraction = (travelled - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
      const [x, y] = points[i - 1], [u, v] = points[i];
      const point = [x + (u - x) * fraction, y + (v - y) * fraction];
      scene.point = point;
      token.style.left = point[0] + '%';
      token.style.top = point[1] + '%';
      token.style.setProperty('--walk-lift', (-Math.sin(progress * Math.PI) * (fast ? 10 : 16)).toFixed(2) + 'px');
      scene.line.setAttribute('points', prefix.concat(path.slice(1,i), tracePoint(point)).join(' '));
      if (scene.camera === 'follow') {
        if (frame.revision !== scene.cameraRevision) {
          frame = frameBlock(scene, destination);
          progressStart = progress;
        }
        trackBlock(scene, frame, point, (progress - progressStart) / (1 - progressStart || 1));
      }
      if (progress === 1) resolve();
      else requestAnimationFrame(advance);
    }
    requestAnimationFrame(advance);
  });
}

function revealPurchase(scene, entry) {
  const event = entry.event;
  if (event?.kind !== 'buy' && event?.kind !== 'upgrade') return;
  const index = entry.shop?.id ?? event.tile;
  const previous = scene.plots[index];
  const level = entry.shop?.level ?? (event.kind === 'buy' ? 1 : previous.level + 1);
  const owner = entry.shop?.owner ?? entry.seat;
  // Several purchases may arrive in a single poll. Raise each sign at its own
  // moment; the final public board will refresh rents and corresponding details.
  const final = scene.view.board[index];
  const plot = final.owner === owner && final.level === level ? final : { ...previous, owner, level };
  scene.plots[index] = plot;
  paintTile(scene, plot);
  scene.buttons[index].classList.add('wb-new-shop');
  if (scene.selected === index) selectStop(scene, index);
}

function flashBalances(scene, changes) {
  if (!changes?.length) return;
  for (const {seat, delta} of changes) {
    const token = scene.tokens[seat];
    if (!token || !delta) continue;
    token.querySelector('.wb-float-cash')?.remove();
    const chip = element('span', 'wb-float-cash', (delta > 0 ? '＋' : '−') + Math.abs(delta));
    chip.dataset.flow = delta > 0 ? 'in' : 'out';
    token.append(chip);
    setTimeout(() => chip.remove(), 1600);
  }
}

async function travel(scene, entry, epoch) {
  const { move, seat } = entry;
  const current = () => scene.epoch === epoch && attached(scene) && !document.hidden;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fast = scene.queue.length > 3;
  const total = move?.path?.length ?? 0;
  const player = scene.view.players[seat].name;
  let tile = move?.from ?? scene.positions[seat];
  const nameAt = index => scene.plots[index]?.name || '';
  highlightActor(scene, seat);
  scene.point = stops[tile];
  clearTrail(scene);
  if (scene.camera === 'follow') {
    const {before, after} = frameBlock(scene, scene.point);
    if (before[0] !== after[0] || before[1] !== after[1]) centerAt(scene, scene.point);
  }
  if (move) {
    scene.toast.hidden = true;
    const token = scene.tokens[seat];
    if (move.roll) {
      const values = move.dice || scene.view.dice;
      reportStep(scene, entry, 'roll', tile, 0, total, player + '掷出 ' + values.join(' + ') + '，从' + nameAt(tile) + '出发。');
      showDice(scene, values, !reduced);
      cue(scene, 'roll');
    } else {
      const way = move.kind === 'ferry' ? '搭船横渡' : move.kind === 'bridge' ? '穿过栈桥' : '沿街步行';
      reportStep(scene, entry, 'roll', tile, 0, total, player + '从' + nameAt(tile) + way + '。');
      if (move.kind === 'ferry' || move.kind === 'bridge') cue(scene, move.kind);
    }
    await sleep(fast ? 330 : 530);
    if (!current()) return;
    scene.dice.classList.remove('rolling');
    token?.classList.add('wb-moving');
    scene.buttons[tile]?.classList.add('wb-visited');
    const trace = [tracePoint(stops[tile])];
    const label = token.querySelector('.wb-piece-name');
    for (let i = 0; i < total; i++) {
      const to = move.path[i];
      if (!current()) return;
      const points = bearing(tile, to);
      const next = scene.buttons[to];
      next.classList.add('wb-next-stop');
      label.textContent = player + ' · ' + (i + 1) + '/' + total + ' 步';
      if (reduced) {
        // Keep each stop on screen for a beat without bobbing the piece or sweeping the map.
        await sleep(fast ? 275 : 390);
        if (!current()) return;
        if (scene.camera === 'follow') {
          const framing = frameBlock(scene, stops[to]);
          trackBlock(scene, framing, stops[to], 1);
        }
      } else {
        await walkBlock(scene, token, points, trace, fast, current);
        if (!current()) return;
      }
      cue(scene, 'step');
      next.classList.remove('wb-next-stop');
      trace.push(...points.slice(1).map(tracePoint));
      scene.line.setAttribute('points', trace.join(' '));
      scene.buttons[tile]?.classList.remove('wb-footfall');
      scene.buttons[to].classList.add('wb-visited', 'wb-footfall');
      scene.positions[seat] = to;
      positionPawns(scene, scene.positions);
      scene.point = stops[to];
      tile = to;
      reportStep(scene, entry, 'step', tile, i + 1, total, player + '走到' + nameAt(tile) + ' · ' + (i + 1) + '/' + total + ' 步');
      if (!reduced && i + 1 < total) await sleep(fast ? 80 : 150);
    }
    token?.classList.remove('wb-moving');
    if (!current()) return;
    if (total) {
      label.textContent = player + ' · 抵达';
      cue(scene, 'land');
      if (scene.camera !== 'browse') selectStop(scene, tile);
      reportStep(scene, entry, 'land', tile, total, total, player + '停在' + nameAt(tile) + '。');
      await sleep(fast ? 255 : 460);
    }
  }
  if (!current()) return;
  revealPurchase(scene, entry);
  flashBalances(scene, entry.cashChanges);
  if (entry.event) {
    showEvent(scene, entry);
    const result = (entry.cashChanges || []).map(({seat:who,delta}) =>
      scene.view.players[who].name + (delta > 0 ? ' ＋' : ' −') + Math.abs(delta) + ' 贝币').join('　');
    if (result) scene.toast.append(element('span', 'wb-ticket-amounts', result));
    reportStep(scene, entry, 'event', entry.event.tile, total, total, result || entry.event.body);
  }
  if (scene.queue.length) await sleep(entry.event ? fast ? 340 : 620 : 160);
}

function syncScene(scene, selectCurrent = false) {
  const {view} = scene;
  syncPlots(scene);
  highlightActor(scene, view.current);
  positionPawns(scene, view.players.map(p => p.position));
  for (const token of scene.tokens) token.querySelector('.wb-piece-name').textContent = token.title;
  scene.point = null;
  if (scene.camera === 'follow') centerAt(scene, actorPoint(scene), !selectCurrent);
  if (scene.selected == null || scene.camera === 'follow') {
    selectStop(scene, view.players[view.current]?.position ?? view.lastLanding ?? 0);
  } else selectStop(scene, scene.selected);
}

async function playTrail(scene) {
  if (scene.playing) return;
  const epoch = scene.epoch;
  setMotion(scene, true);
  try {
    while (scene.queue.length && attached(scene) && scene.epoch === epoch)
      await travel(scene, scene.queue.shift(), epoch);
  } finally {
    if (scene.epoch === epoch) {
      scene.tokens.forEach(token => token.classList.remove('wb-moving'));
      if (attached(scene)) {
        syncScene(scene);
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
    if (scene) {
      if (scene.playing) cancelMotion(scene);
      scene.resize.disconnect();
      clearTimeout(scene.hideToast);
    }
    scene = newScene(board, details, match, preview);
  }
  scene.match = match;
  scene.view = view;
  setupPieces(scene, match);
  const seq = view.seq ?? 0;
  const changes = (view.trail ?? []).filter(item => item.seq > (scene.lastSeq ?? seq));
  const gap = seq > scene.lastSeq && changes[0]?.seq !== scene.lastSeq + 1;
  // A host may deduplicate the identical snapshot when its tab returns to the
  // foreground. Do not consume its next *new* roll as a background update.
  let missedWhileHidden = scene.generation !== visibilityRevision;
  if (missedWhileHidden && changes.length && visibleSince) {
    const actions = (match.events || []).filter(note => note.kind === 'action').slice(-changes.length);
    if (actions.length === changes.length && actions.every(note => Date.parse(note.at) >= visibleSince))
      missedWhileHidden = false;
  }
  const reset = fresh || preview || !live || document.hidden || scene.lastSeq == null ||
    missedWhileHidden || seq < scene.lastSeq || gap;
  scene.generation = visibilityRevision;
  scene.lastSeq = seq;
  if (reset) {
    if (scene.playing) cancelMotion(scene);
    clearTrail(scene);
    syncScene(scene, true);
    showDice(scene, view.dice, false);
    scene.toast.hidden = true;
    scene.notified = view.finished;
  } else if (changes.length) {
    scene.queue.push(...changes);
    void playTrail(scene);
  }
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
      pawn(match, entry.seat),
      element('strong', 'wb-ledger-name', player.name),
      element('strong', 'wb-ledger-worth', (entry.worth ?? entry.total) + ' 贝币'),
    );
    list.append(row);
  });
  root.replaceChildren(heading, list);
}
