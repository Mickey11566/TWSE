// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { checkReportDate, closedDates, applyQuotes, fillPreviousCloses, loadQuotes, loadTradingDays, markedExDates, missingDates, newestDate, parseBlocks, parseQuotes, readSeed, toRows } from './official-quotes.mjs';

/** 台灣時間早上 9 點 */
const at = (date) => Date.parse(`${date.replaceAll('/', '-')}T01:00:00Z`) / 1000;
const DATES = ['2026/12/21', '2026/12/22', '2026/12/23'];
/** 12/21、12/23 沒有股價；除權息讓舊的還原係數是 0.9 */
const chart = () => ({
  chart: { result: [{
    timestamp: DATES.map(at),
    indicators: {
      quote: [{ open: [null, 91, null], high: [null, 92, null], low: [null, 90, null], close: [null, 90, null], volume: [null, 100, null] }],
      adjclose: [{ adjclose: [null, 81, null] }],
    },
  }] },
});
const FIELDS = ['證券代號', '證券名稱', '成交股數', '開盤價', '最高價', '最低價', '收盤價', '漲跌(+/-)', '漲跌價差'];
const [UP, DOWN, EX] = ['<p style= color:red>+</p>', '<p style= color:green>-</p>', '<p>X</p>'];
const reply = (...data) => ({ stat: 'OK', tables: [{ fields: ['指數'], data: [] }, { fields: FIELDS, data }] });
/** 鉅額交易日報 */
const blocks = (...data) => ({ stat: 'OK', fields: ['證券代號', '證券名稱', '交易別', '成交價', '成交股數', '成交金額'], data });
const NO_BLOCK = blocks(['9999', '別檔', '配對交易', '1', '1', '1']);
const isBlock = (url) => url.includes('BFIAUU');
/** 測試的報表只有一兩檔，也不用真的等 */
const FAST = { waitMs: 0, minListed: 1 };

test('最新一個有股價的日子：沒有收盤價的、休市、還沒收盤的都不算', () => {
  assert.equal(newestDate(chart(), []), '2026/12/22');
  assert.equal(newestDate(chart(), ['2026/12/22', null]), undefined);
});

test('存好的官方行情：每一筆的價格都合理，補得進 Yahoo 的資料', async () => {
  const seed = readSeed(JSON.parse(await readFile(new URL('./quotes-seed.json', import.meta.url), 'utf8')));
  for (const day of ['2021/04/06', '2025/08/01']) assert.ok(seed.get(day).size > 400, day); // 這兩天 Yahoo 每一檔都沒有
  assert.deepEqual(seed.get('2026/12/21').get('0050').close > 0, true);
  for (const [day, rows] of seed) {
    assert.match(day, /^\d{4}\/\d{2}\/\d{2}$/);
    for (const [code, q] of rows) assert.ok(q.low > 0 && q.low <= q.close && q.close <= q.high && q.low <= q.open && q.open <= q.high, `${day} ${code}`);
  }
});

test('找出有日期、卻沒有收盤價的日子', () => {
  assert.deepEqual(missingDates(chart()), ['2026/12/21', '2026/12/23']);
  assert.deepEqual(missingDates(null), []);
});

test('證交所有開盤、Yahoo 連日期都沒列的也算漏掉；比最早的資料還早的不算', () => {
  assert.deepEqual(missingDates(chart(), ['2026/12/18', '2026/12/22', '2026/12/24']), ['2026/12/21', '2026/12/23', '2026/12/24']);
  assert.deepEqual(missingDates(null, ['2026/12/24']), []);
});

