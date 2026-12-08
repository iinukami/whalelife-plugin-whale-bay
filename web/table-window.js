/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
function node(tag,text,cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(text,fn) {
  const b = node('button',text);
  b.type = 'button';
  b.addEventListener('click',fn);
  return b;
}
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

// The window hosts the original chat form, log and recorder. Switching size keeps the draft and focus.
export function attachTableWindow(dialog, locate) {
  const head = dialog.querySelector('.dialog-head');
  const close = dialog.querySelector('#close-dialog');
  const resize = button('缩小浮窗',() => setFloating(!floating));
  resize.className = 'wb-info-size';
  const pocketTab = button('查资料',() => setPocket(!pocket));
  pocketTab.className = 'wb-pocket-switch';
  head.insertBefore(pocketTab,close);
  head.insertBefore(resize,close);
  let floating = false, pocket = false, bounds, drag, panel = '局势', match, frame, last = '';
  const side = node('aside',null,'wb-desk-info');
  side.setAttribute('aria-label','对局资料');
  const tabs = node('div',null,'wb-desk-tabs');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label','资料分类');
  const content = node('div',null,'wb-desk-page');
  side.append(tabs,content);
  for (const name of ['局势','店主','地产与地点']) {
    tabs.append(button(name,() => { panel = name; paint(); }));
  }
  function setPocket(value) {
    pocket = value;
    dialog.classList.toggle('wb-show-info',pocket);
    pocketTab.textContent = pocket ? '回到桌聊' : '查资料';
  }
  function constrain(rect) {
    const topEdge = document.body.classList.contains('wb-map-fullscreen')
      ? Math.ceil(document.querySelector('.titlebar').getBoundingClientRect().bottom) + 2 : 2;
    const availableHeight = Math.max(1,innerHeight-topEdge-2);
    const width = clamp(rect.width,Math.min(335,innerWidth),innerWidth-4);
    const height = clamp(rect.height,Math.min(240,availableHeight),availableHeight);
    return {width,height,left:clamp(rect.left,2,innerWidth-width-2),top:clamp(rect.top,topEdge,innerHeight-height-2)};
  }
  function position(rect) {
    bounds = constrain(rect);
    for (const [key,value] of Object.entries(bounds)) dialog.style[key] = value+'px';
  }
  function clearGeometry() {
    for (const prop of ['width','height','left','top']) dialog.style.removeProperty(prop);
  }
  function setFloating(value) {
    if (floating === value || !dialog.open) return;
    const focus = document.activeElement;
    if (floating) bounds = constrain(dialog.getBoundingClientRect());
    dialog.close();
    floating = value;
    dialog.classList.toggle('wb-floating',value);
    resize.textContent = value ? '展开大窗' : '缩小浮窗';
    resize.setAttribute('aria-pressed', String(value));
    head.tabIndex = value ? 0 : -1;
    head.title = value ? '拖动标题栏移动窗口，也可使用方向键' : '';
    if (value) {
      dialog.show();
      position(bounds || {width:460,height:425,left:innerWidth-482,top:Math.round(innerHeight*.16)});
    } else {
      clearGeometry();
      dialog.showModal();
    }
    if (focus && dialog.contains(focus)) focus.focus({preventScroll:true});
  }
  head.addEventListener('pointerdown',event => {
    if (!floating || event.button !== 0 || event.target.closest('button')) return;
    const r = dialog.getBoundingClientRect();
    drag = {dx:event.clientX-r.left,dy:event.clientY-r.top,id:event.pointerId};
    head.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  head.addEventListener('pointermove',event => {
    if (!drag || event.pointerId !== drag.id) return;
    const r = dialog.getBoundingClientRect();
    position({width:r.width,height:r.height,left:event.clientX-drag.dx,top:event.clientY-drag.dy});
  });
  head.addEventListener('lostpointercapture',() => { drag = null; });
  head.addEventListener('keydown',event => {
    if (!floating || event.target !== head || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const r = dialog.getBoundingClientRect();
    position({width:r.width,height:r.height,left:r.left+(event.key==='ArrowLeft'?-16:event.key==='ArrowRight'?16:0),
      top:r.top+(event.key==='ArrowUp'?-16:event.key==='ArrowDown'?16:0)});
  });
  window.addEventListener('resize',() => { if (floating && dialog.open) position(dialog.getBoundingClientRect()); });
  function placeLink(tile) {
    const b = button(tile.name+' ↗',() => { setFloating(true); setPocket(false); locate(tile.id); });
    b.className = 'wb-desk-link';
    return b;
  }
  function paint() {
    if (!match) return;
    const view = match.view, plots = frame?.board || view.board;
    const rows = view.players.map((p,i) => ({...p,...frame?.players[i]}));
    const who = rows[frame?.current ?? view.current];
    const key = JSON.stringify([panel,match.id,match.version,view.seq,frame?.round,frame?.current,
      rows.map(p=>[p.position,p.cash,p.shopCount,p.eliminated]),plots.map(t=>[t.owner,t.level,t.chainRent])]);
    if (last === key) return;
    last = key;
    for (const b of tabs.children) b.setAttribute('aria-pressed',String(b.textContent===panel));
    const children = [];
    function row(first,second) {
      const line = node('div',null,'wb-desk-row');
      line.append(typeof first === 'string' ? node('strong',first) : first, node('span',second));
      children.push(line);
    }
    if (panel === '局势') {
      const turnTitle = !frame && view.farewell ? who.name+'的桌边发言' : who.name+'的回合';
      children.push(node('h3',(!frame && match.finished) ? '本桌已结算' : turnTitle));
      if (!frame) children.push(node('p',view.message || ''));
      if (plots[who.position]) row(placeLink(plots[who.position]),'当前地点');
      children.push(node('h3','店主账本'));
      const ledger = node('table',null,'wb-desk-ledger');
      ledger.setAttribute('aria-label','店主账本，金额单位为贝币');
      const header = ledger.createTHead().insertRow();
      for (const label of ['店主','房屋数','现金','店产','净资产']) header.append(node('th',label));
      const body = ledger.createTBody();
      for (const player of rows) {
        const line = body.insertRow();
        const owned = plots.filter(t => t.owner === player.seat);
        let property = Number.isFinite(player.netWorth) ? player.netWorth - player.cash : null;
        if (frame) {
          // Use the storefronts visible at this instant, before later sales play back.
          property = owned.every(t => Number.isFinite(t.buyoutPrice)) && !view.items?.some(i => i.id === 'wind')
            ? owned.reduce((sum,t) => sum + t.buyoutPrice / 2, 0) : null;
        }
        const houses = node('td',null,'wb-desk-count');
        houses.append(node('strong',owned.length),' 栋');
        line.append(node('th',player.name),houses,node('td',player.cash),node('td',property ?? '—'),
          node('td',property == null ? '—' : player.cash + property));
      }
      children.push(ledger);
      children.push(node('h3','捷径通行'));
      for (const route of view.routes || []) row(route.name,route.open ? route.fare+' 贝币' : '本轮关闭');
    } else if (panel === '店主') {
      for (const p of rows) {
        const name = node('h3',p.name + (p.eliminated ? ' · 已出局' : ''));
        children.push(name);
        row('现金',p.cash+' 贝币');
        const owned = plots.filter(t => t.owner === p.seat);
        for (const t of owned) row(placeLink(t), t.level+' 级');
        if (!owned.length) row('名下地产','尚未开店');
      }
    } else {
      for (const t of plots) row(placeLink(t),t.kind === 'shop' ?
        (t.owner == null ? t.price+' 贝币可开店' : rows[t.owner].name+' · '+t.level+' 级') :
        ({pier:'码头',market:'集市',event:'事件'}[t.kind] || '地点'));
    }
    content.replaceChildren(...children);
  }
  return {
    side,
    float() { setFloating(true); },
    update(m,f) { match = m; frame = f; paint(); },
    reset() {
      if (floating) bounds = constrain(dialog.getBoundingClientRect().width ? dialog.getBoundingClientRect() : bounds);
      floating = false; drag = null; match = null; last = ''; panel = '局势';
      dialog.classList.remove('wb-floating'); setPocket(false); clearGeometry();
      head.removeAttribute('tabindex'); head.title = ''; resize.textContent = '缩小浮窗';
      resize.setAttribute('aria-pressed','false'); side.remove();
    },
  };
}
