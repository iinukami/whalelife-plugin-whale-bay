/*! Copyright (c) 2026 iinukami and contributors. SPDX-License-Identifier: AGPL-3.0-only */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { act, newGame, view } from '../src/engine.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const origin = 'http://127.0.0.1:41773';
const base = '/plugins/games/whale-bay-shops/';
const media = {js:'text/javascript',css:'text/css',webp:'image/webp',html:'text/html'};

// Exercise the shipping frontend with real rule transitions. Intercept only the host transport.
test('桌面两幅地图、固定门址、全屏资料浮窗及路障和岔口', {timeout:70000}, async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.WHALELIFE_CHROMIUM});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'});
    page.setDefaultTimeout(7000);
    const errors = [], commands = [];
    page.on('pageerror',e => errors.push(e.message));
    const gameId = 'whale-bay-shops';
    let state, events, version;
    const load = (mapId,position,botCount=0) => {
      state = newGame({inviteWhale:false,botCount,mapId},6);
      state.players[0].position = position;
      state.players[0].inventory.barrier = 1;
      state.shops[1] = {owner:0,level:1};
      events = []; version = 1;
    };
    load('harbor',0);
    state.shops[1].level = 2;
    await page.route(origin+'/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/plugins/games/api') {
        const cmd = route.request().postDataJSON();
        if (cmd) {
          commands.push(cmd);
          if (cmd.op === 'action') {
            const next = act(state,cmd.action);
            state = next.state;
            events.push({kind:'action',text:next.events.join(' '),round:state.round,at:new Date().toISOString()});
          } else if (cmd.op === 'chat') events.push({kind:'chat',text:cmd.text,name:'你',seat:0,round:state.round,at:new Date().toISOString()});
          version++;
        }
        return route.fulfill({json:{games:[{id:gameId}],history:[],busy:false,hearing:false,
          active:{gameId,id:'atlas-'+state.mapId,view:view(state),roles:state.players.map(p=>p.role),finished:state.phase==='finished',version,events}}});
      }
      let file = path.startsWith(base) ? path.slice(base.length) : '';
      if (file === 'preview.json') return route.fulfill({json:{...view(state),startingCash:320}});
      if (file === 'table') file = 'table.html';
      if (!/^[-\w]+\.(js|css|webp|html)$/.test(file)) return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:media[file.split('.').at(-1)],body:await readFile(new URL('../web/'+file,import.meta.url))});
    });
    await page.goto(origin+base+'table');
    const map = page.locator('#game-board .wb-map');
    await map.waitFor();
    const styles = map.locator('.wb-map-styles button');
    assert.deepEqual(await styles.allTextContents(),['原画','清晰棋盘']);
    assert.equal(await map.getAttribute('data-display-mode'),'art');
    assert.equal(await map.locator('[data-tile="0"] .wb-disc').innerText(),'0');
    assert.equal(await map.locator('[data-tile="11"] .wb-disc').innerText(),'11');
    const back = () => map.locator('.wb-atlas').evaluate(el => getComputedStyle(el,'::before').backgroundImage);
    assert.match(await back(),/harbour-atlas.webp/);
    await styles.nth(1).click();
    assert.match(await back(),/harbour-clear.webp/);
    await styles.first().click();
    assert.equal(await map.locator('.wb-storefront').count(),16);
    const locate = map.locator('.wb-locate');
    assert.deepEqual(await locate.locator('optgroup[label="街区"] option').allTextContents(),['码头街','渔市巷','灯塔路','潮汐坊']);
    await locate.selectOption('area-1');
    assert.equal(await map.getAttribute('data-camera'),'browse');
    const width = () => map.locator('.wb-atlas').evaluate(el => el.clientWidth);
    const beforeZoom = await width();
    await map.locator('.wb-more').click();
    assert.ok(await width()>beforeZoom);
    await map.locator('.wb-less').click();
    assert.ok(Math.abs(await width()-beforeZoom)<2);
    await map.locator('.wb-follow').click();
    await map.locator('.wb-full-label').click();
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    const dlg = page.locator('#desk-dialog');
    await dlg.locator('#chat-input').waitFor();
    assert.equal(await dlg.evaluate(el => el.matches(':modal')),false);
    const ledger = dlg.getByRole('table',{name:/店主账本/});
    await dlg.getByRole('button',{name:'查资料'}).click();
    assert.deepEqual(await ledger.locator('thead th').allTextContents(),['店主','房屋数','现金','店产','净资产']);
    const firstRow = ledger.locator('tbody tr').first();
    assert.deepEqual(await firstRow.locator('th,td').allTextContents(),['你','1 栋','320','87','407']);
    await dlg.getByRole('button',{name:'回到桌聊'}).click();
    const rect = await dlg.boundingBox();
    const hud = await page.locator('#my-desk').boundingBox();
    assert.ok(hud && hud.y < 80 && hud.y + hud.height < rect.y, '全屏桌况在信息窗上方');
    const head = await dlg.locator('.dialog-head').boundingBox();
    await page.mouse.move(head.x+55,head.y+15);
    await page.mouse.down();
    await page.mouse.move(head.x-175,head.y+75,{steps:5});
    await page.mouse.up();
    const shifted = await dlg.boundingBox();
    assert.ok(rect.x-shifted.x>170 && shifted.y>rect.y+30,'可拖动浮窗');
    await dlg.locator('#chat-input').fill('沿港看看');
    await dlg.locator('.wb-info-size').click();
    assert.ok(await dlg.evaluate(el => el.matches(':modal')));
    assert.deepEqual(await firstRow.locator('th,td').allTextContents(),['你','1 栋','320','87','407']);
    assert.equal(await dlg.locator('#chat-input').inputValue(),'沿港看看');
    await dlg.locator('.wb-desk-tabs').getByRole('button',{name:'地产与地点'}).click();
    await dlg.locator('.wb-desk-link').filter({hasText:'船票小亭'}).click();
    assert.equal(await dlg.evaluate(el => el.matches(':modal')),false);
    await dlg.locator('#chat-submit').click();
    await dlg.locator('#notes').getByText('沿港看看').waitFor();
    assert.ok(commands.some(c => c.op==='chat' && c.text==='沿港看看'));
    await dlg.locator('#close-dialog').click();
    await map.locator('.wb-full-label').click();
    await page.waitForFunction(() => !document.fullscreenElement);
    await page.locator('#bag-open').click();
    const barrierArt = await page.locator('.bag-item[data-item="barrier"] canvas').evaluate(canvas => {
      const ctx = canvas.getContext('2d');
      const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let painted = 0;
      for (let i=3; i<pixels.length; i+=4) if (pixels[i]>200) painted++;
      return {image:canvas.toDataURL(), coverage:painted/(pixels.length/4)};
    });
    assert.ok(barrierArt.coverage>.25 && barrierArt.coverage<.8,'路障棋具有可见的独立轮廓');
    await page.getByRole('button',{name:'选位置放路障'}).click();
    assert.equal(await map.locator('.wb-barrier-target').count(),7);
    const preview = map.locator('.wb-barrier-preview');
    assert.equal(await preview.evaluate(c=>c.parentElement.dataset.tile),'0');
    await page.locator('#barrier-tile').selectOption('1');
    assert.equal(await preview.evaluate(c=>c.parentElement.dataset.tile),'1');
    assert.equal(await preview.evaluate(c=>c.toDataURL()),barrierArt.image);
    await map.locator('.wb-tile[data-tile="2"]').focus();
    assert.equal(await preview.evaluate(c=>c.parentElement.dataset.tile),'2');
    await page.locator('#barrier-tile').focus();
    assert.equal(await preview.evaluate(c=>c.parentElement.dataset.tile),'1');
    // Capture world-relative door position on every display frame during an actual step;
    // the camera and pawns can move while the building remains pinned to the painting.
    await page.evaluate(() => {
      window.atlasPoints = [];
      function sample() {
        const scene = document.querySelector('#game-board .wb-map'), root = scene?.querySelector('.wb-atlas');
        const shop = root?.querySelector('[data-tile="1"] canvas'), pawn = root?.querySelector('.wb-moving');
        if (shop && pawn) {
          const world=root.getBoundingClientRect(), building=shop.getBoundingClientRect(), p=pawn.getBoundingClientRect();
          window.atlasPoints.push([(building.x+building.width/2-world.x)/world.width,
            (building.bottom-world.y)/world.height,(p.x-world.x)/world.width,(p.y-world.y)/world.height]);
        }
        if (!window.atlasStop) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    const target = map.locator('[data-tile="1"].wb-barrier-target');
    const hit = await target.evaluate(el => {
      const rect = n => [n.getBoundingClientRect().x,n.getBoundingClientRect().y,n.getBoundingClientRect().width,n.getBoundingClientRect().height].map(Math.round);
      const [x,y,w,h] = rect(el);
      return {reachable:el.contains(document.elementFromPoint(x+w/2,y+h/2)),boxes:Object.fromEntries(
        ['.wb-tile[data-tile="1"]','.wb-atlas','.wb-viewport','.wb-map','.map-section','.map-surface','#barrier-pick'].map(s=>[s,rect(document.querySelector(s))]))};
    });
    assert.ok(hit.reachable,JSON.stringify(hit));
    await target.click();
    const placed = map.locator('.wb-barrier');
    await placed.waitFor();
    assert.equal(await placed.evaluate(c=>c.toDataURL()),barrierArt.image);
    assert.match(await map.locator('.wb-tile[data-tile="1"]').getAttribute('aria-label'),/放置的路障/);
    assert.equal(await preview.count(),0);
    await page.locator('#actions [data-action="upgrade"]').waitFor();
    assert.equal(state.players[0].position,1);
    assert.equal(await map.locator('.wb-barrier').count(),0);
    assert.doesNotMatch(await map.locator('.wb-tile[data-tile="1"]').getAttribute('aria-label'),/放置的路障/);
    const points = await page.evaluate(() => { window.atlasStop=true; return window.atlasPoints; });
    assert.ok(points.length>5);
    const spread = i => Math.max(...points.map(p=>p[i]))-Math.min(...points.map(p=>p[i]));
    assert.ok(spread(0)<.00015 && spread(1)<.00015,'门址留在同一底图坐标');
    assert.ok(spread(2)>.018 || spread(3)>.018,'棋子确实沿街移动');
    load('island',3);
    state = act(state,'use-compass-2').state;
    await page.reload();
    await map.locator('[data-route-action="ferry"]').waitFor();
    assert.match(await back(),/harbour-island.webp/);
    await styles.nth(1).click();
    assert.match(await back(),/harbour-island.webp/);
    assert.notEqual(await map.locator('.wb-atlas').evaluate(el => getComputedStyle(el,'::before').filter),'none');
    assert.equal(await map.locator('.wb-route-end').count(),2);
    const expected = view(state).routeChoice.shortcutTo;
    await map.locator('[data-route-action="ferry"]').click();
    await page.waitForFunction(() => !document.querySelector('.wb-route-end'));
    assert.ok(commands.some(c => c.action==='ferry'));
    assert.equal(state.players[0].position,expected);
    // Buying out a developed shop moves exactly one building between owners.
    load('harbor',0,1);
    state.shops[1] = {owner:1,level:2};
    state = act(state,'use-compass-1').state;
    await page.reload();
    await page.locator('#chat-tools').click();
    const secondRow = ledger.locator('tbody tr').nth(1);
    assert.equal(await firstRow.locator('td').first().textContent(),'0 栋');
    assert.equal(await secondRow.locator('td').first().textContent(),'1 栋');
    const purchase = act(state,'buyout');
    state = purchase.state; version++;
    events.push({kind:'action',seat:0,round:state.round,text:purchase.events.join(' '),at:new Date().toISOString()});
    await firstRow.getByRole('cell',{name:'1 栋',exact:true}).waitFor();
    assert.equal(await secondRow.locator('td').first().textContent(),'0 栋');
    // Two actions arrive in one update. Keep the player's one shop visible while
    // walking, then show zero when the purchase spends the last coins.
    load('harbor',0);
    state.players[0].cash = 65;
    await page.reload();
    await page.locator('#chat-tools').click();
    await page.evaluate(() => {
      document.addEventListener('whale-bay:step', e => {
        if (e.detail.phase === 'step') window.walkingShopCount = document.querySelector('.wb-desk-ledger tbody td').textContent;
      });
    });
    for (const action of ['use-compass-2','buy']) {
      const next = act(state,action);
      state = next.state; version++;
      events.push({kind:'action',seat:0,round:state.round,text:next.events.join(' '),at:new Date().toISOString()});
    }
    await firstRow.getByRole('cell',{name:'0 栋',exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.walkingShopCount),'1 栋','走棋时只展示已播放的产权');
    assert.deepEqual(await firstRow.locator('th,td').allTextContents(),['你','0 栋','0','0','0']);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