test('證交所的交易日清單：民國年換成西元年，還沒有資料的月份是空的', async () => {
  const [empty, december] = [{ stat: '很抱歉，沒有符合條件的資料!' }, { stat: 'OK', data: [['115/11/30', '1'], ['115/12/01', '2']] }];
  const load = (hasTraded, ...replies) => loadTradingDays(['2026/12', '2027/01'], async () => replies.shift(), hasTraded, 0);
  assert.deepEqual(await load((month) => month === '2026/12', december, empty, empty, empty), ['2026/11/30', '2026/12/01']);
  // 假的「沒有資料」：再問一次就有；一直是空的，但那個月明明開盤過，就丟出錯誤
  assert.deepEqual(await load((month) => month === '2026/12', empty, december, empty, empty, empty), ['2026/11/30', '2026/12/01']);
  await assert.rejects(load(() => true, december, empty, empty, empty), /2027\/01 的交易日清單是空的/);
});

test('找出 Yahoo 多列的休市日：每一檔都沒成交、價格照抄前一天', () => {
  const daily = (...bars) => ({
    chart: { result: [{ timestamp: DATES.map(at), indicators: { quote: [{ close: bars.map(([c]) => c), volume: bars.map(([, v]) => v) }] } }] },
  });
  const [normal, copied] = [daily([100, 5], [101, 5], [102, 5]), daily([100, 5], [100, 0], [102, 5])];
  // 官方有開盤的日子，Yahoo 每一檔都照抄前一天也不是休市（2021/08/17 有 281 檔）；官方沒有的就是休市
  assert.deepEqual(closedDates([copied, copied], DATES), []);
  assert.deepEqual(closedDates([copied, null], ['2026/12/21', '2026/12/23']), ['2026/12/22']);
  // 官方清單沒有、Yahoo 卻有成交：是清單缺了一天，不能刪掉那天的股價
  assert.throws(() => closedDates([copied, normal], ['2026/12/21', '2026/12/23']), /官方的交易日清單沒有 2026\/12\/22/);
  // 比官方最後一天還新的，只能看是不是每一檔都照抄
  const old = ['2026/12/18', '2026/12/21'];
  assert.deepEqual(closedDates([copied, copied], old), ['2026/12/22']);
  assert.deepEqual(closedDates([copied, daily([100, 5], [null, null], [102, 5])], old), ['2026/12/22']); // 另一檔是空的也算
  assert.deepEqual(closedDates([copied, normal], old), []); // 只有一檔沒成交是停牌，例如 0050 分割
  assert.deepEqual(closedDates([daily([100, 5], [101, 0], [102, 5]), copied], old), []); // 價格有變，只是漏了成交量
  assert.deepEqual(closedDates([null, null], old), []);
});

test('讀證交所行情：去掉逗號，沒成交的跳過，休市是空的', () => {
  const quotes = parseQuotes(reply(['2330', '台積電', '26,016,548', '2,125.00', '2,135.00', '2,060.00', '2,065.00', DOWN, '1,060.00'], ['9999', '沒成交', '0', '--', '--', '--', '--', '', '0.00']));
  assert.deepEqual([...quotes], [['2330', { open: 2125, high: 2135, low: 2060, close: 2065, volume: 26016548, previousClose: 3125 }]]);
  assert.equal(parseQuotes({ stat: '很抱歉，沒有符合條件的資料!' }).size, 0);
  assert.equal(parseQuotes({ ...reply(['2330', '台積電', '1', '1', '1', '1', '1', UP, '0']), stat: '系統忙碌中' }).size, 0); // 不是 OK 的，就算有表格也不用
});

test('補上漏掉的日子：中間那天沿用隔天的還原係數，最新一天是 1', async () => {
  const urls = [];
  const quotes = await loadQuotes(['2026/12/21', '2026/12/23'], async (url) => (urls.push(url), isBlock(url) ? NO_BLOCK : reply(['0050', '元大台灣50', '1,000', '88', '95', '87', '93'])), FAST);
  assert.match(urls[0], /date=20261221&/);
  const { quote, adjclose } = applyQuotes(chart(), '0050', quotes).chart.result[0].indicators;
  assert.deepEqual([quote[0].close, quote[0].open, quote[0].volume], [[93, 90, 93], [88, 91, 88], [1000, 100, 1000]]);
  assert.deepEqual(adjclose[0].adjclose.map((v) => Number(v.toFixed(4))), [83.7, 81, 93]);
});

