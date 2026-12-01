/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
const roles = { human: '玩家', whale: '鲸鲸', bot: '机器人' };
const districts = { '码头街': 'docks', '渔市巷': 'market', '灯塔路': 'beacon', '潮汐坊': 'tide' };
const kindNames = { pier: '起点', event: '港湾事件', market: '集市' };
const specialRules = {
  pier: '经过或抵达码头领取收益。',
  market: '抵达集市领取经营收益。',
  event: '抵达时揭晓一则港湾事件。',
};
const diceFaces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const selections = new WeakMap();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function pawn(player, seat) {
  const marker = element('span', 'wb-pawn', seat + 1);
  marker.dataset.seat = seat;
  marker.title = (seat + 1) + ' 号 · ' + player.name;
  marker.setAttribute('aria-label', marker.title);
  return marker;
}

export function renderPlayers({ match, root }) {
  const { players, current } = match.view;
  const strip = element('div', 'wb-seats');
  players.forEach((player, seat) => {
    const card = element('div', 'wb-seat');
    const takingTurn = !match.finished && seat === current;
    if (takingTurn) card.setAttribute('aria-current', 'true');
    const heading = element('div', 'wb-seat-heading');
    heading.append(pawn(player, seat), element('strong', 'wb-seat-name', player.name));
    const balance = element('p', 'wb-seat-balance');
    balance.append(element('b', '', player.cash), document.createTextNode(' 贝币'));
    if (Number.isInteger(player.shopCount)) balance.append(document.createTextNode(' · ' + player.shopCount + ' 铺'));
    const role = roles[player.role] || '';
    const status = [role !== player.name && role, takingTurn ? '行动中' : ''].filter(Boolean).join(' · ');
    card.append(heading, balance);
    if (status) card.append(element('small', 'wb-seat-role', status));
    strip.append(card);
  });
  root.replaceChildren(strip);
}

// Starts at the lower left and follows the quay clockwise.
function coordinates(index) {
  if (index <= 6) return [7 - index, 1];
  if (index <= 12) return [1, index - 5];
  if (index <= 18) return [index - 11, 7];
  return [7, 25 - index];
}

function placeDescription(tile, players) {
  if (tile.kind !== 'shop') return specialRules[tile.kind] || '';
  if (tile.owner == null) return '空铺 · 售价 ' + tile.price + ' 贝币 · 基础租金 ' + tile.rent + ' 贝币';
  const terms = [players[tile.owner].name + '的店', tile.level + ' 级', '租金 ' + tile.rent + ' 贝币'];
  if (tile.upgradeCost > 0) terms.push('升级 ' + tile.upgradeCost + ' 贝币');
  return terms.join(' · ');
}

function tileButton(view, tile, index) {
  const button = element('button', 'wb-tile');
  button.type = 'button';
  button.dataset.tile = index;
  button.dataset.kind = tile.kind;
  button.dataset.district = districts[tile.group] || '';
  const [row, column] = coordinates(index);
  button.style.gridRow = row;
  button.style.gridColumn = column;
  const occupants = view.players.filter(p => p.position === index);
  const serial = element('span', 'wb-tile-meta');
  serial.append(element('span', 'wb-tile-number', String(index + 1).padStart(2, '0')));
  if (tile.kind === 'shop' && tile.owner != null) {
    const owner = element('span', 'wb-owner', (tile.owner + 1) + '号·' + tile.level + '级');
    owner.dataset.seat = tile.owner;
    serial.append(owner);
  }
  const name = element('strong', 'wb-tile-name', tile.name);
  const value = tile.kind === 'shop'
    ? (tile.owner == null ? '售 ' + tile.price : '租 ' + tile.rent)
    : kindNames[tile.kind];
  button.append(serial, name, element('small', 'wb-tile-value', value));
  if (occupants.length) {
    const pieces = element('span', 'wb-pieces');
    for (const player of occupants.slice(0, 2)) pieces.append(pawn(player, view.players.indexOf(player)));
    if (occupants.length > 2) pieces.append(element('span', 'wb-more', '+' + (occupants.length - 2)));
    button.append(pieces);
  }
  const who = occupants.map(p => p.name).join('、');
  button.setAttribute('aria-label', [tile.name, tile.group, placeDescription(tile, view.players),
    who && '所在玩家：' + who].filter(Boolean).join('。'));
  return button;
}

