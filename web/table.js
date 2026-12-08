/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { barrierIcon, focusBoardTile, playbackFrame, renderBoard, renderPlayers, renderRanking, routeChoices, selectBarrierPreview, setBarrierTargets } from './board.js';
import { attachTableWindow } from './table-window.js';
import { attachSound } from './sound.js';
import { appendNoteCalls, attachCallPopups, createCallHistory } from './feedback.js';
import { attachVoice } from './voice.js';
import { mountPawnPicker, pawnIcon } from './pawns.js';

const gameId = document.documentElement.dataset.game;
const api = '/plugins/games/api';
const byId = id => document.getElementById(id);
const dialog = byId('desk-dialog');
const dialogBody = byId('dialog-body');
const setup = byId('setup');
const playing = byId('playing');
const start = byId('start');
const restartButton = byId('restart-button');
const rollPrompt = byId('roll-prompt');
const bagButton = byId('bag-open');
const rollBag = byId('roll-bag');
const bots = byId('bot-count');
const invite = byId('invite-whale');
const mapSelect = byId('level-map');
const seasonMode = byId('season-mode');
const customRounds = byId('custom-rounds');
const gameBoard = byId('game-board');
const tableWindow = attachTableWindow(dialog, tile => focusBoardTile(gameBoard,tile));
const details = byId('tile-details');
const notes = byId('notes');
const chatInput = byId('chat-input');
const chatSubmit = byId('chat-submit');
const chatPanel = byId('chat-panel');
const chatTools = byId('chat-tools');
const setVoiceTable = attachVoice(chatInput);
const pawnPickerRoot = byId('pawn-picker');
const pawnPicker = mountPawnPicker(pawnPickerRoot);
let state;
let preview;
let sequence = 0;
let busy = false;
let pollTimer;
let pollCycle = 0;
let boardKey = '';
let rosterKey = '';
let actionKey = '';
let controlsKey = '';
let botChoice = false;
let pendingSetup;
const setupStorage = 'whale-bay:pending-start';
function fillSeason(settings) {
  mapSelect.value = settings.mapId;
  seasonMode.value = settings.roundLimit === null ? 'survival' : settings.roundLimit === 18 ? 'classic' : 'custom';
  if (settings.roundLimit != null) customRounds.value = String(settings.roundLimit);
}
try {
  pendingSetup = JSON.parse(sessionStorage.getItem(setupStorage));
  if (pendingSetup) fillSeason(pendingSetup);
} catch { pendingSetup = null; }
let dialogKind;
let setupMatch;
let queuedStart;
let bagKey = '';
let bagOpener = bagButton;
let barrierTurn = null;
let noteFilter = 'all';
let processedEvents = 0;
let followNotes = true;
let notesWidth = 0;
let notesHeight = 0;
let lastReadTop = 0;
let chatAttempt;
let lastMatchId;
let movingMatchId = null;
let motionStep = null;
let revealedAction = Infinity;
const pendingNotes = new Map();
let separateWindow;
let windowCheck;
let resumeQuietly = false;
const isSeparate = new URLSearchParams(location.search).get('window') === 'independent';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, className, handler) {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

function notice(message) {
  textIfChanged(byId('notice'), message);
  byId('notice').hidden = !message;
  if (dialogKind === 'setup') {
    textIfChanged(byId('setup-error'), message);
    byId('setup-error').hidden = !message;
  }
  if (dialogKind === 'information') {
    textIfChanged(byId('info-error'), message);
    byId('info-error').hidden = !message;
  }
}

function textIfChanged(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

const ownMatch = () => state?.active?.gameId === gameId ? state.active : null;
const tablePersonaName = match => match?.view.players.find(player => player.role === 'whale')?.name || match?.personaName || '本地 AI';
const popups = attachCallPopups(gameBoard, dialog, ownMatch);
let callHistory = createCallHistory(), archiveRequested = false;
const gameInfo = () => state?.games.find(game => game.id === gameId);
const fullySettled = match => match.finished && (match.contextMode === 'off' || match.keepReflection === false ||
  ['stopped', 'saved'].includes(match.reflectionStatus));

async function json(url, command) {
  const options = { cache: 'no-store', credentials: 'same-origin' };
  if (command) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
  });
  const result = await fetch(url, options);
  const data = await result.json();
  if (!result.ok) throw Object.assign(Error(data.error || '无法连接游戏桌'), {status:result.status});
  return data;
}

function setWindowMode(maximized) {
  document.body.classList.toggle('maximized', maximized);
  byId('maximize').setAttribute('aria-pressed', String(maximized));
  byId('restore').setAttribute('aria-pressed', String(!maximized));
}

function resumeWindow() {
  if (!separateWindow) return;
  separateWindow = null;
  clearInterval(windowCheck);
  document.querySelector('.workspace').inert = false;
  byId('detached-note').hidden = true;
  resumeTable();
}

function openSeparateWindow() {
  if (separateWindow?.closed) resumeWindow();
  if (separateWindow && !separateWindow.closed) {
    separateWindow.focus();
    return;
  }
  const url = new URL(location.href);
  url.searchParams.set('window', 'independent');
  const width = Math.min(1660, Math.round(screen.availWidth * .92));
  const height = Math.min(1100, Math.round(screen.availHeight * .88));
  const left = Math.round((screen.availLeft || 0) + (screen.availWidth - width) / 2);
  const top = Math.round((screen.availTop || 0) + (screen.availHeight - height) / 2);
  try {
    separateWindow = window.open(url.href, 'WhaleBayShops', 'popup=yes,resizable=yes,scrollbars=yes,width=' + width +
      ',height=' + height + ',left=' + left + ',top=' + top);
  } catch { separateWindow = null; }
  if (!separateWindow || separateWindow.closed) {
    separateWindow = null;
    notice('浏览器未打开独立窗口，可以继续在这里游玩。');
    return;
  }
  ++pollCycle;
  ++sequence;
  clearTimeout(pollTimer);
  popups.clear();
  const match = ownMatch();
  if (match) renderBoard({ match, board:gameBoard, details, live:false });
  document.querySelector('.workspace').inert = true;
  byId('detached-note').hidden = false;
  notice('');
  clearInterval(windowCheck);
  windowCheck = setInterval(() => { if (separateWindow?.closed) resumeWindow(); }, 500);
  separateWindow.focus();
}

