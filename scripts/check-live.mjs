// 每天早上檢查線上的資料有沒有更新、合不合理；有問題就讓執行失敗，GitHub 會寄信
// 執行：node scripts/check-live.mjs
import { pathToFileURL } from 'node:url';
import { weekNumber } from '../src/app/@service/chip-history.ts';
import { latestMonth } from '../src/app/@service/revenue-history.ts';
import { CLOSES_FILES, joinCloses } from './closes.mjs';
import { findDifferences } from './official-inst.mjs';

const SITE = 'https://twse-screener.pages.dev/';
const INST = 'https://mickey11566.github.io/tw-institutional-stocker/data/';
const BLOCK = 'https://mickey11566.github.io/tw-block-warrant/';
/** twse-scheduler 每個平日晚上會啟動的更新；wocker 是私人專案，查不到 */
const ON_TIME = { 法人: 'tw-institutional-stocker', 鉅額權證: 'tw-block-warrant' };

const CHIP_MAX_DAYS = 16; // 籌碼每週更新，連假那週最多差 15 天
/** 近 20 日增減超過 2 個百分點的股票比例：2026 年正常最多 16%，外資持股抓不到被當成 0 時至少 65% */
const MAX_BIG_CHANGES = 0.35;
const MAX_NO_FOREIGN = 0.1; // 外資持股是 0 的個股比例，正常不到 1%
/** 主力 5 日榜至少要有幾檔天數完整：正常約 80 檔；來源沒回應、又沒補抓到時會變少（2026/12/26 半夜剩 54 檔） */
const MIN_MAIN_FORCE = 60;
const MAX_EMPTY = 0.5; // 某一週沒有籌碼的股票比例；不能融資的本來就沒有，最多約 31%

/** AI 量化策略各頁的報表：檔名、網頁要讀的字。少了任何一個，成績卡、每月報酬或名單會直接不見，沒有錯誤訊息 */
const STAT_LABELS = ['年化報酬率', '最大回撤', '勝率', '完成交易數', '平均報酬/筆', '0050 年化報酬', '0050 最大回撤'];
/** 指標要連同標籤一起找：「最大回撤」也出現在「0050 最大回撤」裡，只找字會以為還在 */
const STRATEGY_WORDS = [...STAT_LABELS.map((label) => `>${label}</div>`), '月度報酬熱圖', '今日 AI 交易執行單', '模擬帳戶目前持股', '歷史核對', '最近交易紀錄'];
const PAPER_WORDS = ['策略摘要', '今日訊號', '過去兩個月'];
const REPORTS = {
  'SURGE PRO': ['report_surge_pro', STRATEGY_WORDS],
  SURGE: ['report_surge', STRATEGY_WORDS],
  GUARD: ['report_guard', STRATEGY_WORDS],
  '模擬 SURGE PRO': ['paper_trading', PAPER_WORDS],
  '模擬 GUARD': ['paper_trading_guard', PAPER_WORDS],
};

/** 籌碼和營收各有三份：檔名後面接的字 */
const RECORDS = { 上市電子股: '', 其他上市: '-others', 上櫃: '-otc' };

const slash = (date) => String(date ?? '').replaceAll('-', '/');
const share = (rows, test) => (rows.length ? rows.filter(test).length / rows.length : 1);
const percent = (value) => `${Math.round(value * 100)}%`;

/**
 * 找出有問題的地方；沒問題就是空陣列
 * 不用假日表：各來源裡最新的日期就是最近的交易日，其他的不能比它舊
 */
