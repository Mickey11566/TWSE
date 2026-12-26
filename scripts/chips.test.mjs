// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyChips, isChips, keepWeeksFor, mergeChips, missingWeeks, parseFlow, parseMargin, parseOtcFlow, parseOtcMargin, updateChips, weekNumber } from './chips.mjs';

/** 從 2024/01/01（週一）開始的平日 */
const weekdays = (weeks) =>
  Array.from({ length: weeks * 5 }, (_, i) => {
    const date = new Date(Date.UTC(2024, 0, 1 + Math.floor(i / 5) * 7 + (i % 5)));
    return date.toISOString().slice(0, 10).replaceAll('-', '/');
  });
const fridays = (weeks) => weekdays(weeks).filter((_, i) => i % 5 === 4);

/** 20 週資料；每天成交 1,000 張，所以 60 天是 60,000 張 */
const WEEKS = 20;
const fullDates = weekdays(WEEKS);
const history = { fullDates, volumes: fullDates.map(() => 1_000_000) };
const chipsOf = (flow, margin) => ({
  weeks: fridays(WEEKS),
  flow: { 1: Array.from({ length: WEEKS }, (_, i) => (typeof flow === 'function' ? flow(i) : flow)) },
  margin: { 1: Array.from({ length: WEEKS }, (_, i) => (typeof margin === 'function' ? margin(i) : margin)) },
});
const lastState = (flow, margin) => dailyChips(chipsOf(flow, margin), '1', history).at(-1);

test('同一週的日期算同一週，跨年也一樣', () => {
  assert.equal(weekNumber('2024/12/30'), weekNumber('2025/01/03'));
  assert.equal(weekNumber('2025/01/06') - weekNumber('2025/01/03'), 1);
});

test('法人 13 週買賣超占 60 天成交量的比例；超過 3% 才算買超或賣超', () => {
  // 每週 200 張 × 13 週 ＝ 2,600 張，占 60,000 張的 4.3%
  assert.equal(lastState(200, 100).flowPercent.toFixed(2), '4.33');
  assert.deepEqual([200, 100, -100, -200].map((flow) => lastState(flow, 100).state), ['STRONG', 'NORMAL', 'NORMAL', 'WEAK']);
});

test('融資使用率超過 20% 算偏弱、低於 4% 算偏強；只要一項不好就是偏弱', () => {
  assert.deepEqual([201, 200, 40, 39].map((margin) => lastState(0, margin).state), ['WEAK', 'NORMAL', 'NORMAL', 'STRONG']);
  assert.equal(lastState(200, 250).state, 'WEAK');
  assert.equal(lastState(-200, 10).state, 'WEAK');
});

test('整週都用上一週的資料，這一週的要到下週才算', () => {
  const states = dailyChips(chipsOf(0, (i) => (i === 15 ? 300 : 100)), '1', history).map((c) => c.state);
  assert.deepEqual([...new Set(states.slice(75, 80))], ['NORMAL']); // 第 16 週：融資變高的那一週
  assert.deepEqual([...new Set(states.slice(80, 85))], ['WEAK']); // 第 17 週：整週偏弱
  assert.deepEqual([...new Set(states.slice(85))], ['NORMAL']);
});

test('缺資料：少幾週還能判斷，缺太多、或根本沒有這檔就當普通', () => {
  assert.equal(lastState((i) => (i < 17 ? 300 : null), 100).state, 'STRONG');
  const old = lastState((i) => (i < 14 ? 300 : null), (i) => (i < 14 ? 300 : null));
  assert.deepEqual([old.state, old.flowPercent, old.marginPercent], ['NORMAL', null, null]);
  assert.deepEqual([...new Set(dailyChips(chipsOf(300, 10), '2', history).map((c) => c.state))], ['NORMAL']);
  assert.equal(dailyChips(null, '1', history).length, fullDates.length);
});

test('只補抓已經結束、還沒有的那幾週，列出那週有開盤的日子', () => {
  const chips = { weeks: ['2024/01/05'], flow: {}, margin: {} };
  const dates = weekdays(4).filter((d) => d !== '2024/01/15' && d !== '2024/01/19'); // 第 3 週的週一、週五放假
  const ends = (today) => missingWeeks(chips, dates, today).map((days) => [days[0], days.at(-1)]);
  const expected = [['2024/01/08', '2024/01/12'], ['2024/01/16', '2024/01/18']];
  assert.deepEqual(ends('2024/01/26'), expected);
  assert.deepEqual(ends('2024/01/27'), expected); // 週六，本週還不算
  assert.deepEqual(ends('2024/01/12'), []);
});