function installWindow() {
  // The platform registers game entries inside a fixed-height iframe. The game occupies
  // its own same-origin top-level page, so window controls never manipulate the host UI.
  if (window.top !== window) {
    byId('frame-link').hidden = false;
    if (document.referrer && new URL(document.referrer).origin === location.origin) {
      try { window.top.location.replace(location.href); } catch { /* The explicit link also works after a user gesture. */ }
    }
  }
  byId('maximize').addEventListener('click', async () => {
    if (document.fullscreenElement) return;
    try {
      await document.documentElement.requestFullscreen();
      setWindowMode(Boolean(document.fullscreenElement));
    } catch {
      setWindowMode(true);
      notice('当前窗口限制了原生全屏，游戏已铺满页面。可在独立窗口中使用全屏。');
    }
  });
  byId('restore').addEventListener('click', () => {
    setWindowMode(false);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  });
  byId('detach').hidden = isSeparate;
  byId('detach').addEventListener('click', openSeparateWindow);
  byId('resume-here').addEventListener('click', () => {
    separateWindow?.close();
    resumeWindow();
  });
  window.addEventListener('focus', () => { if (separateWindow?.closed) resumeWindow(); });
  window.addEventListener('message', event => {
    if (event.origin === location.origin && separateWindow && event.source === separateWindow &&
        event.data === 'whale-bay:leaving-window') resumeWindow();
  });
  if (isSeparate) document.querySelector('.home-link').addEventListener('click', () => {
    window.opener?.postMessage('whale-bay:leaving-window', location.origin);
  });
  gameBoard.addEventListener('whale-bay:sound', event => {
    if (separateWindow && !separateWindow.closed) event.stopPropagation();
  });
  gameBoard.addEventListener('whale-bay:route-choice', event => playChoice(event.detail));
  gameBoard.addEventListener('whale-bay:open-info', () => { if (!dialog.open) openInformation(); });
  gameBoard.addEventListener('whale-bay:fullscreen', async () => {
    if (document.body.classList.contains('wb-map-fullscreen')) {
      if (document.fullscreenElement) await document.exitFullscreen();
      document.body.classList.remove('wb-map-fullscreen');
      return;
    }
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      document.body.classList.add('wb-map-fullscreen');
      if (ownMatch() && !dialog.open) { openInformation(); tableWindow.float(); }
    } catch { notice('当前窗口限制了原生全屏。请在独立窗口中打开全屏地图。'); }
  });
  document.addEventListener('fullscreenchange', () => {
    setWindowMode(Boolean(document.fullscreenElement));
    if (!document.fullscreenElement) document.body.classList.remove('wb-map-fullscreen');
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !dialog.open && !document.fullscreenElement) setWindowMode(false);
  });
  attachSound(byId('sound-button'));
}

function updateSetup() {
  const info = gameInfo();
  const match = ownMatch();
  const recover = recoverSetup(match);
  const name = recover ? tablePersonaName(match) : state?.inviteeName || '本地 AI';
  textIfChanged(byId('invite-label'), '邀请' + name + '同桌');
  textIfChanged(byId('invite-cost'), name + '做选择和聊天会使用当前会话的模型。机器人店主在本机走棋。');
  pawnPicker.setMatch(recover ? match : null, name);
  const inDialog = dialog.open && dialogKind === 'setup' && setupMatch?.id === match?.id;
  const replacing = inDialog && match && !match.finished;
  const locked = busy || Boolean(queuedStart);
  const limits = info?.seating?.botCount;
  const blocked = state?.active && !fullySettled(state.active) && state.active.gameId !== gameId;
  const key = JSON.stringify(limits);
  if (key !== controlsKey && limits) {
    controlsKey = key;
    const options = [];
    for (let value = limits.min; value <= limits.max; value++) options.push(new Option(value + ' 位', String(value)));
    bots.replaceChildren(...options);
  }
  if (limits && !botChoice) bots.value = String(invite.checked ? limits.defaultWithWhale : limits.defaultWithoutWhale);
  if (recover) {
    invite.checked = ownMatch().view.players.some(player => player.role === 'whale');
    bots.value = String(ownMatch().view.players.filter(player => player.role === 'bot').length);
  }
  bots.disabled = locked || recover || !limits;
  invite.disabled = locked || recover || !info;
  mapSelect.disabled = seasonMode.disabled = locked;
  const custom = seasonMode.value === 'custom', survival = seasonMode.value === 'survival';
  byId('rounds-field').hidden = !custom;
  customRounds.disabled = !custom || locked;
  byId('survival-info').hidden = !survival;
  const map = preview?.maps?.[mapSelect.value];
  if (map) textIfChanged(byId('level-description'), map.routes.map(r => (r.parity ? '奇数轮' : '偶数轮') +
    '从' + preview.board[r.from].name + '可经' + r.name + '到' + preview.board[r.to].name + '，' + r.fare + ' 贝币').join('。') + '。');
  const limit = selectedLimit();
  textIfChanged(byId('round-count'), survival ? '不限轮' : Number.isSafeInteger(limit) && limit > 0 ? limit + ' 轮' : '待填写');
  const reason = replacing ? restartUnavailable(match) : '';
  let hint = '';
  if (replacing) hint = reason || '确认后将结束本局（' + roundLabel(match.view) + '）。棋盘和桌聊会保存在对局记录中。' +
    (match.keepReflection ? '新局会在大厅的局后记录保存完毕后开始。' : '');
  if (inDialog && match?.finished && !fullySettled(match)) hint = state.error || '正在按大厅设置保存局后记录，完成后可以开新局。';
  if (queuedStart) {
    if (match.view.farewell) hint = state.error || tablePersonaName(match) + '正在跟这一桌道别。';
    else hint = fullySettled(match) ? '即将开始下一局。' : '本局已收桌，等局后记录保存完毕就开新局。';
  }
  textIfChanged(byId('restart-note'), hint);
  byId('restart-note').hidden = !hint;
  byId('restart-farewell').hidden = !queuedStart?.quote;
  if (queuedStart?.quote) textIfChanged(byId('restart-farewell'), queuedStart.quote);
  const retryFarewell = byId('retry-farewell');
  retryFarewell.hidden = !(inDialog && match?.view.farewell && state.error && !state.busy);
  retryFarewell.disabled = busy;
  byId('cancel-start').hidden = !inDialog;
  byId('cancel-start').disabled = busy;
  textIfChanged(byId('cancel-start'), queuedStart ? '留在本桌' : '取消');
  textIfChanged(start.firstElementChild, recover ? '确认本桌设置' : replacing ? '结束本局并开新局' : '开一桌');
  byId('occupied').hidden = !blocked && Boolean(info || !state);
  byId('occupied').textContent = blocked ? '当前桌由《' + state.active.title + '》占用。' : !info ? '游戏暂未启用。' : '';
  start.disabled = locked || !info || Boolean(state?.busy || blocked || (replacing ? reason : state?.active && !fullySettled(state.active) && !recover)) ||
    (survival ? !invite.checked && Number(bots.value) === 0 : !Number.isSafeInteger(limit) || limit < 1);
}

