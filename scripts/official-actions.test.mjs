// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCash, loadExchange, loadOtcBars, loadUpcoming, mergeActions, parseActions, pendingActions, updateActions } from './official-actions.mjs';

const EX_FIELDS = ['資料日期', '股票代號', '股票名稱', '除權息前收盤價', '除權息參考價', '權值+息值', '權/息', '漲停價格', '跌停價格', '開盤競價基準', '減除股利參考價'];
const CUT_FIELDS = ['恢復買賣日期', '股票代號', '名稱', '停止買賣前收盤價格', '恢復買賣參考價', '漲停價格', '跌停價格', '開盤競價基準'];
const CASH = ['115年12月23日', '2474', '可成', '193.50', '190.17', '3.32', '息', '209.00', '171.50', '190.00', '190.17'];
const RIGHTS = ['115年12月22日', '1727', '中華化', '62.40', '60.99', '1.40', '權', '68.60', '54.90', '62.40', '62.40']; // 現金增資
const ETF = ['115年12月23日', '00907', '永豐優息存股', '16.31', '16.04', '0.27', '息', '17.64', '14.44', '16.04', '16.04'];
const CUT = ['115/10/12', '2323', '中環', '11.00', '10.88', '11.95', '9.80', '10.90'];
const report = (fields, data) => ({ stat: 'OK', fields, data });

test('讀得懂證交所和櫃買中心的日期、欄位；只配現金和股數有變的分開', () => {
  assert.deepEqual(parseActions(report(EX_FIELDS, [CASH, RIGHTS])), [
    { date: '2026/12/23', code: '2474', previous: 193.5, reference: 190.17, afterDividend: 190.17, isCash: true },
    { date: '2026/12/22', code: '1727', previous: 62.4, reference: 60.99, afterDividend: 62.4, isCash: false },
  ]);
  const kinds = ['息', '除息', '權', '權息', '除權息'];
  assert.deepEqual(parseActions(report(EX_FIELDS, kinds.map((kind) => CASH.with(6, kind)))).map((a) => a.isCash), [true, true, false, false, false]); // 同時配股配息的，股數有變
  const [cut] = parseActions({ tables: [report(['恢復買賣日期', '股票代號', '名稱', '最後交易日之收盤價格', '減資恢復買賣開始日參考價格', '漲停價格', '跌停價格'], [['1151130', '8291 ', '尚茂', '25.50', '52.04', '57.20', '46.85']])] });
  assert.deepEqual(cut, { date: '2026/11/30', code: '8291', previous: 25.5, reference: 52.04, afterDividend: 52.04, isCash: false });
});

test('沒有資料、欄位不見、數字跑到隔壁欄：都當作抓取失敗', () => {
  assert.throws(() => parseActions({ stat: '很抱歉，沒有符合條件的資料!' }), /沒有資料/);
  assert.throws(() => parseActions(report(EX_FIELDS.with(4, '別的'), [CASH])), /reference/);
  assert.throws(() => parseActions(report(EX_FIELDS, [CASH.toSpliced(3, 0, 'x').slice(0, 11)])), /對不起來/);
  for (const wrong of [CASH.with(7, '180.00'), CASH.with(8, '195.00')]) assert.throws(() => parseActions(report(EX_FIELDS, [wrong])), /對不起來/); // 參考價超過漲停、低於跌停
});

const SAVED = { through: { TWSE: '2026/10/08', TPEX: '2026/10/08' }, cash: { '2026/10/07': { 6108: 0.96063 } }, rights: {}, resized: {}, upcoming: {} };
const run = (over = {}, to = '2026/12/24') => {
  const asked = [];
  const reports = { TWT49U: report(EX_FIELDS, [CASH, RIGHTS, ETF, ['115年10月07日', ...CASH.slice(1)]]), TWTAUU: report(CUT_FIELDS, [CUT]), TWTB8U: report(CUT_FIELDS, [CUT.with(0, '114/08/25').with(1, '2327')]), ...over };
  const getJson = async (url) => {
    asked.push(url);
    const value = Object.entries(reports).find(([name]) => url.includes(name))[1];
    if (value instanceof Error) throw value;
    return value;
  };
  const closes = { '2026/12/22': { 1727: 63.1 }, '2026/10/12': { 2323: 10.9 }, '2026/12/24': { 1727: 64 } };
  const closesOf = async (date) => new Map(Object.entries(closes[date] ?? {}));
  const tradingDays = ['2026/10/12', '2026/12/21', '2026/12/22', '2026/12/23', '2026/12/24'];
  return updateActions(SAVED, 'TWSE', to, { getJson, tradingDays, closesOf, waitMs: 0 }).then((result) => ({ result, asked }));
};