/** 假的證交所回應：至少 500 檔才算正常 */
const rows = (make) => Array.from({ length: 600 }, (_, i) => make(String(1000 + i)));
const flowReport = (title, net = '1,500,000') => ({
  title,
  fields: ['證券代號', '證券名稱', '外陸資買賣超股數(不含外資自營商)', '外資自營商買賣超股數', '投信買賣超股數', '自營商買賣超股數', '自營商買賣超股數(自行買賣)', '三大法人買賣超股數'],
  data: rows((code) => [code, '測試', net, '400,000', '-500,000', '9,600,000', '1', '11,000,000']), // 外資自營商也不算在法人裡
});
/** 前一天 240 張、買 30、賣 15、現償 5，所以今天 250 張 */
const marginReport = (balance = '250') => ({
  tables: [{ data: [] }, { fields: ['代號', '名稱', '買進', '賣出', '現金償還', '前日餘額', '今日餘額', '次一營業日限額'], data: rows((code) => [code, '測試', '30', '15', '5', '240', balance, code === '1001' ? '0' : '1,000']) }],
});

test('解析：法人是外資加投信（張），不含自營商；不能融資的股票沒有使用率', () => {
  assert.equal(parseFlow(flowReport('')).get('1000'), 1000);
  const margin = parseMargin(marginReport());
  assert.deepEqual([margin.get('1000'), margin.get('1001')], [250, undefined]);
  assert.throws(() => parseFlow({ stat: '很抱歉，沒有符合條件的資料!' }), /格式不對/);
  assert.throws(() => parseMargin({ tables: [] }), /格式不對/);
});

test('只要有一列的數字對不起來（跑到隔壁欄），整份就不用', () => {
  const flow = flowReport('');
  flow.data[3] = ['1003', '測試', '100', '-500,000', '9,999,900', '1', '11,000,000', '0'];
  assert.throws(() => parseFlow(flow), /1 列的數字對不起來，例如 1003/);
  assert.throws(() => parseMargin(marginReport('240')), /600 列的數字對不起來/);
});

test('補資料：一週抓兩份、新股票前面補 null；中途失敗就停，已經補好的照用', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const urls = [];
  const getJson = async (url) => {
    urls.push(url);
    if (url.includes('20240115')) throw new Error('HTTP 500');
    return url.includes('TWT54U') ? flowReport('113年01月08日 至113年01月12日 三大法人買賣超週報') : marginReport();
  };
  const result = await updateChips(chips, { codes: ['1000', '1002'], tradingDates: weekdays(4), today: '2024/01/26', getJson, gap: 0 });
  assert.deepEqual(result.weeks, ['2024/01/05', '2024/01/12']);
  assert.deepEqual([result.flow, result.margin], [{ 1000: [5, 1000], 1002: [null, 1000] }, { 1000: [100, 250], 1002: [null, 250] }]);
  // 週報用那週第一天查，融資用最後一天；第三週一開始就失敗，再抓一次還是失敗，所以停下來
  assert.deepEqual(urls.map((u) => /(TWT54U|MI_MARGN).*date=(\d+)/.exec(u).slice(1)), [['TWT54U', '20240108'], ['MI_MARGN', '20240112'], ['TWT54U', '20240115'], ['TWT54U', '20240115']]);
  assert.deepEqual(chips.weeks, ['2024/01/05']); // 不改到原本的資料
});

test('那週法人沒有買賣的股票不在報表上：是 0 張，不是沒有資料', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const getJson = async (url) => (url.includes('TWT54U') ? flowReport('113年01月08日 至113年01月12日') : marginReport());
  const { flow } = await updateChips(chips, { codes: ['1000', '9990'], tradingDates: weekdays(2), today: '2024/01/15', getJson, gap: 0 });
  assert.deepEqual(flow, { 1000: [5, 1000], 9990: [null, 0] });
});

test('再問一次要真的重抓：第一次是假的沒有資料、或數字跑掉，不能拿到存下來的同一份', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const saved = new Map(); // 和部署時一樣，同一個網址只抓一次，除非說要重抓
  const wrong = { TWT54U: { stat: '很抱歉，沒有符合條件的資料!' }, MI_MARGN: { stat: 'OK', tables: [] } };
  const right = { TWT54U: flowReport('113年01月08日 至113年01月12日'), MI_MARGN: marginReport() };
  const asked = {};
  const getJson = async (url, isFresh) => {
    const [name] = /TWT54U|MI_MARGN/.exec(url);
    if (!saved.has(url) || isFresh) saved.set(url, (asked[name] = (asked[name] ?? 0) + 1) === 1 ? wrong[name] : right[name]);
    return saved.get(url);
  };
  const result = await updateChips(chips, { codes: ['1000'], tradingDates: weekdays(2), today: '2024/01/15', getJson, gap: 0 });
  assert.deepEqual([result.weeks, asked], [['2024/01/05', '2024/01/12'], { TWT54U: 2, MI_MARGN: 2 }]);
});