function restartUnavailable(match) {
  if (match.view.farewell) return tablePersonaName(match) + '正在桌边发言。';
  if (match.view.players[match.view.current]?.role !== 'human') return '轮到你行动时可以重新开局。';
  if (!match.view.actions.some(choice => choice.id === 'end-season')) return '这桌沿用旧版操作。先完成眼前这一步，轮到你时即可重新开局。';
  if (setupMatch.version !== match.version) return '棋盘已有新进展，请关闭后再点「重新开局」。';
  if (movingMatchId === match.id || resumeQuietly || state.busy) return '等当前行动完成后就可以重开。';
  return '';
}

function openNewGame() {
  const match = ownMatch();
  if (!match || busy || separateWindow || playing.hidden) return;
  dialogKind = 'setup';
  setupMatch = {id:match.id, version:match.version};
  showDialog('重新开局');
  dialogBody.append(byId('start-form'));
  notice('');
  fillSeason({mapId:match.view.mapId ?? 'harbor', roundLimit:match.view.rounds});
  updateSetup();
  invite.checked = match.view.players.some(player => player.role === 'whale');
  bots.value = String(match.view.players.filter(player => player.role === 'bot').length);
  botChoice = true;
  updateSetup();
  mapSelect.focus({preventScroll:true});
}

function selectedLimit() {
  return seasonMode.value === 'survival' ? null : seasonMode.value === 'classic' ? 18 : customRounds.valueAsNumber;
}

function savePending(value) {
  const previous = pendingSetup;
  pendingSetup = value;
  try {
    if (value) sessionStorage.setItem(setupStorage, JSON.stringify(value));
    else sessionStorage.removeItem(setupStorage);
    if (value?.id) localStorage.setItem(setupStorage + ':' + value.id, JSON.stringify(value));
    else if (previous?.id) localStorage.removeItem(setupStorage + ':' + previous.id);
  } catch { /* The current page can still finish opening its table. */ }
}

function recoverSetup(match) {
  if (!match) return false;
  if (!match.view.actions.some(action => action.id.startsWith('configure-'))) {
    if (pendingSetup?.id === match.id) savePending(null);
    return false;
  }
  if (pendingSetup?.id !== match.id) {
    try {
      const sameTable = JSON.parse(localStorage.getItem(setupStorage + ':' + match.id));
      if (sameTable?.id === match.id) { pendingSetup = sameTable; fillSeason(sameTable); }
    } catch { /* Unavailable shared storage only affects cross-window recovery. */ }
  }
  if (!pendingSetup) return false;
  if (pendingSetup.id) return pendingSetup.id === match.id;
  return match.id !== pendingSetup.previous && (state.history[1]?.id ?? null) === pendingSetup.previous &&
    Date.parse(match.startedAt) >= pendingSetup.at - 3000;
}

function roundLabel(view, round = view.round) {
  return '第 ' + round + (view.rounds === null ? ' 轮 · 无限生存' : ' / ' + view.rounds + ' 轮');
}

function hasRetiredDice(match) {
  return !match.finished && match.view.items?.some(item => item.id === 'wind');
}

function drawMap(match, isPreview) {
  const key = [match.id, match.version, match.view.mapId, match.view.rounds, match.view.seq, match.view.lastEvent?.seq].join('/');
  if (key === boardKey) return;
  // Historical 0.3.1 states have the same plots and no route metadata.
  const view = { ...match.view, routes:match.view.routes ?? preview?.routes };
  if (hasRetiredDice(match)) {
    // The cached table predates the new purchase price. The engine supplies a fresh quote on action.
    view.board = view.board.map(tile => tile.buyoutPrice ? { ...tile, buyoutPrice:null } : tile);
  }
  const display = { ...match, view };
  renderBoard({ match: display, board: gameBoard, details, preview: isPreview, live: !isPreview && !separateWindow && !resumeQuietly });
  boardKey = key;
}

function showSetup() {
  cancelBarrierPick();
  byId('my-desk').hidden = true;
  rollPrompt.hidden = true;
  bagButton.hidden = true;
  playing.hidden = true;
  setup.hidden = false;
  textIfChanged(byId('map-mode'), '开局预览');
  if (preview) drawMap({ id:'preview', preview:true, view:{
    ...preview, ...preview.maps?.[mapSelect.value], mapId:mapSelect.value, rounds:selectedLimit(),
  } }, true);
  updateSetup();
}

function playChoice(id, fromBag = false) {
  const match = ownMatch();
  if (!match || match.finished || busy || state.busy || resumeQuietly || movingMatchId === match.id ||
      match.view.players[match.view.current]?.role !== 'human' || !match.view.actions.some(choice => choice.id === id)) return;
  if (fromBag && id.startsWith('use-')) dialog.close();
  void send({op:'action', id:match.id, version:match.version, action:id});
}

function cancelBarrierPick() {
  if (!barrierTurn) return;
  barrierTurn = null;
  byId('barrier-pick').hidden = true;
  setBarrierTargets(gameBoard, []);
}

function placeSelectedBarrier(tile) {
  const match = ownMatch();
  if (!match || barrierTurn?.id !== match.id || barrierTurn.seq !== match.view.seq) return;
  const id = 'place-barrier-' + tile;
  cancelBarrierPick();
  playChoice(id);
}

function pickBarrier(match, choices) {
  if (!choices.length) return;
  const select = byId('barrier-tile');
  const ids = choices.map(action => Number(action.id.slice('place-barrier-'.length)));
  select.replaceChildren(...choices.map((action, i) => new Option(action.label + ' · 第 ' + ids[i] + ' 格', String(ids[i]))));
  const current = match.view.players[match.view.current];
  if (ids.includes(current.position)) select.value = String(current.position);
  dialog.close();
  barrierTurn = {id:match.id, seq:match.view.seq};
  rollPrompt.hidden = true;
  byId('barrier-pick').hidden = false;
  setBarrierTargets(gameBoard, ids, placeSelectedBarrier);
  selectBarrierPreview(gameBoard, Number(select.value));
  select.onchange = () => selectBarrierPreview(gameBoard, Number(select.value));
  select.focus({preventScroll:true});
}