test('內建的加上線上後來補的；同一天同一檔以內建的為準', () => {
  const live = { through: { TWSE: '2026/12/24', TPEX: '2026/12/24' }, cash: { '2026/10/07': { 6108: 0.9, 2474: 0.95 }, '2026/12/23': { 2474: 0.98 } }, rights: {}, resized: {}, upcoming: {} };
  const merged = mergeActions(SAVED, live);
  assert.deepEqual([merged.through, merged.cash, merged.resized], [live.through, { '2026/12/23': { 2474: 0.98 }, '2026/10/07': { 6108: 0.96063, 2474: 0.95 } }, {}]);
  assert.equal(mergeActions(SAVED, null), SAVED); // 線上還沒有
  assert.equal(mergeActions(SAVED, { ...live, through: { TWSE: '2026/10/01', TPEX: '2026/10/01' } }), SAVED); // 線上比較舊
});

test('補上次之後的：只收個股，另一個市場不動', async () => {
  const { result, asked } = await run();
  assert.deepEqual(result, {
    through: { TWSE: '2026/12/24', TPEX: '2026/10/08' },
    cash: { '2026/10/07': { 6108: 0.96063, 2474: 0.982791 }, '2026/12/23': { 2474: 0.982791 } }, // 10/07 上次漏掉的也補上
    rights: { '2026/12/22': { 1727: [62.4, 63.1, 60.99, 62.4] } },
    resized: { '2026/10/12': { 2323: [11, 10.9, 10.88] } },
    upcoming: {},
  });
  assert.match(asked[0], /startDate=20260809&endDate=20261224/); // 從上次的前 60 天接著查，中間不會漏
  assert.deepEqual([SAVED.rights, SAVED.resized], [{}, {}]);
});

test('同一天再更新一次：名單可能後來才列完，所以重看；這時候抓不到就用已經有的', async () => {
  const { result } = await run({}, '2026/10/08');
  assert.deepEqual(result.cash, { '2026/10/07': { 6108: 0.96063, 2474: 0.982791 } });
  assert.equal((await run({ TWT49U: new Error('HTTP 503') }, '2026/10/08')).result, SAVED);
  assert.equal((await run({}, '2026/10/07')).asked.length, 0); // 股價比較舊，不用問
});

test('任何一份報表抓不到就丟出錯誤，不會當成沒有除權息', async () => {
  await assert.rejects(run({ TWT49U: { stat: '很抱歉，沒有符合條件的資料!' } }), /除權息抓不到/);
  let asked = 0; // 前兩次是假的「沒有資料」，第三次才對
  const busy = { get stat() { return ++asked < 3 ? '很抱歉，沒有符合條件的資料!' : 'OK'; }, fields: EX_FIELDS, get data() { return asked < 2 ? undefined : [CASH]; } };
  assert.deepEqual((await run({ TWT49U: busy })).result.cash['2026/12/23'], { 2474: 0.982791 });
  await assert.rejects(run({ TWTAUU: new Error('HTTP 503') }), /減資抓不到/);
});

test('颱風假那天的除權息，記在下一個交易日，用那天的收盤價', async () => {
  const typhoon = { TWT49U: report(EX_FIELDS, [CASH.with(0, '115年12月19日'), RIGHTS.with(0, '115年12月20日')]) };
  const { result } = await run(typhoon);
  assert.deepEqual(result.cash['2026/12/21'], { 2474: 0.982791 });
  assert.deepEqual(result.rights, { '2026/12/22': { 1727: [62.4, 63.1, 60.99, 62.4] } }); // 12/21 沒有人成交，記在 12/22
  const next = await run({ TWT49U: report(EX_FIELDS, [RIGHTS.with(0, '115年12月24日')]) });
  assert.deepEqual(next.result.rights, { '2026/12/24': { 1727: [62.4, 64, 60.99, 62.4] } });
});

