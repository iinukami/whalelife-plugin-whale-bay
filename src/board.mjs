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

export const news = [
  { name: '周末客轮靠港，游客买走一批伴手礼', cash: 32 },
  { name: '渔灯节开幕，摊位的预订款到账', cash: 42 },
  { name: '旧木箱翻新，省下本周包装费', cash: 20 },
  { name: '邻街团购顺利交货', cash: 28 },
  { name: '临时加固遮雨篷', cash: -24 },
  { name: '岸边涨潮，补缴搬运费', cash: -18 },
];