function renderBag() {
  const match = ownMatch();
  if (!match) { dialog.close(); return; }
  const {view} = match;
  const moving = movingMatchId === match.id;
  if (moving) {
    if (bagKey !== 'moving') dialogBody.replaceChildren(element('p', '正在走棋，收支结清后显示背包。', 'bag-balance'));
    bagKey = 'moving';
    return;
  }
  const me = view.players.find(player => player.role === 'human');
  if (!me || me.eliminated || match.finished) { dialog.close(); return; }
  const canAct = view.current === me.seat && !busy && !state.busy && !resumeQuietly;
  const key = JSON.stringify([match.id, match.version, canAct]);
  if (key === bagKey) return;
  bagKey = key;
  const stock = element('div', null, 'bag-stock');
  const item = view.items?.find(entry => entry.id === 'compass');
  dialogBody.replaceChildren(element('p', '余额 ' + me.cash + ' 贝币' +
    (item ? ' · 集市遥控骰 ' + item.price + ' 贝币' : ''), 'bag-balance'), stock);
  if (item) {
    const row = element('section', null, 'bag-item');
    row.dataset.item = item.id;
    const heading = element('h3', '遥控骰');
    heading.append(element('small', '持有 ' + (me.inventory?.[item.id] ?? 0)));
    const controls = element('div', null, 'bag-actions');
    const uses = view.actions.filter(choice => /^use-compass-[1-6]$/.test(choice.id));
    const choices = element('select');
    choices.setAttribute('aria-label', '遥控骰步数');
    for (const choice of uses) choices.add(new Option(choice.id.split('-').at(-1) + ' 格', choice.id));
    if (!uses.length) choices.add(new Option('选择步数', ''));
    choices.disabled = !canAct || !uses.length;
    controls.append(choices);
    const use = button('使用并走棋', 'primary', () => playChoice(choices.value, true));
    use.disabled = !canAct || !uses.length;
    controls.append(use);
    row.append(heading, element('p', item.description), controls);
    stock.append(row);
  }
  const barrier = view.items?.find(entry => entry.id === 'barrier');
  if (barrier) {
    const row = element('section', null, 'bag-item');
    row.dataset.item = barrier.id;
    const heading = element('h3', barrier.name);
    heading.prepend(barrierIcon());
    heading.append(element('small', '持有 ' + (me.inventory?.barrier ?? 0)));
    const choices = view.actions.filter(choice => choice.id.startsWith('place-barrier-'));
    const use = button('选位置放路障', 'primary', () => pickBarrier(match, choices));
    use.disabled = !canAct || !choices.length;
    const controls = element('div', null, 'bag-actions');
    controls.append(use);
    row.append(heading, element('p', barrier.description + '　集市售价 ' + barrier.price + ' 贝币。'), controls);
    stock.append(row);
  }
}

function renderActions(match) {
  const view = match.view;
  const mine = match.roles?.[view.current] === 'human' || (!match.roles && view.current === 0);
  const available = mine && !match.finished && !busy && !state.busy && !resumeQuietly && movingMatchId !== match.id;
  if (barrierTurn && (barrierTurn.id !== match.id || barrierTurn.seq !== view.seq || !available)) cancelBarrierPick();
  rollPrompt.hidden = Boolean(barrierTurn) || !available || !view.actions.some(choice => choice.id === 'roll');
  bagButton.disabled = movingMatchId === match.id || busy || resumeQuietly;
  if (movingMatchId === match.id) {
    if (actionKey !== 'moving') {
      actionKey = 'moving';
      byId('actions').replaceChildren();
      byId('settlement').hidden = true;
    }
    return;
  }
  bagButton.hidden = !view.items?.length || match.finished || view.players.some(player => player.role === 'human' && player.eliminated);
  rollBag.hidden = bagButton.hidden;
  const key = JSON.stringify([match.id, match.version, match.finished, match.reflectionStatus, mine, busy, resumeQuietly, state.busy, state.error]);
  if (key === actionKey) return;
  actionKey = key;
  const actions = byId('actions');
  actions.replaceChildren();
  if (mine && !match.finished) {
    const routes = routeChoices(view);
    for (const [i, choice] of view.actions.entries()) {
      if (choice.id === 'roll' || choice.id.startsWith('use-') || choice.id.startsWith('place-barrier-') ||
          (choice.id.startsWith('stock-') && view.phase !== 'market')) continue;
      if (choice.id.startsWith('configure-') || choice.id === 'end-season') continue;
      const route = routes.find(option => option.id === choice.id);
      let label = choice.label;
      if (route) label = route.label + ' · ' + route.cost;
      if (choice.id === 'buyout' && hasRetiredDice(match)) label = '查看新收购价';
      const control = button(label, i ? 'secondary' : 'primary', () =>
        send({ op:'action', id:match.id, version:match.version, action:choice.id }));
      control.dataset.action = choice.id;
      control.disabled = busy || state.busy || resumeQuietly;
      actions.append(control);
    }
  }
  if (state.error) {
    const retry = button('重试', 'secondary', () => send({ op:'retry', id:match.id }));
    retry.disabled = busy || state.busy;
    actions.append(element('p', state.error, 'message'), retry);
    if (match.finished && match.contextMode !== 'off' && ['pending','writing'].includes(match.reflectionStatus)) {
      const skip = button('停止局后写入', 'secondary', () => send({ op:'skipReflection', id:match.id }));
      skip.disabled = busy || state.busy;
      actions.append(skip);
    }
  }
  const settlement = byId('settlement');
  settlement.hidden = !match.finished;
  settlement.replaceChildren();
  if (match.finished) {
    const result = button('查看结算', 'secondary', () => {
      const latest = ownMatch();
      if (!latest?.finished || latest.id !== match.id) return;
      dialogKind = 'result';
      showDialog('本桌结算');
      renderRanking({ match:latest, root:dialogBody });
      if (latest.reflection) dialogBody.append(element('p', latest.reflection, 'message'));
    });
    settlement.append(result);
    if (fullySettled(match)) {
      const again = button('再开一桌', 'primary', openNewGame);
      again.disabled = busy || state.busy;
      settlement.append(again);
    } else settlement.append(element('p', '正在处理本局的会话记录。', 'message'));
  }
}