test('交易日清單缺了一段：不能把那段的除權息全部記到清單的下一天，丟出錯誤', async () => {
  await assert.rejects(run({ TWT49U: report(EX_FIELDS, [CASH.with(0, '115年11月20日')]) }), /交易日清單沒有 2026\/11\/20 到 2026\/12\/21 之間的日子/);
});

test('恢復交易後隔了兩週才有人成交：之後的更新還是補得到', async () => {
  const saved = { ...SAVED, through: { TWSE: '2026/12/23', TPEX: '2026/12/23' } };
  const reports = { TWT49U: report(EX_FIELDS, [CASH]), TWTAUU: report(CUT_FIELDS, [CUT.with(0, '115/12/01')]), TWTB8U: report(CUT_FIELDS, [CUT.with(0, '114/08/25')]) };
  const getJson = async (url) => Object.entries(reports).find(([name]) => url.includes(name))[1];
  const closesOf = async (date) => new Map(date === '2026/12/24' ? [['2323', 10.9]] : []);
  const { resized } = await updateActions(saved, 'TWSE', '2026/12/24', { getJson, tradingDays: ['2026/11/30', '2026/12/01', '2026/12/22', '2026/12/23', '2026/12/24'], closesOf, waitMs: 0 });
  assert.deepEqual(resized, { '2026/12/24': { 2323: [11, 10.9, 10.88] } });
});

test('收錄過的減資再看一次：日期不變，不會又記到後來的日子', async () => {
  const saved = { ...SAVED, through: { TWSE: '2026/12/23', TPEX: '2026/12/23' }, resized: { '2026/12/01': { 2323: [11, 10.9, 10.88] } } };
  const reports = { TWT49U: report(EX_FIELDS, [CASH]), TWTAUU: report(CUT_FIELDS, [CUT.with(0, '115/12/01')]), TWTB8U: report(CUT_FIELDS, [CUT.with(0, '114/08/25')]) };
  const getJson = async (url) => Object.entries(reports).find(([name]) => url.includes(name))[1];
  const { resized } = await updateActions(saved, 'TWSE', '2026/12/24', { getJson, tradingDays: ['2026/11/30', '2026/12/01', '2026/12/22', '2026/12/23', '2026/12/24'], closesOf: async () => new Map([['2323', 12]]), waitMs: 0 });
  assert.deepEqual(resized, saved.resized);
});

test('減資的明細：1 股換成幾股、退還多少現金；上市另外查、上櫃寫在同一列，查不到就不知道', async () => {
  const fields = ['股票代號：', '股票名稱：', '停止買賣日期：', '每壹仟股換發新股票：', '每股退還股款：'];
  const reply = (...row) => async (url) => (assert.match(url, /TWTAVUDetail\?STK_NO=2323&FILE_DATE=20260930/), { stat: 'OK', fields, data: [row] });
  assert.deepEqual(await loadExchange('2323', '2323  ,20260930', reply('2323  ', '中環', '115/10/01', '900.00000000 股', '1.000000 元/股')), [0.9, 1]);
  assert.equal(await loadExchange('2323', '2323  ,20260930', reply('2380  ', '虹光', '115/06/17', '276.58 股', '0 元/股')), undefined);
  assert.equal(await loadExchange('2323', '2323  ,20260930', async () => ({ stat: '很抱歉，沒有符合條件的資料!' })), undefined);
  const otc = '<table><tr><th>每壹仟股換發新股票:</th><td>900.27194000&nbsp股</td></tr><tr><th>每股退還股款:</th><td>0.99728061&nbsp元/股</td></tr></table>';
  assert.deepEqual(await loadExchange('6167', otc), [0.900272, 0.99728061]);
});