test('證交所回了別天的報表：再抓一次；還是不對就丟出錯誤，不能當作那天沒開盤', async () => {
  const dated = (title) => ({ ...reply(['0050', '元大台灣50', '1,000', '88', '95', '87', '93']), title });
  const load = (dates, ...titles) => loadQuotes(dates, async (url) => (isBlock(url) ? NO_BLOCK : dated(titles.shift())), FAST);
  const quotes = await load(['2026/12/21', '2026/12/23'], '114年12月18日 每日收盤行情', '115年12月21日 每日收盤行情', '115年12月23日');
  assert.deepEqual([...quotes.keys()], ['2026/12/21', '2026/12/23']);
  await assert.rejects(load(['2026/12/22'], '114年12月18日', '114年12月18日'), /2026\/12\/22 的證交所行情抓不到：要 2026\/12\/22 的報表，拿到的是 2025\/12\/18/);
});

test('有一列的數字跑到隔壁欄：再抓一次，抓到對的為止', async () => {
  const good = ['2330', '台積電', '1,000', '100', '105', '98', '101', UP, '1.00'];
  const shifted = ['2317', '鴻海', '', '1,000', '100', '105', '98', '101', UP]; // 前面多一格，收盤價變成最低價
  assert.throws(() => parseQuotes(reply(good, shifted)), /1 列的數字對不起來，例如 2317 鴻海/);
  const replies = [reply(good, shifted), reply(good)];
  const quotes = await loadQuotes(['2026/12/21'], async (url) => (isBlock(url) ? NO_BLOCK : replies.shift()), FAST);
  assert.equal(quotes.get('2026/12/21').get('2330').close, 101);
});

test('確定有開盤的日子說沒有資料：是假的，丟出錯誤；不確定的才當作休市', async () => {
  const none = async (url) => (isBlock(url) ? NO_BLOCK : { stat: '很抱歉，沒有符合條件的資料!' });
  assert.equal((await loadQuotes(['2026/12/25'], none, FAST)).size, 0);
  await assert.rejects(loadQuotes(['2026/12/28'], none, { ...FAST, isOpen: (d) => d === '2026/12/28' }), /2026\/12\/28 的證交所行情抓不到：那天有開盤/);
});

test('只給一部分的報表：再抓一次；還是不完整就丟出錯誤，不然少掉的股票會用到錯的價格', async () => {
  const one = async (url) => (isBlock(url) ? NO_BLOCK : reply(['2330', '台積電', '1,000', '100', '105', '98', '101', UP, '1.00']));
  await assert.rejects(loadQuotes(['2026/12/28'], one, { waitMs: 0 }), /2026\/12\/28 的證交所行情抓不到：只有 1 檔，不完整/);
});

test('標成除權息的個股：漲跌寫 X 的那幾檔', async () => {
  const quotes = await loadQuotes(['2026/12/28'], async (url) => (isBlock(url) ? NO_BLOCK : reply(['4961', '天鈺', '1,000', '160', '166', '159', '165', EX, '0.00'], ['2330', '台積電', '1,000', '100', '105', '98', '101', UP, '1.00'])), FAST);
  assert.deepEqual(markedExDates(quotes), { '2026/12/28': ['4961'] });
  assert.deepEqual(markedExDates(quotes, () => false), {}); // 前一天沒有成交的冷門股也標 X，不是除息
  fillPreviousCloses(quotes, '2026/12/01', () => false);
  assert.deepEqual(markedExDates(new Map([['2026/12/28', new Map([['2330', { previousClose: 100 }], ['3498', {}]])]])), {});
});