function updateMyDesk(match) {
  const {view} = match;
  const seat = view.players.findIndex(player => player.role === 'human');
  const desk = byId('my-desk');
  desk.hidden = seat < 0;
  if (desk.hidden) return;
  const frame = playbackFrame(gameBoard, match.id);
  const me = frame?.players[seat] ?? view.players[seat];
  textIfChanged(byId('my-round'), roundLabel(view, frame?.round ?? view.round));
  textIfChanged(byId('my-cash'), String(me.cash));
  textIfChanged(byId('my-shops'), me.shopCount + ' 家店');
  const place = view.board[me.position]?.name;
  textIfChanged(byId('my-location'), place && !me.eliminated ? '我在' + place : '');
  const done = !frame && match.finished;
  let label = me.eliminated ? (done ? '已出局' : '已出局 · 观战') : done ? '已结算' : '';
  let explanation = '';
  if (!label && !frame) {
    const credit = me.rentCredit ?? 0;
    const danger = view.board.find(tile => tile.owner != null && tile.owner !== seat &&
      (tile.chainRent ?? tile.rent) - credit >= me.cash);
    if (danger) {
      label = '付租可能出局';
      explanation = '按当前现金和抵扣券，落在' + danger.name + '付租会出局。';
    }
  }
  const badge = byId('my-standing');
  badge.hidden = !label;
  textIfChanged(badge, label);
  badge.title = explanation;
  desk.toggleAttribute('data-warning', Boolean(explanation || me.eliminated));
}

function presentTurn(match) {
  updateMyDesk(match);
  if (movingMatchId === match.id) {
    const actor = match.view.players[motionStep?.seat];
    textIfChanged(byId('turn-label'), actor ? actor.name + '的行动' : '正在走棋');
    textIfChanged(byId('turn-copy'), motionStep?.text || '');
    if (motionStep?.round) textIfChanged(byId('turn-round'), roundLabel(match.view, motionStep.round));
    renderActions(match);
    return;
  }
  const { view } = match, current = view.players[view.current];
  const spectating = view.players.some(player => player.role === 'human' && player.eliminated);
  textIfChanged(byId('map-mode'), match.finished || view.farewell?.ending ? '已打烊' : spectating ? '已出局 · 观战中' : '营业中');
  textIfChanged(byId('turn-round'), roundLabel(view) + (view.phase === 'event' ? '　·　港湾事件' : ''));
  const mine = match.roles?.[view.current] === 'human' || (!match.roles && view.current === 0);
  const phases = { roll:'轮到你了', route:'选择路线', buy:'要开这家店吗？', buyout:'要收购这家店吗？', upgrade:'要扩建店铺吗？', market:'要在集市补货吗？', event:view.lastEvent?.title || '街头抉择' };
  const turn = view.farewell ? current.name + '的桌边发言' : mine ? phases[view.phase] || '轮到你了' : current.name + '的回合';
  textIfChanged(byId('turn-label'), match.finished ? (view.endReason === 'restart' ? '本局提前收桌' : '本季打烊') : turn);
  let summary = view.phase === 'event' && view.lastEvent?.body ? view.lastEvent.body : view.message || '';
  if (view.phase === 'buyout' && hasRetiredDice(match)) {
    summary = '这桌保存的是旧报价。店租已结清，查看新报价后可决定是否收购。';
  }
  if (match.finished && view.endReason !== 'restart' && view.players.length > 1 && view.players.filter(player => !player.eliminated).length > 1) {
    const winners = view.rankings.filter(entry => entry.rank === 1).map(entry => view.players[entry.seat].name);
    if (winners.length) summary = winners.join('、') + (winners.length > 1 ? '并列第一' : '获得第一名') +
      '，净资产 ' + view.rankings[0].worth + ' 贝币。';
  }
  textIfChanged(byId('turn-copy'), summary);
  const roster = JSON.stringify([match.id, view.players, view.current, match.finished]);
  if (roster !== rosterKey) {
    renderPlayers({ match, root:byId('players') });
    rosterKey = roster;
  }
  renderActions(match);
}

function renderGame(match) {
  // The turn panel can change the chat viewport during the same poll.
  if (processedEvents) rememberNotePosition();
  setup.hidden = true;
  playing.hidden = false;
  drawMap(match, false);
  presentTurn(match);
  updateNotes(match);
}

gameBoard.addEventListener('whale-bay:motion', event => {
  const match = ownMatch();
  if (!match || event.detail?.matchId !== match.id) return;
  movingMatchId = event.detail.active && !document.hidden ? match.id : null;
  motionStep = null;
  if (movingMatchId) {
    const newActions = match.events.slice(processedEvents).filter(note => note.kind === 'action').length;
    revealedAction = match.view.seq - newActions;
  } else revealNotes(Infinity);
  presentTurn(match);
  if (dialog.open && dialogKind === 'bag') renderBag();
  if (dialog.open && dialogKind === 'information') updateInformation(match);
});

gameBoard.addEventListener('whale-bay:step', event => {
  const match = ownMatch();
  if (!match || event.detail?.matchId !== movingMatchId || match.id !== movingMatchId) return;
  motionStep = event.detail;
  const {seq, phase} = motionStep;
  if (Number.isInteger(seq)) {
    const hasEvent = match.view.trail?.find(entry => entry.seq === seq)?.event;
    revealNotes(phase === 'event' || (phase === 'land' && !hasEvent) ? seq : seq - 1);
  }
  presentTurn(match);
  if (dialog.open && dialogKind === 'information') updateInformation(match);
});

function render() {
  const match = ownMatch();
  if (match?.id !== lastMatchId) {
    queuedStart = null;
    popups.clear();
    callHistory = createCallHistory();
    archiveRequested = false;
    setVoiceTable(null);
    if (dialog.open) dialog.close();
    lastMatchId = match?.id;
    movingMatchId = null;
    revealedAction = Infinity;
    chatAttempt = null;
    chatInput.value = '';
    resetNotes('all');
  }
  const showBoard = match && !recoverSetup(match);
  restartButton.hidden = !showBoard;
  if (showBoard) renderGame(match);
  else showSetup();
  if (dialog.open && dialogKind === 'setup') updateSetup();
  if (dialog.open && dialogKind === 'bag') renderBag();
  if (dialog.open && dialogKind === 'information' && match) updateInformation(match);
}

async function refresh() {
  if (separateWindow) return;
  const request = ++sequence;
  const latest = await json(api);
  if (request !== sequence) return;
  // Chat can arrive without a move or version bump. Use the last accepted feed
  // snapshot, independent of the visible history filter or animation playback.
  const previous = resumeQuietly ? null : ownMatch();
  state = latest;
  const match = ownMatch();
  if (resumeQuietly) {
    boardKey = '';
    if (match) drawMap(match, false);
    resumeQuietly = false;
  }
  render();
  continueRestart();
  if (match && previous?.id === match.id && !document.hidden && !separateWindow && !playing.hidden) {
    for (let i = previous.events.length; i < match.events.length; i++) {
      if (match.events[i].kind === 'chat') popups.say(match, match.events[i]);
    }
  }
}