test('減資收錄時附上明細；那天查不到明細，下次更新補在同一天', async () => {
  const cutFields = [...CUT_FIELDS, '減資原因', '詳細資料'];
  const TWTAUU = report(cutFields, [[...CUT, '退還股款', '2323  ,20260930']]);
  const detail = { stat: 'OK', fields: ['股票代號：', '每壹仟股換發新股票：', '每股退還股款：'], data: [['2323  ', '900.00 股', '1.00 元/股']] };
  const first = await run({ TWTAUU, TWTAVUDetail: { stat: '忙碌中' } }, '2026/10/12');
  assert.deepEqual(first.result.resized, { '2026/10/12': { 2323: [11, 10.9, 10.88] } });
  const reports = { TWT49U: report(EX_FIELDS, [CASH]), TWTAUU, TWTB8U: report(CUT_FIELDS, [CUT.with(0, '114/08/25').with(1, '2327')]), TWTAVUDetail: detail };
  const getJson = async (url) => Object.entries(reports).find(([name]) => url.includes(name))[1];
  const next = await updateActions(first.result, 'TWSE', '2026/10/13', { getJson, tradingDays: ['2026/10/12', '2026/10/13'], closesOf: async () => new Map([['2323', 12]]), waitMs: 0 });
  assert.deepEqual(next.resized, { '2026/10/12': { 2323: [11, 10.9, 10.88, null, null, [0.9, 1]] } });
});

test('恢復交易以後都還沒有人成交：先不收錄，下次再看', async () => {
  const { result } = await run({ TWTAUU: report(CUT_FIELDS, [CUT.with(1, '9999')]) });
  assert.equal(result.resized['2026/10/12'], undefined);
});

test('還沒到的除權息：只留以後的個股；抓不到就沒有提醒', async () => {
  const getJson = async (url) => (url.includes('tpex') ? Promise.reject(new Error('HTTP 500')) : [{ Date: '1151230', Code: '1707' }, { Date: '1151223', Code: '2474' }, { Date: '1160104', Code: '00939' }]);
  assert.deepEqual(await loadUpcoming('2026/12/24', getJson), { '2026/12/30': ['1707'] });
});

test('行情標成除權息、官方結果表還沒列出來的：記下來先照 Yahoo 的算；ETF 和已經有的不用', () => {
  const actions = { cash: { '2026/12/28': { 2474: 0.98 } }, rights: { '2026/12/28': { 3706: [91.3, 81.8, 80.27] } }, resized: {} };
  assert.deepEqual(pendingActions(actions, { '2026/12/28': ['4961', '2474', '3706', '00919'] }, { '2026/12/28': ['6121'] }), { '2026/12/28': ['4961', '6121'] });
  assert.deepEqual(pendingActions(actions, { '2026/12/28': ['2474'] }, {}), {});
});

test('除權那天也配現金的：每股多少元看明細；沒有配是 0，拿到別檔的或查不到就不知道', async () => {
  const fields = ['股票代號', '股票名稱', '(每股配發現金股利)除息', '(增資配股) 除權'];
  const reply = (...row) => async (url) => (assert.match(url, /STK_NO=3706&T1=20260909/), { stat: 'ok', fields, data: [row] });
  assert.equal(await loadCash('3706', '2026/09/09', reply('3706  ', '神達', '3 元／股', '')), 3);
  assert.equal(await loadCash('3706', '2026/09/09', reply('3706  ', '神達', '0.500021 元／股', '')), 0.500021);
  assert.equal(await loadCash('3706', '2026/09/09', reply('3706  ', '神達', '', '')), 0);
  assert.equal(await loadCash('3706', '2026/09/09', reply('2330  ', '台積電', '3 元／股', '')), undefined);
  assert.equal(await loadCash('3706', '2026/09/09', async () => ({ stat: '很抱歉，沒有符合條件的資料!' })), undefined);
});

test('上櫃行情：別天的、太少的都不用', async () => {
  const rows = Array.from({ length: 600 }, (_, i) => [String(3000 + i), '測試', '1,234.50', '+1', '1,230.00', '1,240.00', '1,225.00']);
  const table = (data, date = '115/12/24') => async () => ({ tables: [{ date, fields: ['代號', '名稱', '收盤 ', '漲跌', '開盤 ', '最高 ', '最低'], data }] });
  assert.deepEqual((await loadOtcBars('2026/12/24', table(rows))).get('3498'), { open: 1230, high: 1240, low: 1225, close: 1234.5 });
  const ex = rows.map((row) => (row[0] === '3498' ? row.with(3, '除息 ') : row)); // 除息那天漲跌寫「除息」
  assert.equal((await loadOtcBars('2026/12/24', table(ex))).get('3498').previousClose, null);
  await assert.rejects(loadOtcBars('2026/12/24', table(rows, '115/12/23')), /拿到的是 2026\/12\/23/);
  await assert.rejects(loadOtcBars('2026/12/24', table(rows.slice(0, 9))), /只有 9 檔/);
});
