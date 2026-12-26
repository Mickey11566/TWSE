// 標準答案：拿一小段真實的股價、籌碼、營收算一次，買賣要和存下來的一模一樣；任何一個判斷改錯都會被抓到
// 規則真的要改時：先執行 node scripts/golden.mjs 存成新的答案，再用 git diff 看買賣是不是變成你要的樣子
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { backtestSide } from '../src/app/@service/backtest.ts';
import { actionDates, applyActions } from '../src/app/@service/corporate-actions.ts';
import { findTripleSignalIndexes, parseYahooChart } from '../src/app/@service/triple-signal.ts';
import { applyQuotes, readSeed } from './official-quotes.mjs';
import { buildPlan } from './plan.mjs';

const DATA = new URL('./golden-data.json.gz', import.meta.url); // 2026/12/26 抓的，不用更新
export const ANSWER = new URL('./golden-answer.json', import.meta.url);
/** 帳本從這天接著算到那天：2025/04 大盤急跌，季線下出場、反彈單、站回季線再買都有 */
const BOOK = { from: '2025/03/12', to: '2025/05/21' };
const RUNS = 3; // 成績只跑 3 次，測試才快

/** 存下來的一列一列 → Yahoo 回應的格式 */
function toChart(rows) {
  const column = (i) => rows.map((row) => row[i]);
  const [days, open, high, low, close, volume, adjclose] = [0, 1, 2, 3, 4, 5, 6].map(column);
  const timestamp = days.map((day) => Date.UTC(2023, 11, 1 + day, 1) / 1000); // 台灣早上 9 點
  return { chart: { result: [{ timestamp, indicators: { quote: [{ open, high, low, close, volume }], adjclose: [{ adjclose }] } }] } };
}

/** 只看得到 date 以前的資料 */
function cut(history, date) {
  const count = history.fullDates.filter((d) => d <= date).length;
  return Object.fromEntries(Object.entries(history).map(([key, value]) => [key, Array.isArray(value) ? value.slice(0, count) : value]));
}

const trade = (t) => `${t.code} ${t.entryDate} ${t.entryPrice} → ${t.exitDate} ${t.exitPrice} ${t.exitReason} ${t.returnPercent}%`;
const holding = (h) => `${h.code} ${h.entryDate} ${h.entryPrice} 出場價 ${h.stopPrice} ${h.stopBasis} ${h.exitReason ?? ''} 等 ${h.waitedDays} 天 占 ${h.weightPercent}% ${h.chip.state}`;
const rebound = (h) => `${h.code} ${h.entryDate} ${h.entryPrice} 第 ${h.heldDays} 天 占 ${h.weightPercent}%`;
const order = (c) => `${c.code} ${c.buyPercent}%`;
/** 一天的操作單，寫成看得懂的幾行 */
const daily = (plan) => ({
  市場: `${plan.market.close} 季線 ${plan.market.average} 季線下 ${plan.market.belowDays} 天`,
  現金: plan.cashPercent,
  持股: plan.holdings.map(holding),
  反彈單: plan.rebound.holdings.map(rebound),
  要買: plan.candidates.filter((c) => c.action === 'BUY').map(order),
  要買的反彈單: plan.rebound.candidates.filter((c) => c.action === 'BUY').map(order),
  被修正: plan.book.changed,
});

/** 算出這次的答案 */
export async function solve() {
  const { names, charts, quotes, actions, closedDays, chips, revenue } = JSON.parse(gunzipSync(await readFile(DATA)));
  const official = readSeed(quotes);
  const historyOf = (code) => ({
    ...parseYahooChart(applyActions(applyQuotes(toChart(charts[code]), code, official), code, 'TWSE', actions), closedDays),
    actions: actionDates(code, actions),
  });
  const stocks = Object.keys(names).map((code) => ({ code, name: names[code], history: historyOf(code) }));
  const market = historyOf('0050');
  const planOn = (date, previous) => buildPlan(stocks.map((s) => ({ ...s, history: cut(s.history, date) })), cut(market, date), undefined, chips, revenue, previous, { runCount: RUNS });

  const dates = market.fullDates.filter((d) => d >= BOOK.from && d <= BOOK.to);
  let plan = planOn(dates[0], null);
  const book = { [dates[0]]: daily(plan) };
  for (const date of dates.slice(1)) {
    plan = JSON.parse(JSON.stringify(planOn(date, plan)));
    book[date] = daily(plan);
  }
  const full = planOn(market.fullDates.at(-1), null);
  return {
    從頭模擬: { 成績: full.stats, 每月: full.months.map((m) => `${m.month} ${m.equity} ${m.market}`), 買賣: full.closed.map(trade), 最後一天: daily(full), 候選: full.candidates.map((c) => `${c.code} ${c.volatility} ${c.averageAmount} ${c.weightPercent}% ${c.warnings.map((w) => w.type).join(' ')}`) },
    帳本: { 買賣: plan.closed.filter((t) => t.exitDate >= dates[0]).map(trade), 每天: book },
    雷達: stocks.flatMap(({ code, name, history }) => ['LONG', 'SHORT'].flatMap((side) => backtestSide(code, name, history, findTripleSignalIndexes(history, side), side))).map((t) => `${t.side} ${t.signalDate} ${trade(t)}`),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await writeFile(ANSWER, `${JSON.stringify(await solve(), null, 1)}\n`);
  console.log('存好新的標準答案，請用 git diff 確認買賣的改變是你要的');
}