test('官方成交量要扣掉鉅額交易，不然一筆鉅額就會變成假的爆量', async () => {
  const row = ['3712', '永崴投控', '6,084,084', '16.8', '17', '16.7', '16.9', UP, '0.10'];
  const trades = blocks(['3712', '永崴投控', '配對交易', '16.75', '5,000,000', '1'], ['3712', '永崴投控', '配對交易', '16.75', '974,000', '1'], ['', '總計', '', '', '9,999', '1']);
  assert.equal(parseBlocks(trades).get('3712'), 5_974_000);
  const load = (blockReply) => loadQuotes(['2026/12/10'], async (url) => (isBlock(url) ? blockReply() : reply(row)), FAST);
  const volume = async (blockReply) => (await load(blockReply)).get('2026/12/10').get('3712').volume;
  assert.equal(await volume(() => trades), 110_084);
  // 抓不到、或回別天的：不知道就留 Yahoo 的；Yahoo 也沒有才用含鉅額的，不能寫太小，不然每一檔都變成太冷門、買單就空了
  for (const bad of [() => ({ stat: '很抱歉，沒有符合條件的資料!' }), () => ({ ...trades, title: '115年12月09日 鉅額交易' })]) assert.equal(await volume(bad), null);
  const unknown = new Map(['2026/12/21', '2026/12/22'].map((day) => [day, new Map([['0050', { open: 90, high: 91, low: 89, close: 90, volume: null, grossVolume: 700 }]])]));
  assert.deepEqual(applyQuotes(chart(), '0050', unknown).chart.result[0].indicators.quote[0].volume, [700, 100, null]);
});

test('核對報表上的日期：標題或表格裡有一個對就好，沒寫日期的不檢查', () => {
  checkReportDate({ tables: [{ title: '價格指數(跨市場)' }, { title: '115年12月24日 每日收盤行情' }] }, '2026/12/24');
  checkReportDate({ tables: [{ title: '上櫃股票融資融券餘額', date: '115/12/24' }] }, '2026/12/24');
  checkReportDate({ stat: '很抱歉，沒有符合條件的資料!' }, '2026/12/24');
  assert.throws(() => checkReportDate({ title: '114年12月18日 三大法人買賣超日報' }, '2026/12/24'), /拿到的是 2025\/12\/18/);
  assert.throws(() => checkReportDate({ tables: [{ title: '上櫃股票融資融券餘額', date: '115/12/23' }] }, '2026/12/24'), /拿到的是 2026\/12\/23/);
});

test('連日期都沒列的：插在正確的位置，最新一天接在後面；還沒上市的不插', () => {
  const day = (close) => new Map([['0050', { open: close, high: close, low: close, close, volume: 5 }]]);
  const json = chart();
  const [{ timestamp, indicators }] = json.chart.result;
  timestamp.splice(2, 1); // 拿掉 12/23
  for (const list of [...Object.values(indicators.quote[0]), indicators.adjclose[0].adjclose]) list.splice(2, 1);
  applyQuotes(json, '0050', new Map([['2026/12/23', day(95)], ['2026/12/24', day(96)], ['2026/12/18', day(1)]]));
  assert.deepEqual(timestamp, [...DATES, '2026/12/24'].map(at));
  assert.deepEqual(indicators.quote[0].close, [null, 90, 95, 96]);
  assert.deepEqual(indicators.quote[0].volume, [null, 100, 5, 5]);
  assert.equal(indicators.adjclose[0].adjclose.length, 4);
});

test('前一天收盤價：收盤減漲跌；平盤一樣，除權息那天不能算', () => {
  const row = (code, mark, change) => [code, '', '1', '100', '100', '100', '100', mark, change];
  const quotes = parseQuotes(reply(row('1', UP, '2.50'), row('2', DOWN, '2.50'), row('3', '<p> </p>', '0.00'), row('4', EX, '0.00')));
  assert.deepEqual([...quotes.values()].map((q) => q.previousClose), [97.5, 102.5, 100, null]);
});