test('證交所回的是別週的資料就不採用', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const getJson = async (url) => (url.includes('TWT54U') ? flowReport('113年01月01日 至113年01月05日') : marginReport());
  const result = await updateChips(chips, { codes: ['1000'], tradingDates: weekdays(2), today: '2024/01/15', getJson, gap: 0 });
  assert.deepEqual(result.weeks, ['2024/01/05']);
});

test('證交所沒有那一週的資料：最新一週等下次再補，更早的記成沒資料、不卡住後面', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const run = (noFlow, tradingDates) =>
    updateChips(chips, {
      codes: ['1000'], tradingDates, today: '2024/01/26', gap: 0,
      getJson: async (url) => {
        const day = Number(/date=\d{6}(\d\d)/.exec(url)[1]);
        if (!url.includes('TWT54U')) return marginReport();
        if (noFlow(day)) return { stat: '很抱歉，沒有符合條件的資料!' };
        return day < 13 ? flowReport('113年01月08日至113年01月12日') : flowReport('113年01月15日至113年01月19日');
      },
    });
  // 第一天查不到就換下一天
  assert.deepEqual((await run((day) => day === 8, weekdays(4))).flow, { 1000: [5, 1000, 1000] });
  // 第 2 週整週都沒有：記成 null，第 3 週照補
  const skipped = await run((day) => day < 13, weekdays(4));
  assert.deepEqual([skipped.weeks, skipped.flow, skipped.margin], [['2024/01/05', '2024/01/12', '2024/01/19'], { 1000: [5, null, 1000] }, { 1000: [100, 250, 250] }]);
  // 最新的第 3 週還沒有：先停在第 2 週
  assert.deepEqual((await run((day) => day > 13, weekdays(4))).weeks, ['2024/01/05', '2024/01/12']);
});

/** 假的櫃買中心回應；外資買超 1,500 張、外資自營商 100 張、投信賣超 500 張、自營商 7 張 */
const otcFlowReport = (range, total = '1,107,000') => {
  const net = { 4: '1,500,000', 7: '100,000', 10: '1,600,000', 13: '-500,000', 22: '7,000', 23: total };
  return { tables: [{ subtitle: `${range} 三大法人週交易資訊`, data: rows((code) => [code, '測試', ...Array.from({ length: 22 }, (_, i) => net[i + 2] ?? '0')]) }] };
};
const otcMarginReport = (list = rows((code) => [code, '測試', '240', '30', '15', '5', '250', '1,000'])) => ({
  tables: [{ fields: ['代號', '名稱', '前資餘額(張)', '資買', '資賣', '現償', '資餘額', '資限額'], data: list }],
});

test('上櫃的解析：法人不含自營商；欄位位置變了、加總對不起來就不採用', () => {
  assert.equal(parseOtcFlow(otcFlowReport('')).get('1000'), 1000);
  assert.equal(parseOtcMargin(otcMarginReport()).get('1000'), 250);
  assert.throws(() => parseOtcFlow(otcFlowReport('', '1,107,001')), /600 列的數字對不起來/);
  assert.throws(() => parseOtcMargin(otcMarginReport([...rows((code) => [code, '測試', '0', '0', '0', '0', '0', '0']), ['9999', '錯位', '30', '15', '5', '250', '1,000', '0']])), /1 列的數字對不起來，例如 9999/);
  assert.throws(() => parseOtcFlow({ tables: [] }), /格式不對/);
  assert.throws(() => parseOtcMargin({ tables: [{ fields: ['代號'], data: rows(() => []) }] }), /格式不對/);
});

test('上櫃的更新：用那週最後一天查；給的是前一週就當作沒資料，最新一週等下次', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const urls = [];
  const getJson = async (url) => {
    urls.push(url);
    if (url.includes('margin/balance')) return otcMarginReport();
    return otcFlowReport('113年01月08日 ~ 113年01月12日'); // 第 3 週還沒有，也給第 2 週的
  };
  const result = await updateChips(chips, { codes: ['1000', '1002'], tradingDates: weekdays(3), today: '2024/01/22', getJson, market: 'TPEX', gap: 0 });
  assert.deepEqual([result.weeks, result.flow, result.margin], [['2024/01/05', '2024/01/12'], { 1000: [5, 1000], 1002: [null, 1000] }, { 1000: [100, 250], 1002: [null, 250] }]);
  assert.ok(urls.every((url) => url.startsWith('https://www.tpex.org.tw/')));
  assert.deepEqual(urls.map((url) => /date=([\d/]+)/.exec(url)[1]), ['2024/01/12', '2024/01/12', '2024/01/19', '2024/01/19']);
});