async function confirmSeason(id, settings) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const {active} = await json(api);
    if (active?.id !== id || active.gameId !== gameId) throw Error('活动会话已切换，未更改其他桌的设置。');
    const action = active.view.actions.find(choice => choice.id.startsWith('configure-'));
    if (!action) {
      if (active.view.mapId === settings.mapId && active.view.rounds === settings.roundLimit) return;
      throw Error('本桌已在另一个窗口开始，请核对当前地图和轮数。');
    }
    await json('./setup', {key:action.id.slice('configure-'.length), mapId:settings.mapId, roundLimit:settings.roundLimit});
    try {
      await json(api, {op:'action', id, version:active.version, action:action.id});
      return;
    } catch (error) {
      if (attempt) throw error;
    }
  }
}

async function send(command, settings) {
  if (busy || (command.op === 'action' && (resumeQuietly || command.id === movingMatchId))) return false;
  busy = true;
  ++sequence;
  notice('');
  render();
  let ok = false;
  try {
    const result = command.op === 'confirmSetup' ? {id:command.id} : await json(api, command);
    if (settings) {
      savePending({...pendingSetup, ...settings, id:result.id});
      await confirmSeason(result.id, settings);
      savePending(null);
    }
    ok = true;
    if ((command.op === 'start' || command.op === 'confirmSetup') && dialog.open) dialog.close();
  } catch (error) {
    // A rejected start cannot claim a different window's newly opened table.
    if (command.op === 'start' && error.status >= 400 && error.status < 500 && !pendingSetup?.id) savePending(null);
    notice(error.message);
  }
  finally {
    busy = false;
    try { await refresh(); } catch (error) { notice(error.message); render(); }
  }
  return ok;
}

function showDialog(title) {
  if (dialogKind !== 'information' && dialogBody.contains(chatPanel)) {
    // A floating chat leaves the board actionable. Its next command may need another dialog.
    dialog.close();
    releaseInformation();
  }
  dialogBody.replaceChildren();
  byId('dialog-heading').textContent = title;
  if (!dialog.open) dialog.showModal();
}

function openStandard(title, path) {
  dialogKind = 'shared';
  showDialog(title);
  const frame = element('iframe', null, 'shared-tool');
  frame.title = title;
  frame.src = path;
  dialogBody.append(frame);
}

function updateInformation(match) {
  const {view} = match;
  const frame = playbackFrame(gameBoard, match.id);
  tableWindow.update(match,frame);
  const current = frame?.current ?? view.current;
  textIfChanged(byId('info-round'), (view.mapName ? view.mapName + ' · ' : '') + roundLabel(view, frame?.round ?? view.round));
  textIfChanged(byId('info-turn'), !frame && match.finished ? '已结算' : view.players[current].name + (!frame && view.farewell ? '的桌边发言' : '的回合'));
  textIfChanged(byId('info-seats-label'), '同桌店主 · ' + view.players.length + ' 位');
  const roster = byId('info-roster');
  view.players.forEach((player, seat) => {
    let line = roster.children[seat];
    if (!line) {
      line = element('li');
      line.append(element('strong'), element('span'), element('small'));
      roster.append(line);
    }
    const visible = frame?.players[seat] ?? player;
    textIfChanged(line.children[0], player.name);
    textIfChanged(line.children[1], visible.cash + ' 贝币 · ' + visible.shopCount + ' 铺');
    const location = view.board[visible.position]?.name || '';
    const target = view.board[visible.purchaseTarget];
    const intention = player.role === 'whale' && target?.kind === 'shop' ? ' · 想买' + target.name : '';
    textIfChanged(line.children[2], visible.eliminated ? '已出局' : location + intention);
  });
  const available = canChat(match);
  setVoiceTable(available && state.hearing ? match.id : null);
  byId('voice-unavailable').hidden = !available || Boolean(state.hearing);
}

function openInformation() {
  const match = ownMatch();
  if (!match) return;
  lastReadTop = notes.scrollTop;
  dialogKind = 'information';
  dialog.classList.add('information-dialog');
  showDialog('对局信息');
  dialogBody.append(chatPanel,tableWindow.side);
  chatTools.hidden = true;
  byId('table-context').hidden = false;
  notice(byId('notice').textContent);
  updateInformation(match);
  void restoreOlderCalls(match);
  notes.scrollTop = followNotes ? notes.scrollHeight : lastReadTop;
}

function showHistory() {
  dialogKind = 'history';
  showDialog('对局记录');
  const history = state?.history.filter(item => item.gameId === gameId) || [];
  if (!history.length) dialogBody.append(element('p', '这段会话还没有《鲸湾商街》的对局。'));
  for (const record of history) {
    const time = new Date(record.startedAt).toLocaleString('zh-CN', { dateStyle:'medium', timeStyle:'short' });
    const row = button(time, 'history-item', () => openStandard('对局复盘', '/plugins/games/table?replay=' + encodeURIComponent(record.id)));
    row.append(element('small', record.finished ? '已结算　→' : '进行中　→'));
    dialogBody.append(row);
  }
}

function resetNotes(filter) {
  noteFilter = filter;
  processedEvents = 0;
  pendingNotes.clear();
  followNotes = true;
  lastReadTop = 0;
  notes.replaceChildren();
  const labels = { all:'本桌全部消息', chat:'桌聊消息', activity:'对局动态' };
  notes.setAttribute('aria-label', labels[filter]);
  for (const control of document.querySelectorAll('.chat-filters [data-filter]')) {
    control.setAttribute('aria-pressed', String(control.dataset.filter === filter));
  }
}

function revealNotes(through) {
  revealedAction = through;
  let changed = false;
  for (const [seq, row] of pendingNotes) {
    if (seq > through) continue;
    row.hidden = false;
    pendingNotes.delete(seq);
    changed = true;
  }
  if (changed && followNotes) notes.scrollTop = notes.scrollHeight;
}

function showNotes(filter) {
  const match = ownMatch();
  if (!match || filter === noteFilter) return;
  resetNotes(filter);
  updateNotes(match);
}

function noteRow(match, event, seq) {
  const chat = event.kind === 'chat';
  const row = element('li', null, chat ? 'note-chat' : 'note-activity');
  row.dataset.kind = event.kind;
  const round = element('small', event.phase === 'postgame' ? '局后' : '第 ' + event.round + ' 轮');
  if (event.kind === 'action' && event.automatic === 'plan') {
    const planner = tablePersonaName(match);
    const planned = element('span', '按' + planner + '的计划', 'note-plan');
    planned.title = planner + '在上一步已授权，条件满足后执行。';
    round.append(planned);
  }
  if (chat) {
    const author = element('div', null, 'note-author');
    row.dataset.seat = String(event.seat);
    if (match.view.players[event.seat]) author.append(pawnIcon(match, event.seat));
    author.append(element('strong', match.view.players[event.seat]?.name || '同桌'), round);
    row.append(author);
  } else row.append(round);
  row.append(element('span', event.text, 'note-text'));
  if (event.kind === 'action') {
    row.dataset.actionSeq = seq;
    appendNoteCalls(row,match,callHistory.bySeq.get(seq));
  }
  return row;
}