test('Yahoo 因為後來的配股、減資縮放過舊股價：補進去的要用同樣的比例', () => {
  // 官方 100 → 110 → 105，之後 1 股拆 4 股，Yahoo 把前後兩天寫成 25、26.25；還原係數 0.9
  const split = () => ({
    chart: { result: [{ timestamp: DATES.map(at), indicators: { quote: [{ open: [25, null, 26], high: [25, null, 27], low: [25, null, 26], close: [25, null, 26.25], volume: [8, null, 8] }], adjclose: [{ adjclose: [22.5, null, 24.9375] }] } }] },
  });
  const fill = (previousClose) => {
    const quote = { open: 104, high: 112, low: 100, close: 110, volume: 7, previousClose };
    const { quote: [bars], adjclose } = applyQuotes(split(), '1', new Map([['2026/12/22', new Map([['1', quote]])]])).chart.result[0].indicators;
    return [bars.open[1], bars.high[1], bars.low[1], bars.close[1], bars.volume[1], adjclose[0].adjclose[1] / bars.close[1]].map((v) => Number(v.toFixed(4)));
  };
  assert.deepEqual(fill(100), [26, 28, 25, 27.5, 28, 0.9]); // 股價變 4 分之 1，成交量就變 4 倍；沒有除息，係數跟前一天一樣
  assert.deepEqual(fill(null).at(-1), 0.95); // 那天除息：係數跟後一天一樣
});

test('除息那天 Yahoo 只是照抄前一天（沒有成交量）：不能拿它算縮放比例，直接用官方的', () => {
  const json = { chart: { result: [{ timestamp: DATES.map(at), indicators: { quote: [{ open: [100, 100, 96], high: [100, 100, 96], low: [100, 100, 96], close: [100, 100, 96], volume: [9, 0, 9] }], adjclose: [{ adjclose: [97, 97, 96] }] } }] } };
  const official = new Map([['2026/12/22', new Map([['1', { open: 96, high: 97, low: 94, close: 95, volume: 7, previousClose: null }]])]]);
  assert.deepEqual(applyQuotes(json, '1', official).chart.result[0].indicators.quote[0].close, [100, 95, 96]);
});

test('官方沒有這檔（那天沒成交）就不動', () => {
  const quotes = new Map([['2026/12/22', new Map([['2330', { open: 1, high: 1, low: 1, close: 1, volume: 1 }]])], ['2026/12/21', new Map()]]);
  assert.deepEqual(applyQuotes(chart(), '0050', quotes), chart());
});

test('Yahoo 寫錯的收盤價也換掉；除權息那天的比例看 Yahoo 是官方的幾倍', () => {
  // 之後 1 股拆 2 股，Yahoo 都寫成一半；12/22 官方 104，Yahoo 寫成 51（應該是 52）；12/23 除息，官方 100
  const json = { chart: { result: [{ timestamp: [...DATES, '2026/12/24'].map(at), indicators: { quote: [{ open: [50, 50, 50, 51], high: [51, 53, 51, 52], low: [49, 50, 49, 50], close: [50, 51, 50, 51], volume: [90, 90, 90, 90] }], adjclose: [{ adjclose: [45, 45.9, 50, 51] }] } }] } };
  const quote = (close, previousClose) => new Map([['1', { open: close, high: close + 2, low: close - 2, close, volume: 45, previousClose }]]);
  const { quote: [bars], adjclose } = applyQuotes(json, '1', new Map([['2026/12/22', quote(104, 100)], ['2026/12/23', quote(100, null)]])).chart.result[0].indicators;
  assert.deepEqual(bars.close, [50, 52, 50, 51]);
  assert.deepEqual(bars.volume, [90, 90, 90, 90]);
  assert.deepEqual(adjclose[0].adjclose.map((v) => Number(v.toFixed(3))), [45, 46.8, 50, 51]); // 還原係數不變
});

