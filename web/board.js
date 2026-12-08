/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { pawnForSeat, pawnIcon } from './pawns.js';
import { landingCash, seatCall } from './feedback.js';
import { atlasLayout } from './atlas-layout.js';

const roles = { human: '玩家', whale: '受邀 AI', bot: '机器人' };
const kindNames = { pier: '码头', event: '港湾事件', market: '集市', shop: '铺面' };
const descriptions = {
  pier: '经过或抵达码头可以领取营业款。',
  market: '抵达集市可领取经营收益，也能在这里购买道具。',
  event: '在这处地标会遇到港湾事件。',
};
const marks = { reward: '收款', cost: '支出', rent: '租金', buy: '开店', buyout: '收购', upgrade: '扩建', supplies:'补给', choice: '港湾事件', market: '赶集', pier: '回港' };
const shopStories = {
  1: '窗口的黄铜夹上挂着下一班船的票。起雾时，售票人凭汽笛声翻牌。',
  2: '第一锅鱼丸给赶早船的人。汤勺敲两下锅沿，排队的水手就把碗递了过来。',
  4: '老板把一撮盐撒在刨冰尖上。靠窗那张方桌，午后总能吹到穿堂风。',
  5: '船还没靠岸，烤炉已经烧热。面包师把长面包烤得皮厚，好让水手带去远航。',
  7: '花盆是渔船带回来的大贝壳。买花的人挑好一盆，店主就用旧网绳打个提手。',
  9: '窗下拉着半张还没补好的渔网。老师傅手里的木梭来回穿，把破洞织得几乎认不出。',
  10: '一排酱缸沿墙晒太阳。雨点刚落，隔壁的孩子就跑来帮忙扣上竹盖。',
  11: '黑板上每天只写今早上岸的鱼。鱼贩收完摊，会从后门端走留给他的那碗汤。',
  13: '门旁的抽屉专放旧海图。有些礁石没印在纸上，是回来换书的船长用铅笔添的。',
  14: '工匠把潮水磨圆的玻璃按颜色分进木格。稀罕的钴蓝色，要攒好久才够做一盏灯。',
  16: '夜班守塔人下楼时，炉上还有一壶热茶。窗纸会随着灯塔的转动，一阵亮一阵暗。',
  17: '门里的墙上贴着同一块礁石的四季照片。拍全家福时，摄影师会等浪花刚好翻白。',
  19: '橱窗边留着一副耳机。掌柜翻动旧唱片时，熟客能从第一声沙沙响认出曲子。',
  21: '卷尺挂在旧桅杆钩上。裁缝补完大帆，总把剩下的小块帆布缝成耐磨的口袋。',
  22: '陶碗还软的时候，师傅拿一截麻绳在碗沿轻轻滚过。烧好后就有了一圈小浪。',
  23: '客房钥匙各系着一枚木头小船。晚归的人轻轻摇门绳，柜台后的铃就会响。',
};
const landmarks = new Set([0, 6, 12, 18]);
const scenes = new WeakMap();
const movingScenes = new Set();
let visibilityRevision = 0;
let visibleSince = 0;
let preferredMapStyle = 'art';

