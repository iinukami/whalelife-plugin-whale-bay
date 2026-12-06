/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Coordinates from the 1672 × 941 harbour illustration. Both map styles share the same streets and doorways.
const places = {
  pier:[153,783,'south','鲸湾码头'],tickets:[253,758,'north','船票小亭'],
  fishball:[352,730,'south','鱼丸摊'],radio:[505,687,'east','港务电台'],
  ice:[504,552,'west','海盐冰室'],bakery:[236,462,'west','水手面包房'],
  market:[524,371,'east','早潮鱼市'],flower:[405,363,'south','贝壳花铺'],
  letter:[426,260,'east','漂流信筒'],nets:[320,192,'west','渔网工坊'],
  sauce:[484,191,'south','小满酱园'],diner:[716,204,'south','银鳞食堂'],
  lighthouse:[954,231,'south','灯塔驿站'],books:[1120,225,'south','海图书局'],
  glass:[1326,249,'north','海玻璃工坊'],vane:[1203,335,'south','风向标'],
  tea:[1455,284,'south','灯影茶馆'],photo:[1588,246,'east','观潮照相馆'],
  night:[1168,577,'north','晚风夜市'],record:[1289,605,'south','浪花唱片行'],
  bulletin:[1437,565,'north','湾口公告栏'],tailor:[1514,750,'south','风帆裁缝铺'],
  pottery:[1307,790,'north','潮纹陶社'],inn:[1098,822,'south','月湾客栈'],
};
const shopDoors = {
  tickets:[224,721],fishball:[378,694],ice:[404,574],bakery:[162,459],flower:[345,340],
  nets:[304,169],sauce:[429,185],diner:[744,170],books:[1129,188],glass:[1348,194],
  tea:[1489,249],photo:[1553,204],record:[1362,591],tailor:[1527,690],pottery:[1364,734],inn:[1131,785],
};
const corners = {
  'fishball:radio':[[422,720],[472,710]],'radio:ice':[[535,657],[512,620],[477,591]],
  'ice:bakery':[[455,549],[410,525],[326,506],[275,484]],
  'bakery:market':[[233,436],[264,401],[323,380],[404,383],[451,402]],
  'market:flower':[[489,385],[452,383]],
  'flower:letter':[[453,339],[460,308],[444,281]],'letter:nets':[[461,224],[414,218],[373,204]],
  'nets:sauce':[[355,211],[408,225],[450,212]],'sauce:diner':[[541,162],[594,162],[652,191]],
  'diner:lighthouse':[[782,181],[825,161],[867,147],[900,158],[893,193],[913,215]],
  'lighthouse:books':[[1017,236],[1063,229]],'books:glass':[[1172,221],[1231,238]],
  'glass:vane':[[1384,276],[1342,302],[1279,319]],'vane:tea':[[1267,311],[1342,297],[1381,280]],
  'tea:photo':[[1515,279],[1563,260]],
  'photo:night':[[1630,238],[1622,280],[1568,314],[1482,361],[1409,394],[1330,428],[1253,471],[1198,515],[1164,550]],
  'night:record':[[1211,616],[1242,619]],'record:bulletin':[[1348,605],[1392,594]],
  'bulletin:tailor':[[1474,548],[1502,568],[1559,599],[1626,625],[1640,681],[1609,719]],
  'tailor:pottery':[[1469,775],[1395,770]],
  'pottery:inn':[[1239,798],[1173,816]],'inn:pier':[[1015,795],[944,830],[837,813],[739,849],[630,869],[497,885],[347,859],[288,838],[236,800]],
  'market:vane':[[596,374],[842,376],[1080,355]],
  'night:ice':[[1117,560],[937,553],[755,552],[569,551]],
};

const order = Object.keys(places);
const percent = ([x,y]) => [x / 1672 * 100, y / 941 * 100];
export const stops = Object.values(places).map(percent);
export const doors = order.map(id => {
  if (!shopDoors[id]) return null;
  const [x,y] = shopDoors[id], [roadX,roadY] = places[id];
  return {x:x-roadX, y:y-roadY};
});

// Sample the same cubic at paint time and during pawn playback, including the two shortcuts.
const segments = new Map();
export function bearing(from, to) {
  const key = order[from] + ':' + order[to];
  if (segments.has(key)) return segments.get(key);
  const anchors = [stops[from], ...(corners[key] || []).map(percent), stops[to]];
  const points = [anchors[0]];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i-1], b = anchors[i], prev = anchors[i-2] || a, next = anchors[i+1] || b;
    for (let step = 1; step <= 8; step++) {
      const t = step / 8, s = 1-t;
      points.push(a.map((v, j) => s**3*v + 3*s*s*t*(v+(b[j]-prev[j])/7) +
        3*s*t*t*(b[j]-(next[j]-v)/7) + t**3*b[j]));
    }
  }
  segments.set(key, points);
  return points;
}

// Coordinates from the original island board. Its docks and roads follow the old painting.
const islandStops = [
  [6.2, 82], [10.1, 71.7], [18.5, 65.8], [26.3, 57.3], [32.3, 46.9], [23.5, 39.6],
  [14.8, 33.1], [7.8, 24.8], [17.2, 21.6], [26.2, 26.3], [42.2, 30.3], [55.2, 20.5],
  [85.8, 23.1], [76.2, 28.8], [65, 31.1], [55.2, 43.2], [63, 45.4], [68, 52.8],
  [77.4, 66.3], [88.2, 61.9], [93.3, 71.7], [85.3, 77.6], [74.8, 76.6], [65.7, 74.2],
];
const islandBends = {
  '3/12': [[35,57],[47,52],[60,44],[74,35]],
  '20/7': [[85,77],[72,80],[57,80],[40,75],[26,64],[16,48],[9,34]],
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
const islandBearing = (from,to) => [islandStops[from], ...(islandBends[from + '/' + to] || []), islandStops[to]];
const islandDoors = islandStops.map((_, i) => shopDoors[order[i]] ? {x: i === 5 || i === 7 || i === 17 || i === 19 ? -36 : 34, y:-16} : null);
const harbour = { stops, doors, bearing, width:1672, height:941 };
const island = { stops:islandStops, doors:islandDoors, bearing:islandBearing, width:1500, height:1000 };
export function atlasLayout(id) {
  return id === 'island' ? island : harbour;
}
