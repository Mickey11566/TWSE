// 執行：npm run test:scripts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProblems, lateProblem } from './check-live.mjs';

/** 每個市場 600 檔；count 檔改成 patch 的樣子 */
const stocks = (count = 0, patch = {}) =>
  ['TWSE', 'TPEX'].flatMap((market, m) =>
    Array.from({ length: 600 }, (_, i) => ({ code: String(1101 + m * 4000 + i), market, date: '2026-12-24', foreign_ratio: 20, change_20: 0.3, ...(i < count ? patch : {}) })),
  );
/** 籌碼：10 檔、每週都有；empty 是融資整週沒資料的那幾週 */
const chips = (weeks, empty = []) => {
  const lists = (valueAt) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [2301 + i, weeks.map(valueAt)]));
  return { 上市電子股: { weeks, flow: lists(() => 5), margin: lists((week) => (empty.includes(week) ? null : 100)) } };
};
/** AI 報表：網頁要讀的字都有 */
const report = (date = '2026-12-24') =>
  `<p>報表日期: ${date}</p>${['年化報酬率', '最大回撤', '勝率', '完成交易數', '平均報酬/筆', '0050 年化報酬', '0050 最大回撤'].map((label) => `<div class="label">${label}</div>`).join('')}月度報酬熱圖 今日 AI 交易執行單 模擬帳戶目前持股 歷史核對：全部相同。 最近交易紀錄`;
const paper = (date = '2026-12-24') => `<p>交易日收盤後自動更新。資料：${date}。</p>策略摘要 今日訊號 過去兩個月`;
const reports = (patch = {}) => ({ 'SURGE PRO': report(), SURGE: report(), GUARD: report(), '模擬 SURGE PRO': paper(), '模擬 GUARD': paper(), ...patch });
/** 操作單；資料到 2026/12/24 */
const plan = (patch = {}) => ({ dataDate: '2026/12/24', months: [{ month: '2026/11' }, { month: '2026/12' }], ...patch });
const data = (patch = {}) => ({
  market: '2026/12/24',
  plan: plan(),
  trades: { dataDate: '2026/12/24' },
  reports: reports(),
  meta: { date: '2026-12-24', final: true, foreign_date: '2026-12-24' },
  stocks: stocks(),
  mainForce: { date: '2026-12-24', windows: { 5: Array.from({ length: 80 }, (_, i) => ({ code: String(2300 + i), days: 5 })) } },
  signals: { date: '2026-12-24', inst_final: true },
  chips: chips(['2026/12/11', '2026/12/18']),
  revenue: { 上市電子股: { months: ['2026/10', '2026/11'] } },
  actions: { through: { TWSE: '2026/12/24', TPEX: '2026/12/24' } },
  closes: { days: ['2026/12/23', '2026/12/24'], closes: {} },
  ...patch,
});

test('都正常時沒有問題；休市日各來源停在同一天也算正常', () => {
  assert.deepEqual(findProblems(data()), []);
  assert.deepEqual(findProblems(data({ market: '' })), []); // 大盤讀不到，只比各來源之間
});

test('某個來源落後、讀不到日期，或全部落後大盤，都會說是哪一個', () => {
  assert.deepEqual(findProblems(data({ signals: { date: '2026-12-23', inst_final: true } })), ['鉅額權證只到 2026/12/23，最近的交易日是 2026/12/24']);
  assert.deepEqual(findProblems(data({ reports: reports({ '模擬 GUARD': paper('2026-12-23') }) })), ['AI 報表只到 2026/12/23，最近的交易日是 2026/12/24']); // 只有一頁沒更新也要說
  assert.equal(findProblems(data({ market: '2026/12/28' })).length, 10); // 含上一週的籌碼
});