// Roof silhouettes, shop colours and the pictograms painted on the front wall.
// The ground floor stays at the street even as the upper storeys grow.
const shopfronts = {
  1:  ['kiosk', '#378a92', 'M2 4h12v2a2 2 0 0 0 0 4v2H2v-2a2 2 0 0 0 0-4z M10 5v2m0 2v2'],
  2:  ['awning', '#c56041', 'M4 14 12 2 M4 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M8 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
  4:  ['awning', '#4d9bad', 'M3 8h10L8 15z M4 8a4 4 0 1 1 8 0'],
  5:  ['gable', '#ba7445', 'M2 9C2 5 5 3 9 3c4 0 5 3 5 6l-1 3H3z M6 5l1 3m3-4 1 3'],
  7:  ['awning', '#af6481', 'M8 10v5m0-3 3-2 M8 4C3-1 2 6 5 7c-4 3 2 6 3 2 3 4 7 0 3-2 4-2 1-7-3-3z'],
  9:  ['shed', '#45816e', 'M2 2h12L10 13H6z M4 3l6 8m1-8L6 10m-2-4h8m-7 3h6'],
  10: ['gable', '#976b43', 'M4 3h8m-2 1v2c5 2 4 7 1 8H5C2 11 3 8 6 6V4 M5 9h6'],
  11: ['awning', '#4b8597', 'M2 7h12c-1 6-11 6-12 0z M5 14h6 M7 4l3-3m1 3 3-3'],
  13: ['gable', '#657ba3', 'M1 4c3-1 5 0 7 2 2-2 5-3 7-2v8c-3-1-5 0-7 2-2-2-4-3-7-2z M8 6v8'],
  14: ['shed', '#529692', 'M5 2h6l-1 4 3 5-5 3-5-3 3-5z M6 7h4'],
  16: ['kiosk', '#819157', 'M2 7h9v3c-1 4-8 4-9 0z M11 8h3c1 3-1 4-3 4 M3 15h9 M5 5c-2-2 2-2 0-4'],
  17: ['gable', '#85769a', 'M1 5h4l1-2h5l1 2h3v8H1z M6 9a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0'],
  19: ['kiosk', '#9c647b', 'M8 2a6 6 0 1 0 .1 0z M8 6a2 2 0 1 0 .1 0z M3 9q0 2 2 3'],
  21: ['shed', '#a66c50', 'M3 2l9 12 M13 2 4 14 M3 10a2 2 0 1 0 .1 0z M12 10a2 2 0 1 0 .1 0z'],
  22: ['gable', '#6d8e9d', 'M5 2h6l-2 4c7 4 4 8-1 8s-8-4-1-8z M4 9h8'],
  23: ['inn', '#8c6c91', 'M2 3v11m12-6v6 M2 10h12V7H7v3 M4 6h2v2H4z'],
};

function paintStorefront(canvas, tile, ownerColor, mine) {
  const level = tile.level || 0;
  const appearance = [level, ownerColor, mine].join('/');
  if (canvas.dataset.appearance === appearance) return;
  canvas.dataset.appearance = appearance;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(2,0,0,2,0,0);
  ctx.clearRect(0,0,48,52);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const [roof, trim, emblem] = shopfronts[tile.id] || shopfronts[1];
  const ink = '#364840';
  function paint(path, fill, outline = ink, width = 1.35) {
    const shape = new Path2D(path);
    if (fill) { ctx.fillStyle = fill; ctx.fill(shape); }
    if (outline) { ctx.strokeStyle = outline; ctx.lineWidth = width; ctx.stroke(shape); }
  }
  paint('M3 45 36 44l9 3-7 3H8z', '#333c3966', null);
  paint('M7 33h27l7-4v15l-7 3H7z', '#edd7a5');
  paint('M34 32l7-3v15l-7 3z', '#a99971');
  paint('M5 45h30l8-3v3l-8 3H5z', ownerColor || '#8b7759');
  // The two upper storeys have physical windows, in addition to the level on the sign.
  const extra = Math.max(0, level - 1) * 4;
  if (extra) {
    ctx.fillStyle = '#f6e4b8';
    ctx.fillRect(7, 22-extra, 27, 11+extra);
    paint('M7 ' + (22-extra) + 'v11h27V' + (22-extra), null);
    ctx.fillStyle = '#45665f';
    for (let i=0;i<level-1;i++) for (let x=11;x<32;x+=7) ctx.fillRect(x, 28-i*4, 4, 2.5);
  }
  ctx.save();
  ctx.translate(0,-extra);
  if (roof === 'awning') {
    paint('M5 30 9 19l27-2 6 8-8 6z', trim);
    for (const x of [9,19,29]) paint('M'+x+' 29l3-9 4-.3-2 9z', '#fff1c9', null);
    paint('M5 29h29l8-4v4l-8 4H5z', trim);
  } else if (roof === 'shed') {
    paint('M7 29V18l8 4v-8l9 6v-8l11 7 6-2v13l-7 3z', trim);
    paint('M10 22l3 2m5-5 4 3m5-4 5 3', null, '#fff0c9');
  } else if (roof === 'inn') {
    paint('M4 31 10 15l22-3 9 9 2 6-9 4z', trim);
    paint('M13 25v-5l3-3 3 2v5z M24 24v-6l3-3 3 3v5z', '#fff2c8');
  } else if (roof === 'kiosk') {
    paint('M3 29 11 24l9-11 12 5 4 5 8 2-10 6z', trim);
    paint('M20 14l-4 11m5-11 7 10', null, '#fff0c9');
    paint('M20 13v-3', null, ink, 2);
  } else {
    paint('M4 29 17 15l13-2 13 11-9 6-16-12-9 12z', trim);
    paint('M10 30l8-10 11 10z', '#f8e3b2');
    paint('M16 26h4', null, trim, 2);
  }
  ctx.restore();
  paint('M24 45V34l7-1v12z', '#3d605d');
  paint('M26 36h3v4h-3z', '#b1d0bb', null);
  paint('M8 33h15v11H8z', '#fff4cf', '#8c785b', .9);
  ctx.save(); ctx.translate(9,32.4); ctx.scale(.78,.78);
  paint(emblem, null, '#394f49', 1.65);
  ctx.restore();
  if (ownerColor) {
    const y = 10-extra;
    paint('M32 19V'+y, null, ink, 1.8);
    paint('M32 '+y+'h12l-3 3 3 3H32z', ownerColor, '#fff5cd', 1.1);
    if (mine) paint('M34 '+(y+2.8)+'l1.4 1.4 3-2.8', null, '#fff9dc', 1.3);
  }
}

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

function setShopCount(slot, count, name, matchId) {
  if (!Number.isInteger(count) || slot.dataset.count === String(count)) return;
  slot.dataset.count = count;
  if (!count) {
    slot.replaceChildren(document.createTextNode('0 铺'));
    return;
  }
  let button = slot.querySelector('button');
  if (!button) {
    button = element('button', 'wb-shop-count');
    button.type = 'button';
    button.addEventListener('click', () => {
      const boards = [...slot.ownerDocument.querySelectorAll('.wb-playmap')].map(map => scenes.get(map.parentElement))
        .filter(item => item?.matchId === matchId);
      const scene = boards.find(item => item.live) ?? boards[0];
      if (scene) openProperties(scene, Number(slot.dataset.shopSeat));
    });
    slot.replaceChildren(button);
  }
  button.textContent = count + ' 铺';
  button.setAttribute('aria-label', '在地图上查看' + name + '的 ' + count + ' 家店铺');
}

export function renderPlayers({ match, root }) {
  const { players, current } = match.view;
  const strip = element('div', 'wb-seats');
  strip.dataset.matchId = match.id;
  const scene = [...root.ownerDocument.querySelectorAll('.wb-playmap')].map(map => scenes.get(map.parentElement))
    .find(item => item?.live && item.matchId === match.id);
  players.forEach((player, seat) => {
    const card = element('div', 'wb-seat');
    card.dataset.seatCard = seat;
    const out = scene ? scene.eliminated.has(seat) : Boolean(player.eliminated);
    if (!out && !match.finished && seat === current)
      card.setAttribute('aria-current', 'true');
    const heading = element('div', 'wb-seat-heading');
    const badge = element('small', 'wb-out', '出局');
    badge.hidden = !out;
    heading.append(pawn(match, seat), element('strong', 'wb-seat-name', player.name), badge);
    const balance = element('p', 'wb-seat-balance');
    const cash = element('b', '', scene?.balances[seat] ?? player.cash);
    cash.dataset.cashSeat = seat;
    balance.append(cash, document.createTextNode(' 贝币'));
    const count = scene ? scene.plots.filter(plot => plot.owner === seat).length : player.shopCount;
    if (Number.isInteger(count)) {
      const shops = element('span');
      shops.dataset.shopSeat = seat;
      setShopCount(shops, count, player.name, match.id);
      balance.append(document.createTextNode(' · '), shops);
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

// The host can publish several turns at once. Expose only the seats the board
// has actually drawn so a second view can follow the same movement and receipts.
export function playbackFrame(board, matchId) {
  const scene = scenes.get(board);
  if (!scene?.playing || scene.matchId !== matchId) return null;
  const shopCounts = scene.positions.map(() => 0);
  for (const plot of scene.plots) if (plot.owner != null) shopCounts[plot.owner]++;
  return {
    current:scene.actor, round:scene.round, board:scene.plots,
    players:scene.positions.map((position, seat) => ({
      position, cash:scene.balances[seat], shopCount:shopCounts[seat], eliminated:scene.eliminated.has(seat),
    })),
  };
}

function landmarkName(tile) {
  return tile.id + '号 ' + tile.name;
}

export function routeChoices(view) {
  const fork = view.routeChoice;
  const route = fork && view.routes?.find(item => item.id === fork.routeId);
  if (!route) return [];
  // A fare that spends the player's last coin ends the turn at the junction.
  const outAtJunction = view.players[view.current].cash === route.fare;
  const end = outAtJunction ? route.from : fork.shortcutTo;
  return [
    {id:'street', end:fork.streetTo, label:'沿街步行 → ' + landmarkName(view.board[fork.streetTo]), cost:'免费'},
    {id:route.id, end, label:route.name + ' → ' + landmarkName(view.board[end]),
      cost:route.fare + ' 贝币' + (outAtJunction ? '（付清后在岔口出局）' : '')},
  ];
}

function drawRoutes(scene) {
  const {canvas, view, match, plots} = scene;
  const {stops, bearing} = scene.layout;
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
  for (let i = 0; i < stops.length; i++) {
    const tile = plots[i];
    if (tile.owner == null || !(tile.chain?.length > 1)) continue;
    let next = (i + 1) % stops.length;
    const points = [...bearing(i, next)];
    while (plots[next].kind !== 'shop') {
      const after = (next + 1) % stops.length;
      points.push(...bearing(next, after).slice(1));
      next = after;
    }
    if (next !== i && tile.chain.includes(next) && plots[next].owner === tile.owner)
      ink(points, [['#533f30', 21], ['#ffedbe', 18], [pawnForSeat(match, tile.owner).color, 15]]);
  }
  for (let i = 0; i < stops.length; i++) ink(bearing(i,(i+1)%stops.length), lane);
  for (const route of view.routes || []) {
    const selected = view.routeChoice?.routeId === route.id;
    const inkColor = route.open === false ? '#746b58' : route.id === 'bridge' ? '#98482d' : '#176376';
    ink(bearing(route.from, route.to), [[selected ? '#fff3a3' : '#fff4d9', selected ? 12 : 7.5], [inkColor, 4.5, [7, 9]]]);
    if (selected && !scene.playing) {
      for (const {id, end} of routeChoices(view)) {
        const street = id === 'street';
        let from = route.from;
        const path = [];
        for (let step=0; from !== end && step < stops.length; step++) {
          const to = !step && !street ? route.to : (from + 1) % stops.length;
          path.push(...bearing(from,to));
          from = to;
        }
        if (path.length) ink(path, [['#fff9e7',10], [street ? '#934020' : '#146778',6,street ? [] : [9,5]]]);
      }
    }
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
      text = '空铺 · 售价 ' + tile.price + ' 贝币 · 单铺租金 ' + tile.rent + ' 贝币';
    else {
      text = (players[tile.owner]?.name || '店主') + '的店 · ' + tile.level + ' 级 · 单铺租金 ' + tile.rent + ' 贝币';
      if (tile.chain?.length > 1)
        text += ' · ' + tile.chain.length + ' 家连铺合收 ' + tile.chainRent + ' 贝币';
      if (tile.buyoutPrice > 0) text += ' · 收购价 ' + tile.buyoutPrice + ' 贝币';
      if (tile.upgradeCost > 0) text += ' · 扩建 ' + tile.upgradeCost + ' 贝币';
    }
  }
  const route = view.routes?.find(r => r.from === tile.id);
  if (!route) return text;
  const service = route.parity === 1 ? '奇数轮' : '偶数轮';
  return text + '　' + service + '经过时可走' + route.name + '至' + landmarkName(view.board[route.to]) + '（' + route.fare + ' 贝币）。';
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
  const area = element('span', 'wb-detail-area', (tile.group || kindNames[tile.kind]) + ' · 第 ' + tile.id + ' 格');
  const terms = element('span', 'wb-detail-terms', placeDescription(tile, scene.view.players, scene.view));
  scene.details.replaceChildren(area, name, terms);
  if (scene.inspected === index && shopStories[index]) {
    const story = element('span', 'wb-detail-story', shopStories[index]);
    name.after(story);
  }
  if (scene.propertySeat != null && !scene.plots.some(plot => plot.owner === scene.propertySeat))
    scene.propertySeat = null;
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
  const x = stage.clientWidth * point[0] / 100;
  let focusX = port.clientWidth / 2;
  if (scene.board.id === 'game-board' && scene.camera === 'follow' && scene.view.phase === 'roll' &&
      scene.view.players[scene.view.current]?.role === 'human' && matchMedia('(max-width:698px) and (orientation:portrait)').matches) {
    // The roll button occupies the center of the portrait map. Keep the waiting pawn
    // alongside it, using the right side when the atlas can no longer pan to the left slot.
    const inset = port.clientWidth * .2;
    focusX = x <= stage.clientWidth - port.clientWidth + inset ? inset : port.clientWidth - inset;
  }
  port.scrollTo({
    left: x - focusX,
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
  scene.section.style.setProperty('--map-zoom', scene.scale);
  scene.less.disabled = overview;
  scene.more.disabled = !overview && scene.scale >= 2.6;
  scene.zoom.textContent = overview ? '放大地图' : '全岛总览';
  scene.zoom.title = scene.zoom.textContent;
  scene.follow.hidden = scene.preview || mode !== 'browse';
}

function actorPoint(scene) {
  return scene.point || scene.layout.stops[scene.positions[scene.view.current] ?? 0];
}

function inspectTile(scene, tile, keepMenu = false) {
  scene.inspected = tile;
  if (!keepMenu) scene.propertySeat = null;
  if (!scene.preview || scene.camera !== 'overview') {
    cameraMode(scene, 'browse');
    centerAt(scene, scene.layout.stops[tile], true);
  }
  selectStop(scene, tile);
}

export function focusBoardTile(board, tile) {
  const scene = scenes.get(board);
  if (scene?.buttons[tile]) inspectTile(scene, tile);
}

// One miniature for the inventory, placement preview and the piece on the road.
export function barrierIcon() {
  const canvas = element('canvas','wb-barrier-icon');
  canvas.width = 144;
  canvas.height = 108;
  canvas.setAttribute('aria-hidden','true');
  const ctx = canvas.getContext('2d');
  ctx.scale(2.25,2.25);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#45372e';
  function shape(path, fill) {
    const outline = new Path2D(path);
    ctx.fillStyle = fill;
    ctx.fill(outline);
    ctx.stroke(outline);
  }
  function lamp(x, y, radius, fill) {
    ctx.beginPath();
    ctx.arc(x,y,radius,0,Math.PI*2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.fillStyle = '#3e392f40';
  ctx.beginPath();
  ctx.ellipse(32,42,28,3.4,0,0,Math.PI*2);
  ctx.fill();
  // Splayed trestles and a lower wooden brace give the striped plank depth.
  for (const x of [13,46]) {
    ctx.save();
    ctx.translate(x,0);
    shape('M0 19 L4 19 L10 39 L5 40 Z','#957b57');
    shape('M-1 19 L4 19 L0 42 L-6 43 Z','#d5ad71');
    ctx.restore();
  }
  shape('M11 31 L52 29 L52 33 L10 35 Z','#cda777');
  const plank = new Path2D('M4 16 L59 13 L60 25 L5 28 Z');
  ctx.fillStyle = '#fff5d9';
  ctx.fill(plank);
  ctx.save();
  ctx.clip(plank);
  ctx.fillStyle = '#ba4933';
  for (const x of [-12,5,22,39,56]) {
    ctx.beginPath();
    ctx.moveTo(x,29);
    ctx.lineTo(x+9,29);
    ctx.lineTo(x+20,12);
    ctx.lineTo(x+11,12);
    ctx.fill();
  }
  ctx.restore();
  ctx.stroke(plank);
  lamp(8,21.5,1.2,'#6b513d');
  lamp(55,19,1.2,'#6b513d');
  shape('M11 15 L12 11 L19 11 L20 15 Z','#805c36');
  lamp(15.5,8.7,5.1,'#60452f');
  lamp(15.5,8.4,3.7,'#efac36');
  lamp(14.4,7.2,1.4,'#fff2b5');
  return canvas;
}

function labelBarrierTile(node) {
  const owner = node.querySelector('.wb-barrier')?.title;
  const target = node.classList.contains('wb-barrier-target') ? '在此放路障 · ' : '';
  node.setAttribute('aria-label',target + node.title + (owner ? ' · ' + owner : ''));
}

function paintBarrier(scene, tile, seat) {
  const node = scene.buttons[tile];
  if (!node) return;
  const existing = node.querySelector('.wb-barrier');
  if (seat == null) {
    if (existing) {
      existing.remove();
      labelBarrierTile(node);
    }
    return;
  }
  const sign = existing || barrierIcon();
  sign.classList.add('wb-barrier');
  sign.title = (scene.view.players[seat]?.name || '店主') + '放置的路障';
  sign.dataset.seat = seat;
  if (!existing) node.append(sign);
  labelBarrierTile(node);
}

function showBarrierPreview(scene, tile) {
  if (!scene.barrierTargets?.has(tile)) return;
  const piece = scene.barrierPreview || barrierIcon();
  piece.classList.add('wb-barrier-preview');
  scene.barrierPreview = piece;
  if (piece.parentElement !== scene.buttons[tile]) scene.buttons[tile].append(piece);
}

export function selectBarrierPreview(board, tile) {
  const scene = scenes.get(board);
  if (scene?.barrierTargets?.has(tile)) {
    scene.barrierSelectedTile = tile;
    showBarrierPreview(scene,tile);
  }
}

export function setBarrierTargets(board, ids, onSelect = null) {
  const scene = scenes.get(board);
  if (!scene) return;
  const wasPicking = Boolean(scene.barrierTargets?.size);
  scene.barrierTargets = new Set(ids || []);
  scene.onBarrierSelect = onSelect;
  const picking = scene.barrierTargets.size > 0;
  scene.section.classList.toggle('wb-pick-barrier', picking);
  scene.buttons.forEach((node, i) => {
    const allowed = scene.barrierTargets.has(i);
    node.classList.toggle('wb-barrier-target', allowed);
    labelBarrierTile(node);
    node.disabled = picking && !allowed;
  });
  if (picking && !wasPicking) {
    scene.previousCamera = scene.camera;
    cameraMode(scene,'overview');
    scene.port.scrollTo(0,0);
  } else if (wasPicking && !picking) {
    scene.barrierPreview?.remove();
    scene.barrierPreview = null;
    scene.barrierSelectedTile = null;
    cameraMode(scene,scene.previousCamera);
    centerAt(scene,actorPoint(scene));
  }
}

function newScene(board, details, match, preview) {
  const layout = atlasLayout(match.view.mapId);
  const {stops, doors} = layout;
  const section = element('div', preview ? 'wb-map' : 'wb-map wb-playmap');
  section.dataset.mapId = match.view.mapId || 'harbor';
  section.style.setProperty('--map-ratio', layout.width / layout.height);
  section.setAttribute('role', 'group');
  section.setAttribute('aria-label', '鲸湾商街地图，选择地点查看店铺或路线');
  const port = element('div', 'wb-viewport');
  const stage = element('div', 'wb-atlas');
  const canvas = element('canvas', 'wb-routes');
  canvas.width = layout.width;
  canvas.height = layout.height;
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
  const less = element('button','wb-less','−'), more = element('button','wb-more','＋');
  for (const [button,title] of [[less,'缩小一级'],[more,'放大一级']]) {
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label',title);
  }
  controls.append(follow, less, zoom, more);
  if (board.id === 'game-board') {
    if (!preview) {
      const info = element('button','wb-full-info','对局信息');
      info.type = 'button';
      info.addEventListener('click', () => board.dispatchEvent(new CustomEvent('whale-bay:open-info')));
      controls.append(info);
    }
    const full = element('button','wb-full-label','全屏地图');
    full.type = 'button';
    full.title = '切换地图全屏';
    full.addEventListener('click', () => board.dispatchEvent(new CustomEvent('whale-bay:fullscreen')));
    controls.append(full);
  }

  const toast = element('div', 'wb-toast');
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  const receipt = element('div', 'wb-cash-receipt');
  receipt.hidden = true;
  receipt.setAttribute('role','status');
  receipt.setAttribute('aria-label','贝币收支');
  const dice = element('div', 'wb-dice-tray');
  dice.hidden = true;
  dice.setAttribute('aria-hidden', 'true');
  const scene = {
    board, details, section, stage, port, zoom, less, more, follow, toast, receipt, dice, canvas, line, layout, scale:1.55, cameraRevision:0,
    matchId: match.id, match, preview, view: match.view,
    plots: match.view.board.slice(), point: null, propertySeat: null, generation: visibilityRevision,
    buttons: [], tokens: [], positions: [], balances:match.view.players.map(player => player.cash), eliminated:new Set(), selected: null,
    queue: [], playing: false, lastSeq: null, notified: false, epoch: 0,
  };

  const legend = element('div', 'wb-route-key');
  const streets = element('span', 'wb-key-main', '街道');
  const shortcuts = element('span', 'wb-key-cut', '支线');
  shortcuts.hidden = !match.view.routes?.length;
  legend.append(streets, shortcuts, element('span','wb-rent-key','店租单位：贝币'));
  const mapStyles = element('div', 'wb-map-styles');
  mapStyles.setAttribute('role','group');
  mapStyles.setAttribute('aria-label','地图画面');
  function selectStyle(mode) {
    section.dataset.displayMode = mode;
    for (const option of mapStyles.children) option.setAttribute('aria-pressed', String(option.value === mode));
  }
  for (const [value, title] of [['art','原画'],['clear','清晰棋盘']]) {
    const option = element('button','wb-style',title);
    option.type = 'button';
    option.value = value;
    option.addEventListener('click', () => {
      preferredMapStyle = value;
      selectStyle(value);
    });
    mapStyles.append(option);
  }
  selectStyle(preferredMapStyle);
  const locate = element('select','wb-locate');
  locate.setAttribute('aria-label','定位街区或棋子');
  locate.add(new Option('定位街区 / 棋子',''));
  const areas = element('optgroup');
  areas.label = '街区';
  ['码头街','渔市巷','灯塔路','潮汐坊'].forEach((name,i) => areas.append(new Option(name,'area-'+i)));
  const people = element('optgroup');
  people.label = '店主';
  match.view.players.forEach((player,i,players) => {
    const sharedName = players.some((other,seat) => seat !== i && other.name === player.name);
    const label = sharedName ? player.name + ' · ' + roles[player.role] : player.name;
    people.append(new Option(label,'player-'+i));
  });
  locate.append(areas,people);
  locate.addEventListener('change',() => {
    const [kind,number] = locate.value.split('-');
    locate.selectedIndex = 0;
    if (kind === 'player') {
      const tile = scene.positions[Number(number)];
      if (tile != null) inspectTile(scene,tile);
    } else if (kind === 'area') {
      const start = Number(number)*6;
      const block = stops.slice(start,start+6);
      scene.propertySeat = null;
      scene.inspected = null;
      cameraMode(scene,'browse');
      centerAt(scene,block.reduce(([x,y],p)=>[x+p[0]/block.length,y+p[1]/block.length],[0,0]),true);
    }
  });
  section.append(port, mapStyles, locate, legend, controls, dice, toast, receipt);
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
    const disc = element('span', 'wb-disc', String(tile.id));
    if (tile.kind === 'shop') {
      const door = doors[i];
      if (door) {
        button.style.setProperty('--door-x', (100 * door.x / layout.width) + 'cqw');
        button.style.setProperty('--door-y', (100 * door.y / layout.width) + 'cqw');
        const walk = element('span','wb-shop-walk');
        walk.style.width = (100 * Math.hypot(door.x,door.y) / layout.width) + 'cqw';
        walk.style.transform = 'rotate(' + Math.atan2(door.y,door.x) + 'rad)';
        button.append(walk);
      }
      const front = element('canvas','wb-storefront');
      front.width = 96;
      front.height = 104;
      front.setAttribute('aria-hidden','true');
      button.append(front);
    }
    const label = element('span', 'wb-site-label', tile.name);
    const owner = element('span', 'wb-owner');
    owner.hidden = true;
    const sign = element('span', 'wb-sign');
    sign.append(label, owner);
    if (tile.kind === 'shop') sign.append(element('span', 'wb-plot-rent'));
    button.append(disc, sign);
    button.setAttribute('aria-pressed', 'false');
    stage.append(button);
    scene.buttons.push(button);
    button.addEventListener('pointerenter', () => showBarrierPreview(scene,i));
    button.addEventListener('focus', () => showBarrierPreview(scene,i));
    button.addEventListener('pointerleave', () => showBarrierPreview(scene,scene.barrierSelectedTile));
    button.addEventListener('blur', () => showBarrierPreview(scene,scene.barrierSelectedTile));
    button.addEventListener('click', () => {
      if (!scene.barrierTargets?.size) inspectTile(scene, i);
      else if (scene.barrierTargets.has(i)) scene.onBarrierSelect?.(i);
    });
  });
  zoom.addEventListener('click', () => {
    scene.propertySeat = null;
    scene.inspected = null;
    cameraMode(scene, scene.camera === 'overview' ? preview ? 'browse' : 'follow' : 'overview');
    if (scene.camera === 'overview') port.scrollTo(0, 0);
    else centerAt(scene, preview ? stops[scene.selected ?? 0] : actorPoint(scene));
    if (scene.selected != null) selectStop(scene, scene.selected);
  });
  function zoomBy(delta) {
    const old = scene.camera === 'overview' ? 1 : scene.scale;
    const next = Math.min(2.6, Math.max(1, Math.round((old + delta)*100)/100));
    const center = scene.camera === 'browse' ? [
      (port.scrollLeft + port.clientWidth/2)/stage.clientWidth*100,
      (port.scrollTop + port.clientHeight/2)/stage.clientHeight*100,
    ] : actorPoint(scene);
    scene.scale = next === 1 ? 1.55 : next;
    scene.cameraRevision++;
    cameraMode(scene,next === 1 ? 'overview' : scene.camera === 'overview' ? (scene.preview ? 'browse' : 'follow') : scene.camera);
    if (next === 1) port.scrollTo(0,0);
    else centerAt(scene,center);
  }
  more.addEventListener('click',() => zoomBy(.25));
  less.addEventListener('click',() => zoomBy(-.25));
  follow.addEventListener('click', () => {
    scene.propertySeat = null;
    scene.inspected = null;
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
  const {stops} = scene.layout;
  scene.positions = [...positions];
  scene.tokens.forEach((token, seat) => {
    token.hidden = scene.eliminated.has(seat);
    if (token.hidden) return;
    const pos = positions[seat];
    if (!stops[pos]) return;
    token.style.left = stops[pos][0] + '%';
    token.style.top = stops[pos][1] + '%';
    const sharesStop = (p, index) => p === pos && !scene.eliminated.has(index);
    const count = positions.filter(sharesStop).length;
    const index = positions.slice(0, seat).filter(sharesStop).length;
    token.style.setProperty('--fan-index', index - (count - 1) / 2);
    token.style.zIndex = String(seat === scene.actor ? 40 : 25 + index);
  });
}

function paintTile(scene, tile) {
  const {view} = scene;
  const btn = scene.buttons[tile.id];
  const sign = btn.querySelector('.wb-owner');
  const mine = tile.owner != null && view.players[tile.owner]?.role === 'human';
  btn.title = tile.name + ' · 第 ' + tile.id + ' 格 · ' + placeDescription(tile, view.players, view);
  labelBarrierTile(btn);
  btn.classList.toggle('wb-owned', tile.owner != null);
  btn.classList.toggle('wb-mine', mine);
  sign.hidden = tile.owner == null;
  if (tile.kind === 'shop') {
    const color = tile.owner != null ? pawnForSeat(scene.match, tile.owner).color : null;
    btn.dataset.level = tile.level || 0;
    if (tile.owner == null) delete btn.dataset.ownerSeat;
    else btn.dataset.ownerSeat = tile.owner;
    paintStorefront(btn.querySelector('.wb-storefront'), tile, color, mine);
    if (color) btn.style.setProperty('--owner-color',color);
    else btn.style.removeProperty('--owner-color');
    const rent = btn.querySelector('.wb-plot-rent');
    const linked = tile.owner != null && tile.chain?.length > 1;
    rent.classList.toggle('wb-chain-rent', Boolean(linked && tile.chain[0] === tile.id));
    if (tile.owner == null) rent.textContent = '空铺免租';
    else {
      rent.textContent = (linked ? '合租 ' : '租 ') + (tile.chainRent ?? tile.rent);
      if (linked) rent.prepend(element('span', 'wb-chain-size', tile.chain.length + '铺'));
      rent.append(element('span','wb-rent-unit',' 贝币'));
    }
  }
  if (!sign.hidden) {
    sign.textContent = mine ? '我的' : view.players[tile.owner]?.name || '店主';
    sign.append(element('span','wb-shop-level',' · ' + tile.level + '级'));
  }
  btn.classList.toggle('wb-junction', view.routeChoice?.routeId != null && view.routes?.some(r => r.id === view.routeChoice.routeId && r.from === tile.id));
}

function syncPlots(scene) {
  scene.plots = scene.view.board.slice();
  for (const tile of scene.plots) paintTile(scene, tile);
  drawRoutes(scene);
  paintShopCounts(scene);
}

window.addEventListener('whale-bay:pawns-changed', () => {
  for (const map of document.querySelectorAll('.wb-map')) {
    const scene = scenes.get(map.parentElement);
    if (!scene) continue;
    for (const tile of scene.plots) if (tile.owner != null) paintTile(scene, tile);
    drawRoutes(scene);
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
  const routes = view.routes || [];
  const choices = routeChoices(view);
  const key = JSON.stringify([routes, choices, view.current]);
  if (scene.routeKey !== key) {
    scene.section.querySelector('.wb-key-cut').hidden = !routes.length;
    for (const label of scene.stage.querySelectorAll('.wb-spur-label,.wb-route-end')) label.remove();
    for (const route of routes) {
      const label = element('span', 'wb-spur-label', route.name + ' · ' + (route.open ? route.fare + ' 贝币' : '本轮关闭'));
      label.dataset.route = route.id;
      const path = scene.layout.bearing(route.from, route.to);
      const [x, y] = path[Math.floor(path.length / 2)];
      label.style.left = x + '%';
      label.style.top = y + '%';
      scene.stage.append(label);
      if (view.routeChoice?.routeId === route.id) {
        for (const {id, label, cost, end} of choices) {
          const marker = element('button','wb-route-end',(id === 'street' ? 'A · ' : 'B · ') + label);
          marker.type = 'button';
          marker.title = label + ' · ' + cost;
          marker.dataset.routeAction = id;
          marker.style.setProperty('--route-x', scene.layout.stops[end][0] + 'cqw');
          marker.style.top = scene.layout.stops[end][1] + '%';
          marker.disabled = view.players[view.current]?.role !== 'human' || scene.board.id !== 'game-board';
          marker.addEventListener('click', () => {
            if (!scene.playing) scene.board.dispatchEvent(new CustomEvent('whale-bay:route-choice',{detail:id}));
          });
          scene.stage.append(marker);
        }
      }
    }
    drawRoutes(scene);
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
  scene.section.classList.toggle('wb-playing', active);
  if (scene.view.routeChoice) drawRoutes(scene);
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
  showDice(scene, [], false);
  syncEliminations(scene);
  positionPawns(scene, scene.view.players.map(p => p.position));
  syncPlots(scene);
  syncBalances(scene);
  scene.receipt.hidden = true;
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

function cue(scene, kind, reaction) {
  if (!attached(scene) || document.hidden) return;
  scene.section.dispatchEvent(new CustomEvent('whale-bay:sound', { bubbles: true, detail: { cue: kind, ...reaction } }));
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
  if (values?.length)
    scene.dice.append(element('strong','wb-dice-total', values.reduce((sum,n) => sum + n, 0) + ' 步'));
  scene.dice.classList.toggle('rolling', rolling);
}

function showEvent(scene, entry, playSound) {
  const event = entry.event;
  if (!event) return;
  const tag = element('span', 'wb-ticket-type', marks[event.kind] || '港湾消息');
  const title = element('strong', 'wb-ticket-title', event.title);
  const body = element('span', 'wb-ticket-copy', event.body);
  scene.toast.replaceChildren(tag, title, body);
  scene.toast.dataset.kind = event.kind;
  scene.toast.hidden = false;
  const sound = event.kind === 'buyout' || event.kind === 'supplies' ? 'buy'
    : ['buy', 'upgrade', 'rent', 'market'].includes(event.kind) ? event.kind : 'event';
  if (playSound) cue(scene, sound);
  clearTimeout(scene.hideToast);
  scene.hideToast = setTimeout(() => { scene.toast.hidden = true; }, event.kind === 'choice' ? 5200 : 3400);
}

function reportStep(scene, entry, phase, tile, step, total, text) {
  scene.board.dispatchEvent(new CustomEvent('whale-bay:step', { bubbles: true, detail: {
    matchId:scene.matchId, seq:entry.seq, seat:entry.seat, round:entry.round ?? scene.view.round,
    phase, tile, step, total, text,
  } }));
}

// Keep the actor near the centre of the walking view, with some room above its nameplate.
// A short block inside this framing stays still; a longer walk pans along with the pawn.
function frameBlock(scene, destination) {
  const {port, stage} = scene;
  const before = [port.scrollLeft, port.scrollTop];
  const size = [port.clientWidth, port.clientHeight];
  const world = [stage.clientWidth, stage.clientHeight];
  const after = destination.map((percent, axis) => {
    const end = world[axis] * percent / 100;
    const anchor = axis ? .58 : .5;
    const centered = end - size[axis] * anchor;
    const slack = size[axis] * (axis ? .10 : .14);
    if (Math.abs(centered - before[axis]) <= slack) return before[axis];
    return Math.max(0, Math.min(world[axis] - size[axis], centered));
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

function revealPlots(scene, entry) {
  const event = entry.event;
  const purchase = entry.shop || ['buy', 'upgrade', 'buyout'].includes(event?.kind);
  if (!entry.shopUpdates?.length && !purchase) return;
  const index = entry.shop?.id ?? event?.tile;
  if (entry.shopUpdates?.length) {
    for (const patch of entry.shopUpdates) {
      const plot = { ...scene.plots[patch.id], ...patch };
      scene.plots[patch.id] = plot;
      paintTile(scene, plot);
    }
  } else {
    // Earlier snapshots only recorded the shop that changed hands.
    const previous = scene.plots[index];
    const level = entry.shop?.level ?? (event.kind === 'buy' ? 1 : previous.level + 1);
    const owner = entry.shop?.owner ?? entry.seat;
    const final = scene.view.board[index];
    const plot = final.owner === owner && final.level === level ? final : { ...previous, owner, level };
    scene.plots[index] = plot;
    paintTile(scene, plot);
  }
  drawRoutes(scene);
  paintShopCounts(scene);
  if (purchase && scene.plots[index]?.owner != null) scene.buttons[index].classList.add('wb-new-shop');
  if (scene.selected != null) selectStop(scene, scene.selected);
}

function paintShopCounts(scene) {
  if (!scene.live) return;
  const counts = scene.view.players.map(() => 0);
  for (const plot of scene.plots) if (plot.owner != null) counts[plot.owner]++;
  for (const strip of scene.board.ownerDocument.querySelectorAll('.wb-seats')) {
    if (strip.dataset.matchId !== scene.matchId) continue;
    for (const slot of strip.querySelectorAll('[data-shop-seat]')) {
      const seat = Number(slot.dataset.shopSeat);
      setShopCount(slot, counts[seat], scene.view.players[seat].name, scene.matchId);
    }
  }
}

function paintBalances(scene) {
  if (!scene.live) return;
  for (const strip of scene.board.ownerDocument.querySelectorAll('.wb-seats')) {
    if (strip.dataset.matchId !== scene.matchId) continue;
    for (const value of strip.querySelectorAll('[data-cash-seat]')) {
      const cash = scene.balances[Number(value.dataset.cashSeat)];
      if (cash != null && value.textContent !== String(cash)) value.textContent = cash;
    }
  }
}

function syncBalances(scene) {
  scene.balances = scene.view.players.map(player => player.cash);
  paintBalances(scene);
}

function paintEliminations(scene) {
  if (!scene.live) return;
  for (const strip of scene.board.ownerDocument.querySelectorAll('.wb-seats')) {
    if (strip.dataset.matchId !== scene.matchId) continue;
    for (const card of strip.querySelectorAll('[data-seat-card]')) {
      const out = scene.eliminated.has(Number(card.dataset.seatCard));
      card.querySelector('.wb-out').hidden = !out;
      if (out) card.removeAttribute('aria-current');
    }
  }
}

function syncEliminations(scene) {
  scene.eliminated = new Set(scene.view.players.flatMap((player, seat) => player.eliminated ? [seat] : []));
  paintEliminations(scene);
}

function flashBalances(scene, changes, eventKind) {
  if (!changes?.length) return false;
  const receipt = [], calls = [];
  let leadReaction;
  for (const {seat, delta} of changes) {
    const token = scene.tokens[seat];
    if (!token || !delta) continue;
    scene.balances[seat] += delta;
    const signed = (delta > 0 ? '＋' : '−') + Math.abs(delta);
    const flow = delta > 0 ? 'in' : 'out';
    token.querySelector('.wb-float-cash')?.remove();
    const chip = element('span', 'wb-float-cash', signed);
    chip.dataset.flow = flow;
    token.append(chip);
    setTimeout(() => chip.remove(), 1600);
    const amount = element('span', '', scene.view.players[seat].name + ' ' + signed);
    amount.dataset.flow = flow;
    amount.dataset.seat = seat;
    const reaction = seatCall(scene.match,seat,delta,scene.balances[seat],eventKind);
    if (reaction) {
      const call = element('i', 'wb-creature-call', reaction.call);
      call.dataset.mood = reaction.mood;
      call.title = reaction.name + (reaction.mood === 'gain' ? '得意地叫了两声' : reaction.mood === 'alarm' ? '大吃一惊' : '闷闷地叫了一声');
      amount.append(call);
      calls.push(reaction);
      // Both seats emote on a transfer. Only the more salient call takes the sound channel.
      if (!leadReaction || reaction.mood === 'alarm' || leadReaction.mood === 'gain') leadReaction = reaction;
    }
    receipt.push(amount);
  }
  if (!receipt.length) return false;
  if (leadReaction) {
    cue(scene, 'creature', leadReaction);
    if (scene.live && attached(scene) && !document.hidden)
      scene.section.dispatchEvent(new CustomEvent('whale-bay:calls',{bubbles:true,detail:{matchId:scene.matchId,calls}}));
  }
  paintBalances(scene);
  scene.receipt.replaceChildren(...receipt);
  scene.receipt.hidden = false;
  clearTimeout(scene.hideReceipt);
  scene.hideReceipt = setTimeout(() => { scene.receipt.hidden = true; }, 2400);
  return Boolean(leadReaction);
}

async function travel(scene, entry, epoch) {
  const {stops, bearing} = scene.layout;
  const { move, seat } = entry;
  const current = () => scene.epoch === epoch && attached(scene) && !document.hidden;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fast = scene.queue.length > 3;
  const total = move?.path?.length ?? 0;
  let settled = false;
  let creatureSpoke = false;
  function payAtStep(step) {
    const changes = (entry.cashSteps || []).filter(change => change.step === step);
    flashBalances(scene, changes);
    return changes.map(({delta}) => ' · ' + (delta > 0 ? '收入 ' : '支付 ') + Math.abs(delta) + ' 贝币').join('');
  }
  function settle() {
    if (settled) return;
    settled = true;
    if (entry.barrierHit) paintBarrier(scene, entry.barrierHit.tile, null);
    creatureSpoke = flashBalances(scene, landingCash(entry), entry.event?.kind);
    revealPlots(scene, entry);
    if (entry.eliminatedSeats?.length) {
      for (const seat of entry.eliminatedSeats) scene.eliminated.add(seat);
      paintEliminations(scene);
      positionPawns(scene, scene.positions);
    }
  }
  const player = scene.view.players[seat].name;
  if (entry.barrierPlaced) paintBarrier(scene, entry.barrierPlaced.tile, entry.barrierPlaced.seat);
  scene.round = entry.round ?? scene.round;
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
    const departureCash = payAtStep(0);
    if (move.roll) {
      const values = move.dice || scene.view.dice;
      const how = values.length === 1 ? '用遥控骰选了 ' : values.length === 3 ? '用顺风骰掷出 ' : '掷出 ';
      showDice(scene, values, !reduced);
      reportStep(scene, entry, 'roll', tile, 0, total, player + how + values.join(' + ') + '，从' + nameAt(tile) + '出发' + departureCash + '。');
      cue(scene, 'roll');
    } else {
      const way = move.kind === 'ferry' ? '搭船横渡' : move.kind === 'bridge' ? '穿过栈桥' :
        move.kind === 'barrier' ? '原地停留' : '沿街步行';
      reportStep(scene, entry, 'roll', tile, 0, total, player + '从' + nameAt(tile) + way + departureCash + '。');
      if (move.kind === 'ferry' || move.kind === 'bridge') cue(scene, move.kind);
    }
    await sleep(move.roll ? (fast ? 530 : 820) : (fast ? 330 : 530));
    if (!current()) return;
    showDice(scene, [], false);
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
      if (entry.barrierHit?.tile === to) paintBarrier(scene, to, null);
      positionPawns(scene, scene.positions);
      scene.point = stops[to];
      tile = to;
      const stepCash = payAtStep(i + 1);
      reportStep(scene, entry, 'step', tile, i + 1, total, player + '走到' + nameAt(tile) + ' · ' + (i + 1) + '/' + total + ' 步' + stepCash);
      if (!reduced && i + 1 < total) await sleep(fast ? 80 : 150);
    }
    token?.classList.remove('wb-moving');
    if (!current()) return;
    if (total) {
      label.textContent = player + ' · 抵达';
      if (scene.camera !== 'browse') selectStop(scene, tile);
      settle();
      if (!creatureSpoke) cue(scene, 'land');
      reportStep(scene, entry, 'land', tile, total, total, player + '停在' + nameAt(tile) + '。');
      await sleep(fast ? 255 : 460);
    }
  }
  if (!current()) return;
  settle();
  if (entry.event) {
    showEvent(scene, entry, !creatureSpoke);
    // This receipt belongs to the event. The frame's net cash also includes
    // earlier boarding fares, purchases and pier income from the same action.
    reportStep(scene, entry, 'event', entry.event.tile, total, total, entry.event.body);
  }
  if (scene.queue.length) await sleep(entry.event ? fast ? 340 : 620 : 160);
}

function syncScene(scene, selectCurrent = false) {
  const {view} = scene;
  scene.round = view.round;
  syncPlots(scene);
  const blocks = new Map((view.barriers || []).map(block => [block.tile, block.seat]));
  scene.buttons.forEach((_, tile) => paintBarrier(scene, tile, blocks.get(tile)));
  syncBalances(scene);
  syncEliminations(scene);
  highlightActor(scene, view.current);
  positionPawns(scene, view.players.map(p => p.position));
  if (view.routeChoice && view.players[view.current]?.role === 'human' && scene.camera === 'follow') {
    scene.autoRouteOverview = true;
    cameraMode(scene,'overview');
    scene.port.scrollTo(0,0);
  }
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
  const fresh = !scene || scene.matchId !== match.id || scene.section.parentElement !== board || scene.preview !== preview ||
    scene.section.dataset.mapId !== (view.mapId || 'harbor');
  if (fresh) {
    if (scene) {
      if (scene.playing) cancelMotion(scene);
      scene.resize.disconnect();
      clearTimeout(scene.hideToast);
      clearTimeout(scene.hideReceipt);
    }
    scene = newScene(board, details, match, preview);
  }
  scene.match = match;
  scene.view = view;
  if (scene.autoRouteOverview && !view.routeChoice) {
    if (scene.camera === 'overview') cameraMode(scene,'follow');
    scene.autoRouteOverview = false;
  }
  scene.live = live;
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
    showDice(scene, [], false);
    scene.toast.hidden = true;
    scene.receipt.hidden = true;
    scene.notified = view.finished;
  } else if (changes.length) {
    scene.queue.push(...changes);
    void playTrail(scene);
  }
}

export function renderRanking({ match, root }) {
  const { rankings, players } = match.view;
  const endedEarly = match.view.endReason === 'restart';
  const heading = element('h3', 'wb-ledger-title', endedEarly ? '提前收桌时的净资产' : '净资产结算');
  const list = element('ol', 'wb-ledger');
  (rankings || []).forEach((entry, i) => {
    const player = players[entry.seat];
    const row = element('li', 'wb-ledger-row');
    row.append(
      element('span', 'wb-rank', endedEarly ? '席位 ' + (entry.seat + 1) : '第 ' + (entry.rank ?? i + 1) + ' 名'),
      pawn(match, entry.seat),
      element('strong', 'wb-ledger-name', player.name),
      element('strong', 'wb-ledger-worth', (entry.worth ?? entry.total) + ' 贝币'),
    );
    if (player.eliminated) row.querySelector('.wb-ledger-name').after(element('small', 'wb-out', '出局'));
    list.append(row);
  });
  root.replaceChildren(heading, list);
}