function legacyBoard(view, board, details) {
  const line = element('p', 'wb-archive', '旧版对局');
  const list = element('ol', 'wb-archive-list');
  for (const tile of view.board || []) list.append(element('li', '', tile.name));
  board.replaceChildren(line, list);
  if (details) details.hidden = true;
}

export function renderBoard({ match, board, details }) {
  const view = match.view;
  if (view.board?.length !== 24 || view.board[0].kind !== 'pier') {
    legacyBoard(view, board, details);
    return;
  }

  const grid = element('div', 'wb-map');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', '鲸湾沿岸棋盘，顺时针行进。选择一格查看详情');
  const centre = element('div', 'wb-harbour');
  const dice = (view.dice || []).filter(value => Number.isInteger(value) && value >= 1 && value <= 6);
  if (dice.length) {
    const roll = element('span', 'wb-dice', dice.map(value => diceFaces[value]).join(' '));
    roll.setAttribute('role', 'img');
    roll.setAttribute('aria-label', '最近一次掷骰 ' + dice.join('、') + ' 点');
    roll.title = roll.getAttribute('aria-label');
    centre.append(roll);
  }
  const slip = element('div', 'wb-slip');
  const street = element('small', 'wb-street');
  const title = element('strong', 'wb-place-name');
  const terms = element('span', 'wb-place-terms');
  slip.append(street, title, terms);
  centre.append(slip);
  const cells = view.board.map((tile, i) => tileButton(view, tile, i));
  grid.append(centre, ...cells);

  const oldFocus = board.contains(document.activeElement) ? document.activeElement.dataset.tile : undefined;
  const currentTile = view.players[view.current]?.position ?? 0;
  const key = [match.id, view.round, view.current, view.phase, view.lastLanding].join('/');
  let selected;
  function select(index) {
    if (selected !== undefined) cells[selected].setAttribute('aria-pressed', 'false');
    selected = index;
    cells[index].setAttribute('aria-pressed', 'true');
    const tile = view.board[index];
    street.textContent = tile.group || kindNames[tile.kind];
    title.textContent = tile.name;
    terms.textContent = placeDescription(tile, view.players);
    selections.set(board, { key, index });
  }
  cells.forEach((cell, i) => {
    cell.setAttribute('aria-pressed', 'false');
    cell.addEventListener('click', () => select(i));
  });
  const previous = selections.get(board);
  select(previous?.key === key ? previous.index : Math.max(0, currentTile));
  board.replaceChildren(grid);
  if (oldFocus !== undefined && cells[oldFocus]) cells[oldFocus].focus({ preventScroll: true });
  if (details) {
    const summary = [view.message];
    if (view.soloTarget != null) summary.push('单人目标净资产 ' + view.soloTarget + ' 贝币');
    details.textContent = summary.filter(Boolean).join('　·　');
    details.hidden = !details.textContent;
  }
}

export function renderRanking({ match, root }) {
  const { rankings, players } = match.view;
  const heading = element('h3', 'wb-ledger-title', '净资产结算');
  const list = element('ol', 'wb-ledger');
  let rank = 0;
  let lastWorth;
  (rankings || []).forEach((entry, i) => {
    const worth = entry.worth ?? entry.total;
    if (i === 0 || lastWorth !== worth) rank = i + 1;
    lastWorth = worth;
    const player = players[entry.seat];
    const row = element('li', 'wb-ledger-row');
    row.append(element('span', 'wb-rank', '第 ' + (entry.rank ?? rank) + ' 名'), pawn(player, entry.seat),
      element('strong', 'wb-ledger-name', player.name), element('strong', 'wb-ledger-worth', worth + ' 贝币'));
    list.append(row);
  });
  root.replaceChildren(heading, list);
}