test('上一週的籌碼沒有補到就要說，不用等到兩週後；有股票抓不到股價也要說', () => {
  const closes = { days: ['2026/12/18', '2026/12/24', '2026/12/28'], closes: {} };
  const at = (weeks) => findProblems(data({ closes, chips: chips(weeks) })).filter((p) => p.includes('籌碼'));
  assert.deepEqual(at(['2026/12/11', '2026/12/18']), []); // 資料到 12/24（四），上一週是 12/18
  const monday = { closes, market: '2026/12/28', plan: plan({ dataDate: '2026/12/28' }), trades: { dataDate: '2026/12/28', failed: 46 } };
  const problems = findProblems(data({ ...monday, chips: chips(['2026/12/11', '2026/12/18']) }));
  assert.ok(problems.includes('上市電子股的籌碼只到 2026/12/18，應該有 2026/12/24 那週的'));
  assert.ok(problems.includes('有 46 檔電子股抓不到股價，操作單的排名可能少了幾檔'));
  assert.ok(!findProblems(data({ ...monday, chips: chips(['2026/12/18', '2026/12/24']) })).some((p) => p.includes('籌碼')));
});

test('操作單從頭模擬過、數字是空的、收盤價和官方不同、把交易日當成休市，都要說', () => {
  const stock = (code, lastPrice) => ({ code, name: code, lastPrice, weightPercent: 5 });
  const closes = { days: ['2026/12/18', '2026/12/24'], closes: { 6214: [240, 235.5], 4961: [180, null], 2397: [50, 51] } };
  const problems = (patch, closedDays = []) => findProblems(data({ plan: plan({ holdings: [stock('6214', 235.5), stock('4961', 180)], candidates: [stock('2397', 51)], ...patch }), closes, closedDays: { days: closedDays } }));
  assert.deepEqual(problems({ book: { since: '2026/12/18' } }, ['2026/10/23']), []); // 4961 那天沒有成交，官方沒有收盤價可以比
  assert.match(problems({ book: { since: '2026/12/24' } })[0], /操作單昨晚從頭模擬過/);
  assert.deepEqual(problems({ candidates: [stock('2397', 50)] }), ['操作單寫 2397 2397 收盤 50，官方是 51']);
  assert.deepEqual(problems({ holdings: [{ ...stock('6214', 235.5), stopPrice: NaN }] }), ['操作單有 6214 的數字是空的']);
  assert.deepEqual(problems({ isRestrictedUnknown: true }), ['處置股名單抓不到，操作單沒辦法標出哪幾檔很難買到']);
  assert.deepEqual(problems({}, ['2026/12/18']), ['2026/12/18 有開盤，卻被當成休市日，網頁算的均線和訊號會少一天']);
});

test('AI 報表改版：讀不到日期，或少了網頁要讀的段落', () => {
  const problems = findProblems(data({ reports: reports({ GUARD: report().replace('報表日期', '日期').replace('月度報酬熱圖', '每月績效') }) }));
  assert.deepEqual(problems, ['AI 報表只到 （讀不到日期），最近的交易日是 2026/12/24', 'AI 報表「GUARD」少了 月度報酬熱圖，網頁的成績或名單會不見']);
});

test('AI 報表過去的買賣變了要說；和上次相同就是正常', () => {
  const note = (text) => reports({ GUARD: report().replace('全部相同。', text) });
  assert.deepEqual(findProblems(data({ reports: note('和 2026-12-23 公布的比，1050 筆買賣、每天的資金全部相同。') })), []);
  assert.deepEqual(findProblems(data({ reports: note('2026-12-23 以前公布的，有 1 筆買賣、9 天的資金和這次不同。') })), ['AI 報表「GUARD」過去的買賣變了（歷史核對：2026-12-23 以前公布的，有 1 筆買賣、9 天的資金和這次不同）；不是改規則造成的話，要查原因']);
});

test('AI 報表的「最大回撤」不見了，不能因為還有「0050 最大回撤」就當成正常', () => {
  const problems = findProblems(data({ reports: reports({ SURGE: report().replace('>最大回撤<', '>最深回撤<') }) }));
  assert.deepEqual(problems, ['AI 報表「SURGE」少了 最大回撤，網頁的成績或名單會不見']);
});

test('操作單的每月報酬沒有算到這個月', () => {
  assert.deepEqual(findProblems(data({ plan: plan({ months: [{ month: '2026/11' }] }) })), ['操作單的每月報酬只到 2026/11']);
  assert.deepEqual(findProblems(data({ plan: plan({ months: undefined }) })), ['操作單的每月報酬只到 （讀不到）']);
});

test('官方除權息沒有更新到最近的交易日', () => {
  const problems = findProblems(data({ actions: { through: { TWSE: '2026/12/24', TPEX: '2026/12/22' } } }));
  assert.deepEqual(problems, ['上櫃的除權息、減資只收錄到 2026/12/22，之後除權息的股票，出場價可能算錯']);
});