test('那週最後一天其實是假日（Yahoo 多列了）：融資往前一天找，上市、上櫃都一樣', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const run = async (market, reports) => {
    const days = new Set();
    const getJson = async (url) => {
      if (!/MI_MARGN|margin\/balance/.test(url)) return reports.flow;
      const day = /date=([\d/]+)/.exec(url)[1].replaceAll('/', '');
      days.add(day);
      return day === '20240112' ? reports.empty : reports.margin;
    };
    const { margin } = await updateChips(chips, { codes: ['1000'], tradingDates: weekdays(2), today: '2024/01/15', getJson, market, gap: 0 });
    return [[...days], margin];
  };
  const expected = [['20240112', '20240111'], { 1000: [100, 250] }];
  assert.deepEqual(await run('TWSE', { flow: flowReport('113年01月08日至113年01月12日'), empty: { stat: '很抱歉，沒有符合條件的資料' }, margin: marginReport() }), expected);
  assert.deepEqual(await run('TPEX', { flow: otcFlowReport('113年01月08日 ~ 113年01月12日'), empty: otcMarginReport([]), margin: otcMarginReport() }), expected);
});

test('證交所查太快會回假的「沒有資料」：同一天再問一次，不會拿前一天的來用', async () => {
  const chips = { weeks: ['2024/01/05'], flow: { 1000: [5] }, margin: { 1000: [100] } };
  const urls = [];
  const getJson = async (url) => {
    urls.push(/(TWT54U|MI_MARGN).*date=(\d+)/.exec(url).slice(1).join(' '));
    if (urls.length % 2) return { stat: '很抱歉，沒有符合條件的資料!' };
    return url.includes('TWT54U') ? flowReport('113年01月08日至113年01月12日') : marginReport();
  };
  const { flow, margin } = await updateChips(chips, { codes: ['1000'], tradingDates: weekdays(2), today: '2024/01/15', getJson, gap: 0 });
  assert.deepEqual(urls, ['TWT54U 20240108', 'TWT54U 20240108', 'MI_MARGN 20240112', 'MI_MARGN 20240112']);
  assert.deepEqual([flow, margin], [{ 1000: [5, 1000] }, { 1000: [100, 250] }]);
});

test('歷史檔：重疊的週用內建的（核對過），線上的只用更新的週和新股票', () => {
  const seed = { weeks: ['2024/01/05', '2024/01/11'], flow: { 1000: [1, 2] }, margin: { 1000: [10, null] } };
  // 線上把休市的 1/12 當成那週最後一天，融資抓不到；1001 是後來才上市的
  const live = { weeks: ['2024/01/05', '2024/01/12', '2024/01/19'], flow: { 1000: [9, 9, 3], 1001: [null, 5, 6] }, margin: { 1000: [90, 90, 30], 1001: [null, 50, 60] } };
  assert.deepEqual(mergeChips(live, seed), {
    weeks: ['2024/01/05', '2024/01/11', '2024/01/19'],
    flow: { 1000: [1, 2, 3], 1001: [null, 5, 6] },
    margin: { 1000: [10, null, 30], 1001: [null, 50, 60] },
  });
  assert.deepEqual(mergeChips(seed, seed), seed);
  assert.equal(mergeChips('<html>', seed), seed); // 線上那份抓不到或格式不對
  assert.equal(isChips({ weeks: ['2024/01/05'] }), false);
});

test('歷史檔再長，也要留著模擬第一天用得到的週數', () => {
  const chips = chipsOf((i) => i, (i) => 100 + i);
  // 第 18 週開始模擬：往前看 13 週，再多留 3 週，所以從第 2 週開始留
  const kept = keepWeeksFor(chips, fullDates[17 * 5]);
  assert.deepEqual([kept.weeks[0], kept.weeks.length, kept.flow[1][0], kept.margin[1][0]], [fridays(WEEKS)[1], 19, 1, 101]);
  const state = (data) => dailyChips(data, '1', history).slice(17 * 5);
  assert.deepEqual(state(kept), state(chips));
  assert.equal(keepWeeksFor(chips, fullDates[0]).weeks.length, WEEKS);
});
