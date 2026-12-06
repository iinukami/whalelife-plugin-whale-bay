/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Indices are part of the saved board. New boards should get their own rules version.
function shop(name, group, price, rents, upgradeCosts) {
  return { kind: 'shop', name, group, price, rents, upgradeCosts };
}

export const board = [
  { kind: 'pier', name: '鲸湾码头' },
  shop('船票小亭', '码头街', 55, [10, 20, 36], [32, 52]),
  shop('鱼丸摊', '码头街', 65, [12, 24, 42], [36, 56]),
  { kind: 'event', name: '港务电台' },
  shop('海盐冰室', '码头街', 75, [14, 28, 48], [40, 60]),
  shop('水手面包房', '码头街', 85, [16, 32, 54], [44, 66]),
  { kind: 'market', name: '早潮鱼市' },
  shop('贝壳花铺', '渔市巷', 80, [16, 30, 52], [42, 64]),
  { kind: 'event', name: '漂流信筒' },
  shop('渔网工坊', '渔市巷', 90, [18, 34, 58], [46, 70]),
  shop('小满酱园', '渔市巷', 100, [20, 38, 64], [50, 76]),
  shop('银鳞食堂', '渔市巷', 110, [22, 42, 70], [54, 82]),
  { kind: 'event', name: '灯塔驿站' },
  shop('海图书局', '灯塔路', 95, [18, 36, 62], [48, 74]),
  shop('海玻璃工坊', '灯塔路', 105, [20, 40, 68], [54, 80]),
  { kind: 'event', name: '风向标' },
  shop('灯影茶馆', '灯塔路', 115, [22, 44, 74], [58, 86]),
  shop('观潮照相馆', '灯塔路', 125, [24, 48, 80], [62, 92]),
  { kind: 'market', name: '晚风夜市' },
  shop('浪花唱片行', '潮汐坊', 110, [22, 42, 72], [56, 84]),
  { kind: 'event', name: '湾口公告栏' },
  shop('风帆裁缝铺', '潮汐坊', 120, [24, 46, 78], [60, 90]),
  shop('潮纹陶社', '潮汐坊', 130, [26, 50, 84], [64, 96]),
  shop('月湾客栈', '潮汐坊', 145, [28, 54, 90], [70, 104]),
].map((tile, id) => ({ ...tile, id }));

export const districts = Map.groupBy(board.filter(tile => tile.kind === 'shop'), tile => tile.group);

export const rounds = 18;
export const soloTarget = 860;
export const startingCash = 320;
export const maxBots = 4;
export const basePierIncome = 75;
export const pierIncomePerLevel = 8;
export const baseMarketIncome = 18;
export const marketIncomePerLevel = 10;
const compassPrice = 24;
export const items = [
  { id:'compass', name:'遥控骰', price:compassPrice, description:'用掉一枚，自选走 1 至 6 格。' },
  { id:'barrier', name:'路障', price:2 * compassPrice, description:'掷骰前放在脚下或沿街前后三格。放脚下本次留在原地结算，放别处随后掷普通骰。第一个走到路障的人停在该格结算，路障消失。' },
];

// A shortcut consumes one die step. Only physically passing the pier pays its income.
export const routes = [
  { id: 'ferry', name: '横湾渡船', from: 6, to: 15, fare: 18, parity: 1 },
  { id: 'bridge', name: '潮门栈桥', from: 18, to: 4, fare: 12, parity: 0 },
];

export const levels = {
  harbor: { name:'四区港湾', routes },
  island: { name:'环岛商路', routes:[
    { id:'ferry', name:'灯塔邮船', from:3, to:12, fare:10, parity:1 },
    { id:'bridge', name:'花市连桥', from:20, to:7, fare:16, parity:0 },
  ] },
};

export const news = [
  { tile: 3, id: 'radio', title: '渔港点歌台', body: '电台在替赶集的船队招募摊主。可以当场领播音酬金，也可以预订下次市集的好摊位。',
    payout: 22, offer: '预订摊位', cost: 8, bonus: 'marketBonus', amount: 70 },
  { tile: 3, id: 'fog', title: '白雾里的汽笛', body: '你替靠港的客轮辨认进港旗号，船长把引航费装进一只铁皮盒。', cash: 32 },
  { tile: 8, id: 'letter', title: '寄往码头的明信片', body: '海员托你转交一叠沾着海盐的明信片。可在信筒旁帮忙分拣，也可买防水封套，亲自带到码头。',
    payout: 18, offer: '接下投递', cost: 6, bonus: 'pierBonus', amount: 58 },
  { tile: 8, id: 'bottle', title: '海里的玻璃星星', body: '漂来的小瓶里藏着一颗旧航标灯珠，街坊为这场寻物游戏凑了奖金。', cash: 26 },
  { tile: 12, id: 'lantern', title: '灯塔互助夜', body: '灯塔轮值簿还缺一班人。可以拿今天的值班费，或入会领取能替你付店费的互助券。',
    payout: 18, offer: '加入互助会', cost: 5, bonus: 'rentCredit', amount: 68 },
  { tile: 12, id: 'charts', title: '旧海图换新', body: '驿站为沿街铺面换上新潮汐表，按你经营的店数支付分发报酬。', cash: 18, perShop: 7 },
  { tile: 15, id: 'regatta', title: '纸帆抢风赛', body: '孩子们的纸帆船在海面排成一线。守在终点可赚记时费，参赛押中风向则有奖金。',
    payout: 16, offer: '报名押风向', cost: 12, bonus: 'race', amount: 64 },
  { tile: 15, id: 'awning', title: '风掀帆布棚', body: '西南阵风掀起了公共候船棚，大家合出修缮费，将四角重新扎紧。', cash: -18 },
  { tile: 20, id: 'night-market', title: '鱼灯夜游', body: '夜游船临时加开。卖完手中的灯穗便可收工，也可交订金承包下次集市的灯摊。',
    payout: 24, offer: '承包灯摊', cost: 10, bonus: 'marketBonus', amount: 82 },
  { tile: 20, id: 'tide', title: '潮水漫过仓门', body: '仓门前的潮水淹到了脚背，你雇了辆独轮车把纸箱运上高台。', cash: -16 },
];