// The live view carries a rolling trail. Opening the full history after a reload
// can also read earlier, already saved moves. No move, sound or model call is replayed.
async function restoreOlderCalls(match) {
  const archive = callHistory;
  if (archiveRequested || !match.view.seq || archive.bySeq.size >= match.view.seq) return;
  archiveRequested = true;
  try {
    const {match:saved} = await json(api+'?id='+encodeURIComponent(match.id));
    if (archive !== callHistory || saved?.id !== match.id) return;
    for (const {view} of saved.moves || []) {
      const frame = view?.trail?.at(-1);
      if (frame && !archive.bySeq.has(frame.seq)) archive.remember(match,view,[frame]);
    }
    for (const row of notes.querySelectorAll('[data-action-seq]')) {
      appendNoteCalls(row,match,archive.bySeq.get(Number(row.dataset.actionSeq)));
    }
    if (followNotes) notes.scrollTop = notes.scrollHeight;
  } catch { /* The recent live trail is still available. Retry on the next opening. */ }
  finally { if (archive === callHistory) archiveRequested = false; }
}

function canChat(match) {
  return Boolean(match && (!match.finished || match.chat?.canSendAfterFinish === true));
}

function updateChatSubmit() {
  chatSubmit.disabled = !canChat(ownMatch()) || busy || !chatInput.value.trim() || chatInput.value.length > chatInput.maxLength;
}

function rememberNotePosition() {
  if (!notes.clientHeight) return;
  // A textarea resize can arrive in the same frame as scrolling up to read.
  // Preserve that move even before the observer has seen the new viewport.
  const scrolledToStart = lastReadTop > 2 && notes.scrollTop <= 2 && notes.scrollHeight > notes.clientHeight + 2;
  if (scrolledToStart || (notesHeight && notes.clientWidth === notesWidth && notes.clientHeight === notesHeight)) {
    lastReadTop = notes.scrollTop;
    followNotes = notes.scrollHeight - notes.scrollTop - notes.clientHeight <= 2;
  }
}

notes.addEventListener('scroll', rememberNotePosition, { passive:true });
new ResizeObserver(() => {
  rememberNotePosition();
  notesWidth = notes.clientWidth;
  notesHeight = notes.clientHeight;
  if (followNotes) notes.scrollTop = notes.scrollHeight;
}).observe(notes);

function updateNotes(match) {
  chatInput.disabled = !canChat(match);
  chatInput.placeholder = chatInput.disabled ? '这桌已结算，可回看消息' : '和同桌聊两句…';
  updateChatSubmit();
  if (processedEvents === match.events.length && notes.childElementCount) return;
  callHistory.remember(match,match.view);
  // Events are append-only. Append new rows so reading earlier messages never loses its place.
  if (processedEvents) rememberNotePosition();
  const rows = document.createDocumentFragment();
  // Each action has one public note. Count backwards from the newest action so
  // old saved games can keep their earlier notes. Chat remains visible as it arrives.
  let seq = match.view.seq;
  for (let i = match.events.length - 1; i >= processedEvents; i--) {
    const event = match.events[i];
    const category = event.kind === 'chat' ? 'chat' : 'activity';
    if (noteFilter === 'all' || noteFilter === category) {
      const row = noteRow(match, event, seq);
      if (event.kind === 'action' && seq > revealedAction) {
        row.hidden = true;
        pendingNotes.set(seq, row);
      }
      rows.prepend(row);
    }
    if (event.kind === 'action') seq--;
  }
  processedEvents = match.events.length;
  if (rows.childElementCount) {
    notes.querySelector('.notes-empty')?.remove();
    notes.append(rows);
    if (followNotes) {
      notes.scrollTop = notes.scrollHeight;
      // A reader can scroll back before the browser delivers this scroll event.
      lastReadTop = notes.scrollTop;
    }
  } else if (!notes.childElementCount) {
    const empty = { all:'这桌还没有消息。', chat:'还没有人发言。', activity:'还没有对局动态。' };
    notes.append(element('li', empty[noteFilter], 'notes-empty'));
  }
}

async function sendChat(e) {
  e.preventDefault();
  const match = ownMatch(), text = chatInput.value.trim();
  if (!text || busy || !canChat(match) || chatInput.value.length > chatInput.maxLength) return;
  if (chatAttempt?.text !== text) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    chatAttempt = { text, requestId:Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('') };
  }
  if (document.activeElement === chatSubmit) chatInput.focus({ preventScroll:true });
  const sent = await send({ op:'chat', id:match.id, ...chatAttempt });
  if (!sent || ownMatch()?.id !== match.id) return;
  if (chatInput.value.trim() === text) chatInput.value = '';
  chatAttempt = null;
  updateChatSubmit();
  if (noteFilter === 'activity') showNotes('all');
  followNotes = true;
  notes.scrollTop = notes.scrollHeight;
}