export function findProblems({ market, plan, trades, reports, meta, stocks, mainForce, signals, chips, revenue, actions, closes, closedDays }) {
  const dates = {
    操作單: plan.dataDate,
    台股雷達: trades.dataDate,
    'AI 報表': Object.values(reports).map((html) => slash(/(?:報表日期|資料：)[^0-9]*(\d{4}-\d{2}-\d{2})/.exec(html)?.[1])).sort()[0], // 五頁裡最舊的
    法人: slash(meta.date),
    主力分點: slash(mainForce.date),
    鉅額權證: slash(signals.date),
  };
  const day = [market, ...Object.values(dates)].sort().at(-1);
  const problems = Object.entries(dates)
    .filter(([, date]) => date < day)
    .map(([name, date]) => `${name}只到 ${date || '（讀不到日期）'}，最近的交易日是 ${day}`);
  const check = (isBad, text) => isBad && problems.push(text);

  for (const [name, html] of Object.entries(reports)) {
    const missing = REPORTS[name][1].filter((word) => !html.includes(word));
    check(missing.length, `AI 報表「${name}」少了 ${missing.join('、').replace(/>|<\/div>/g, '')}，網頁的成績或名單會不見`);
    const changed = /歷史核對：[^<]*和這次不同/.exec(html)?.[0];
    check(changed, `AI 報表「${name}」過去的買賣變了（${changed}）；不是改規則造成的話，要查原因`);
  }
  const month = plan.months?.at(-1)?.month;
  check(month !== plan.dataDate.slice(0, 7), `操作單的每月報酬只到 ${month ?? '（讀不到）'}`);
  for (const c of plan.book?.changed ?? []) problems.push(`操作單 ${c.code} ${c.name} 的出場價從 ${c.date} 公布的 ${c.before} 變成 ${c.after}，以前的資料被修正過，請確認哪個對`);
  check(!meta.final, `法人資料還是初版（外資持股到 ${meta.foreign_date}）`);
  check(!signals.inst_final, '鉅額權證用的法人買賣超還是初版，不含鉅額交易');

  for (const [key, name] of [['TWSE', '上市'], ['TPEX', '上櫃']]) {
    check(actions.through[key] < day, `${name}的除權息、減資只收錄到 ${actions.through[key]}，之後除權息的股票，出場價可能算錯`);
  }
  check(!closes || closes.days.at(-1) < day, `持股健檢的官方收盤價只到 ${closes?.days.at(-1) ?? '（讀不到）'}，之後的只能用 Yahoo 的`);

  // 有沒有「抓不到卻當成 0」
  const latest = stocks.filter((s) => slash(s.date) === slash(meta.date) && /^(?!00)\d{4}$/.test(s.code));
  for (const [key, name] of [['TWSE', '上市'], ['TPEX', '上櫃']]) {
    const rows = latest.filter((s) => s.market === key);
    check(rows.length < 500, `${name}法人資料只有 ${rows.length} 檔，不完整`);
    const none = share(rows, (s) => !(s.foreign_ratio > 0));
    check(none > MAX_NO_FOREIGN, `${name}有 ${percent(none)} 的股票外資持股是 0，可能是抓不到`);
    const big = share(rows, (s) => Math.abs(s.change_20) > 2);
    check(big > MAX_BIG_CHANGES, `${name}有 ${percent(big)} 的股票標成大買或大賣，正常不到 16%`);
  }
  const complete = new Map();
  for (const r of mainForce.windows?.['5'] ?? []) complete.set(r.code, (complete.get(r.code) ?? 0) + r.days);
  const full = [...complete.values()].filter((days) => days >= 5).length;
  check(full < MIN_MAIN_FORCE, `主力 5 日榜只有 ${full} 檔天數完整，正常約 80 檔，可能是分點網站沒回應`);

  check(trades.failed > 0, `有 ${trades.failed} 檔電子股抓不到股價，操作單的排名可能少了幾檔`);
  check(plan.isRestrictedUnknown, '處置股名單抓不到，操作單沒辦法標出哪幾檔很難買到');
  check(plan.book?.since === plan.dataDate, '操作單昨晚從頭模擬過，以前公布的買賣和持股可能不一樣了；不是改規則造成的話，要查原因');
  const broken = [...(plan.holdings ?? []), ...(plan.candidates ?? [])].filter((s) => ![s.lastPrice, s.weightPercent, s.stopPrice ?? 0, s.returnPercent ?? 0].every(Number.isFinite));
  check(broken.length, `操作單有 ${broken.map((s) => s.code).join('、')} 的數字是空的`);
  const at = closes?.days.indexOf(plan.dataDate) ?? -1;
  const officialOf = ({ code }) => closes?.closes[code]?.[at] ?? null;
  for (const s of new Map([...(plan.holdings ?? []), ...(plan.candidates ?? [])].map((s) => [s.code, s])).values()) {
    check(officialOf(s) !== null && officialOf(s) !== s.lastPrice, `操作單寫 ${s.code} ${s.name} 收盤 ${s.lastPrice}，官方是 ${officialOf(s)}`);
  }
  const wrongDays = (closedDays?.days ?? []).filter((date) => closes?.days.includes(date));
  check(wrongDays.length, `${wrongDays.join('、')} 有開盤，卻被當成休市日，網頁算的均線和訊號會少一天`);

  /** 上一週最後一個交易日；籌碼每週更新，新的一週開始後就該有上一週的 */
  const lastWeek = closes?.days.filter((d) => weekNumber(d) < weekNumber(day)).at(-1);
  for (const [name, { weeks, flow, margin }] of Object.entries(chips)) {
    const isOld = lastWeek ? weekNumber(weeks.at(-1)) < weekNumber(lastWeek) : (Date.parse(day) - Date.parse(weeks.at(-1))) / 86_400_000 > CHIP_MAX_DAYS;
    check(isOld, `${name}的籌碼只到 ${weeks.at(-1)}${lastWeek ? `，應該有 ${lastWeek} 那週的` : ''}`);
    for (const [label, lists] of [['法人', Object.values(flow)], ['融資', Object.values(margin)]]) {
      const empty = weeks.filter((_, i) => share(lists, (list) => list[i] === null) > MAX_EMPTY);
      check(empty.length, `${name}的${label}有 ${empty.length} 週是空的：${empty.slice(-3).join('、')}`);
    }
  }
  for (const [name, { months }] of Object.entries(revenue)) {
    check(months.at(-1) < latestMonth(day), `${name}的營收只到 ${months.at(-1)}，應該有 ${latestMonth(day)}`);
  }
  return problems;
}