test('持股健檢的官方收盤價沒有更新，或 10 份檔案不完整', () => {
  assert.match(findProblems(data({ closes: { days: ['2026/12/23'], closes: {} } }))[0], /官方收盤價只到 2026\/12\/23/);
  assert.match(findProblems(data({ closes: null }))[0], /官方收盤價只到 （讀不到）/);
});

test('以前的資料被修正，讓持股的出場價和公布過的不同', () => {
  const changed = [{ code: '4961', name: '天鈺', date: '2026/12/24', before: 162.36, after: 160.72 }];
  assert.match(findProblems(data({ plan: plan({ book: { changed } }) }))[0], /4961 天鈺 的出場價從 2026\/12\/24 公布的 162.36 變成 160.72/);
  assert.deepEqual(findProblems(data({ plan: plan({ book: { changed: [] } }) })), []);
});

test('還是初版', () => {
  const problems = findProblems(data({ meta: { date: '2026-12-24', final: false, foreign_date: '2026-12-23' }, signals: { date: '2026-12-24', inst_final: false } }));
  assert.deepEqual(problems.map((p) => p.slice(0, 4)), ['法人資料', '鉅額權證']);
});

test('抓不到卻當成 0：外資持股整批是 0、標籤整批大賣', () => {
  const problems = findProblems(data({ stocks: stocks(400, { foreign_ratio: 0, change_20: -30 }) }));
  assert.equal(problems.length, 4);
  assert.match(problems[0], /上市有 67% 的股票外資持股是 0/);
  assert.match(problems[1], /上市有 67% 的股票標成大買或大賣/);
  assert.deepEqual(findProblems(data({ stocks: stocks(60, { foreign_ratio: 0, change_20: 5 }) })), []); // 少數幾檔是正常的
  assert.equal(findProblems(data({ stocks: [] })).length, 6); // 整份是空的
});

test('主力缺天數、籌碼和營收太舊', () => {
  const split = [{ code: '2317', days: 4 }, { code: '2317', days: 1 }]; // 同一檔拆成兩筆，要加起來
  assert.match(findProblems(data({ mainForce: { date: '2026-12-24', windows: { 5: split } } }))[0], /只有 1 檔天數完整/);
  const lost = data().mainForce.windows[5].map((r, i) => (i < 26 ? { ...r, days: 4 } : r)); // 26 檔少一天
  assert.match(findProblems(data({ mainForce: { date: '2026-12-24', windows: { 5: lost } } }))[0], /只有 54 檔天數完整/);
  assert.match(findProblems(data({ chips: chips(['2026/12/04']) }))[0], /籌碼只到 2026\/12\/04/);
  assert.match(findProblems(data({ revenue: { 上櫃: { months: ['2026/10'] } } }))[0], /上櫃的營收只到 2026\/10，應該有 2026\/11/);
});

test('某一週的籌碼整批是空的', () => {
  const problems = findProblems(data({ chips: chips(['2026/12/11', '2026/12/18'], ['2026/12/11']) }));
  assert.deepEqual(problems, ['上市電子股的融資有 1 週是空的：2026/12/11']);
});

test('前一個平日晚上沒有準時啟動更新要說；週末往前看星期五，今晚還沒過完不算', () => {
  const at = (text) => Date.parse(`${text}:00+08:00`);
  const run = (text) => [{ created_at: new Date(at(text)).toISOString() }];
  assert.equal(lateProblem('法人', run('2026-12-25T18:00'), at('2026-12-26T07:30')), null); // 星期六早上看星期五晚上
  assert.equal(lateProblem('法人', run('2026-12-25T18:00'), at('2026-12-28T08:00')), null); // 星期一早上也是看星期五
  assert.equal(lateProblem('法人', run('2026-12-24T22:20'), at('2026-12-25T21:00')), null); // 今晚還沒過完，看昨晚
  assert.match(lateProblem('法人', run('2026-12-25T10:06'), at('2026-12-26T07:30')), /法人在 2026\/12\/25 晚上沒有準時更新/); // 白天手動跑的不算
  assert.match(lateProblem('法人', [], at('2026-12-26T07:30')), /沒有準時更新/);
});