byId('close-dialog').addEventListener('click', () => dialog.close());
function releaseInformation() {
    tableWindow.reset();
    setVoiceTable(null);
    for (const id of ['table-context', 'voice-unavailable', 'info-error']) byId(id).hidden = true;
    byId('info-seats').open = false;
    byId('info-roster').replaceChildren();
    chatTools.hidden = false;
    playing.append(chatPanel);
    dialog.classList.remove('information-dialog');
    notes.scrollTop = followNotes ? notes.scrollHeight : lastReadTop;
    if (!playing.hidden) chatTools.focus({preventScroll:true});
}
dialog.addEventListener('close', () => {
  // Native close is queued. A modal-to-floating switch has already reopened this very window.
  if (dialog.open) return;
  queuedStart = null;
  setupMatch = null;
  byId('setup-error').hidden = true;
  if (dialogBody.contains(chatPanel)) releaseInformation();
  if (dialogBody.contains(pawnPickerRoot) && !byId('start-form').contains(pawnPickerRoot)) {
    byId('pawn-setup').append(pawnPickerRoot);
    pawnPicker.setMatch(null, state?.inviteeName || '本地 AI');
  }
  // A new table uses the same seating controls as the first one.
  if (dialogBody.contains(byId('start-form'))) setup.insertBefore(byId('start-form'), byId('occupied'));
  dialogBody.replaceChildren();
  dialogKind = null;
});
byId('rules-button').addEventListener('click', () => {
  dialogKind = 'rules';
  showDialog('玩法');
  const match = ownMatch();
  const rules = match?.finished ? match.view.rules : preview?.rules ?? match?.view.rules;
  dialogBody.append(element('p', rules || '正在读取游戏规则…'));
});
byId('roll-dice').addEventListener('click', () => playChoice('roll'));
byId('barrier-confirm').onclick = () => placeSelectedBarrier(Number(byId('barrier-tile').value));
function dismissBarrierPick() {
  cancelBarrierPick();
  const match = ownMatch();
  if (match) renderActions(match);
  bagOpener.focus({preventScroll:true});
}
byId('barrier-cancel').onclick = dismissBarrierPick;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && barrierTurn && !dialog.open) {
    event.preventDefault(); dismissBarrierPick();
  }
});
function openBag(event) {
  if (!ownMatch()?.view.items?.length) return;
  bagOpener = event.currentTarget;
  cancelBarrierPick();
  dialogKind = 'bag';
  bagKey = '';
  showDialog('我的背包');
  renderBag();
}
bagButton.addEventListener('click', openBag);
rollBag.addEventListener('click', openBag);
byId('history-button').addEventListener('click', showHistory);
restartButton.addEventListener('click', openNewGame);
byId('cancel-start').addEventListener('click', () => dialog.close());
byId('retry-farewell').addEventListener('click', () => {
  const match = ownMatch();
  if (match?.id === setupMatch?.id && match?.view.farewell && state.error && !state.busy) {
    void send({op:'retry', id:match.id});
  }
});
byId('change-pawns').addEventListener('click', () => {
  const match = ownMatch();
  if (!match) return;
  dialogKind = 'pawns';
  showDialog('棋子外观');
  pawnPicker.setMatch(match, tablePersonaName(match));
  dialogBody.append(pawnPickerRoot);
});
for (const control of document.querySelectorAll('.chat-filters [data-filter]')) {
  control.addEventListener('click', () => showNotes(control.dataset.filter));
}
chatTools.addEventListener('click', openInformation);
byId('chat-compose').addEventListener('submit', sendChat);
chatInput.addEventListener('input', updateChatSubmit);
chatInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!chatSubmit.disabled) byId('chat-compose').requestSubmit();
});
invite.addEventListener('change', updateSetup);
bots.addEventListener('change', () => { botChoice = true; updateSetup(); });
for (const field of [mapSelect, seasonMode, customRounds]) field.addEventListener('input', () => {
  if (playing.hidden) showSetup(); else updateSetup();
});
function startTable(seating, settings) {
  const customize = settings.mapId !== 'harbor' || settings.roundLimit !== 18;
  savePending(customize ? {...settings, previous:state.active?.id ?? null, at:Date.now()} : null);
  return send({op:'start', gameId, seating}, customize ? settings : null);
}

function continueRestart() {
  if (!queuedStart || busy) return;
  const match = ownMatch();
  if (!dialog.open || dialogKind !== 'setup' || match?.id !== queuedStart.id) { queuedStart = null; return; }
  if (!match.finished) return;
  // On an automatic restart the setup dialog covers table talk. Give the last
  // spoken line a moment here before the old table leaves the screen.
  if (!queuedStart.quote && match.settlementSeq) {
    const line = match.events[match.settlementSeq - 2];
    if (line?.kind === 'chat' && line.seq > queuedStart.afterSeq && match.roles?.[line.seat] === 'whale') {
      queuedStart.quote = match.view.players[line.seat].name + '：' + line.text;
      queuedStart.readUntil = Date.now() + Math.min(8000, Math.max(3500, [...line.text].length * 160));
      updateSetup();
    }
  }
  if (state.busy || Date.now() < (queuedStart.readUntil ?? 0)) return;
  if (!fullySettled(match)) {
    if (state.error) {
      queuedStart = null;
      notice('本局已收桌。请关闭设置，在原桌处理局后记录后再开一局。');
      updateSetup();
    }
    return;
  }
  const {seating, settings} = queuedStart;
  queuedStart = null;
  void startTable(seating, settings);
}

byId('start-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (start.disabled) return;
  const settings = {mapId:mapSelect.value, roundLimit:selectedLimit()};
  const match = ownMatch();
  if (recoverSetup(match)) {
    void send({op:'confirmSetup', id:match.id}, settings);
    return;
  }
  const seating = {inviteWhale:invite.checked, botCount:Number(bots.value)};
  if (dialog.open && dialogKind === 'setup') {
    if (!match || match.id !== setupMatch?.id) return;
    if (!match.finished) {
      if (restartUnavailable(match)) return;
      const source = setupMatch;
      const ended = await send({op:'action', id:match.id, version:source.version, action:'end-season'});
      if (ended && dialog.open && dialogKind === 'setup' && setupMatch === source && ownMatch()?.id === match.id) {
        queuedStart = {id:match.id, afterSeq:match.events.at(-1)?.seq ?? 0, seating, settings};
        updateSetup();
        continueRestart();
      }
      return;
    }
  }
  void startTable(seating, settings);
});

async function poll() {
  const cycle = ++pollCycle;
  clearTimeout(pollTimer);
  if (!document.hidden && !busy && !separateWindow) {
    try { await refresh(); }
    catch (error) { notice(error.message); }
  }
  if (cycle === pollCycle && !separateWindow) pollTimer = setTimeout(poll, state?.busy ? 450 : 1450);
}

function resumeTable() {
  if (separateWindow || document.hidden) return;
  // The table may have advanced while it was out of view. Show that position
  // once, then play the next foreground roll even when the version was unchanged.
  resumeQuietly = true;
  const match = ownMatch();
  if (match) renderActions(match);
  void poll();
}

installWindow();
json('./preview.json').then(value => {
  preview = value;
  byId('site-count').textContent = value.board.length + ' 站';
  byId('round-count').textContent = value.rounds + ' 轮';
  byId('starting-cash').textContent = value.startingCash + ' 贝币';
  boardKey = '';
  render();
}).catch(error => notice(error.message));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) resumeTable();
  else {
    ++pollCycle;
    ++sequence;
    clearTimeout(pollTimer);
    movingMatchId = null;
  }
});
window.addEventListener('pageshow', event => { if (event.persisted) resumeTable(); });
window.addEventListener('pagehide', () => { ++pollCycle; clearTimeout(pollTimer); });
poll();