/**
 * 前一個平日晚上 17:00～24:00 有沒有準時啟動更新；沒有就回傳問題說明
 * GitHub 自己的排程會晚 6～7 小時，早上看資料已經補齊，不特別檢查就不會發現
 * @param runs 手動啟動（workflow_dispatch）的執行紀錄；GitHub 自己的排程不在裡面
 */
export function lateProblem(name, runs, now) {
  const day = new Date(now + 8 * 3600_000); // 加 8 小時後用 UTC 讀，就是台灣時間
  do day.setUTCDate(day.getUTCDate() - 1);
  while (day.getUTCDay() % 6 === 0);
  const date = day.toISOString().slice(0, 10);
  const evening = Date.parse(`${date}T17:00:00+08:00`);
  const isOnTime = runs.some((run) => Date.parse(run.created_at) >= evening && Date.parse(run.created_at) < evening + 7 * 3600_000);
  return isOnTime ? null : `${name}在 ${slash(date)} 晚上沒有準時更新，資料會晚 6～7 小時。twse-scheduler 可能壞了，照 README「準時觸發每日更新」檢查`;
}

/** 兩個專案都查；GitHub 連不上時只提醒，因為不是資料錯 */
async function findLate(now = Date.now()) {
  const problems = [];
  for (const [name, repo] of Object.entries(ON_TIME)) {
    try {
      const { workflow_runs: runs } = await load(`https://api.github.com/repos/Mickey11566/${repo}/actions/workflows/update.yml/runs?event=workflow_dispatch&per_page=30`);
      problems.push(lateProblem(name, runs, now));
    } catch (e) {
      console.log(`::warning::查不到${name}昨晚有沒有準時更新：${e.message}`);
    }
  }
  return problems.filter(Boolean);
}

/** GitHub 的查詢次數很少，在 GitHub 上執行時附上它給的臨時金鑰，次數才夠 */
const headersFor = (url) => ({
  'User-Agent': 'Mozilla/5.0',
  ...(process.env.GITHUB_TOKEN && url.startsWith('https://api.github.com/') && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
});

/** 逾時或格式不對時再試；檔案裡可能有 NaN，先換成 null */
async function load(url, attempts = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: headersFor(url), signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${res.status}`);
      const text = await res.text();
      return /\.(html|csv)$/.test(url) ? text : JSON.parse(text.replace(/([:[,]\s*)(?:NaN|-?Infinity)(?=\s*[,}\]])/g, '$1null'));
    } catch (e) {
      if (i === attempts) throw new Error(`${url} 讀不到：${e.message}`);
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
}

/** 證交所大盤的最後一天；讀不到就只比各來源之間的日期 */
async function marketDay() {
  const rows = await load('https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK').catch(() => []);
  const [, year, month, day] = /^(\d+)(\d{2})(\d{2})$/.exec(rows.at(-1)?.Date ?? '') ?? [];
  return day ? `${Number(year) + 1911}/${month}/${day}` : '';
}

/** 讀三份籌碼（或營收）：{ 上市電子股, 其他上市, 上櫃 } */
const loadRecords = async (name) =>
  Object.fromEntries(await Promise.all(Object.entries(RECORDS).map(async ([label, suffix]) => [label, await load(`${SITE}data/${name}${suffix}.json`)])));

async function main() {
  const [market, plan, trades, actions, closedDays, reports, meta, stocks, mainForce, signals, chips, revenue, closes] = await Promise.all([
    marketDay(),
    ...['data/plan.json', 'data/triple-trades.json', 'data/actions.json', 'data/closed-days.json'].map((f) => load(SITE + f)),
    Promise.all(Object.entries(REPORTS).map(async ([name, [file]]) => [name, await load(`${SITE}quant/${file}.html`)])).then(Object.fromEntries),
    ...['meta.json', 'stock_three_inst_latest.json', 'main_force_rankings.json'].map((f) => load(INST + f)),
    load(`${BLOCK}signals.json`),
    ...['chips', 'revenue'].map(loadRecords),
    Promise.all(CLOSES_FILES.map((f) => load(`${SITE}data/${f}`))).then(joinCloses),
  ]);
  const problems = [
    ...findProblems({ market, plan, trades, reports, meta, stocks, mainForce, signals, chips, revenue, actions, closes, closedDays }),
    ...(await findDifferences(meta.date, { getText: load, getJson: load })), // 逐檔和官方比對
    ...(await findLate()),
  ];
  for (const text of problems) console.log(`::error::${text}`);
  if (problems.length) process.exitCode = 1;
  else console.log(`資料都正常，最近的交易日是 ${plan.dataDate}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