test('要存起來的格式：只留需要的股票，讀回來一樣', () => {
  const day = parseQuotes(reply(['2330', '台積電', '1,000', '100', '105', '98', '101', UP, '1.00'], ['1101', '台泥', '1', '30', '30', '30', '30', EX, '0']));
  const rows = toRows(day, new Set(['2330']));
  assert.deepEqual(rows, { 2330: [100, 105, 98, 101, 1000, 100] });
  assert.deepEqual(readSeed({ '2026/12/24': rows }).get('2026/12/24').get('2330'), day.get('2330'));
  // 鉅額沒抓到的，含鉅額的量也要存，之後才有得用
  const unknown = new Map([['2330', { ...day.get('2330'), volume: null, grossVolume: 900 }]]);
  assert.deepEqual(readSeed({ '2026/12/24': toRows(unknown, new Set(['2330'])) }).get('2026/12/24').get('2330'), unknown.get('2330'));
});

test('除息那天報表沒有前一天的收盤價：用存下來的補上，換算比例才不會跟著 Yahoo 寫錯；股數有變的不補', () => {
  const day = (rows) => new Map(rows.map(([code, close, previousClose]) => [code, { open: close, high: close, low: close, close, volume: 1000, previousClose }]));
  const quotes = new Map([
    ['2026/11/30', day([['2330', 90, null]])], // 還沒有每天存，不處理
    ['2026/12/01', day([['2330', 100, 99], ['2317', 50, 49], ['0050', 180, 179]])],
    ['2026/12/02', day([['2330', 95, null], ['2317', 45, null], ['0050', 45, null]])], // 除息、配股、分割
    ['2026/12/04', day([['2330', 96, 95]])],
  ]);
  fillPreviousCloses(quotes, '2026/12/01', (date, code) => code === '2317');
  assert.deepEqual([...quotes.values()].map((rows) => [...rows.values()].map((q) => q.previousClose)), [[null], [99, 49, 179], [100, null, null], [95]]);
});

test('有官方行情的日子就用官方的；成交量留 Yahoo 的，它還沒更新好才換', () => {
  const daily = (close, volume) => ({
    chart: { result: [{ timestamp: DATES.map(at), indicators: { quote: [{ open: [...close], high: [...close], low: [...close], close, volume }], adjclose: [{ adjclose: [...close] }] } }] },
  });
  const official = (close, volume) => new Map([['2330', { open: close - 1, high: close + 1, low: close - 2, close, volume, previousClose: 100 }]]);
  const quotes = new Map([['2026/12/22', official(103, 5000)], ['2026/12/23', official(106, 5000)]]);
  const after = (json) => { const { quote, adjclose } = applyQuotes(json, '2330', quotes).chart.result[0].indicators; return [quote[0].close, quote[0].open, quote[0].volume, adjclose[0].adjclose]; };

  // 收盤價和官方一樣：成交量留 Yahoo 的（官方含零股）
  assert.deepEqual(after(daily([100, 103, 106], [4000, 4700, 4950])), [[100, 103, 106], [100, 102, 105], [4000, 4700, 4950], [100, 103, 106]]);
  // 12/23 還停在盤中的 105，換成收盤的 106；那時的成交量也不完整，一樣用官方的
  assert.deepEqual(after(daily([100, 103, 105], [4000, 4700, 4950])), [[100, 103, 106], [100, 102, 105], [4000, 4700, 5000], [100, 103, 106]]);
  // 12/22 是照抄前一天的假資料；12/23 收盤價對了，成交量還少兩成以上
  assert.deepEqual(after(daily([100, 100, 106], [4000, 0, 3900])), [[100, 103, 106], [100, 102, 105], [4000, 5000, 5000], [100, 103, 106]]);
});

test('休市或還沒公布的日子：再問一次還是沒有就跳過，不會多出空的一天', async () => {
  const empty = { stat: '很抱歉，沒有符合條件的資料!' };
  const replies = [reply(['2330', '台積電', '1,000', '100', '105', '98', '101', UP, '1.00']), empty, empty];
  const quotes = await loadQuotes(['2026/12/24', '2026/12/25'], async () => replies.shift(), FAST);
  assert.deepEqual([[...quotes.keys()], replies.length], [['2026/12/24'], 0]);
});
