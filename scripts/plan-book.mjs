// 操作單的帳本：記下已經公布過的買賣，下一天從這裡接著算
// 為什麼不每天從頭模擬：只要少一檔（例如下市）或舊股價被修正，後面買到的股票會整串不同，手上的持股就憑空變了
import { createHash } from 'node:crypto';
import { closeDay, startHolding } from '../src/app/@service/holding-rule.ts';
import { PLAN_RULES as RULES, PLAN_SIZING } from '../src/app/@service/plan-rules.ts';
import { PRICE_WARNING } from '../src/app/@service/triple-signal.ts';

const VERSION = 2; // 想從頭重新模擬時加 1，例如大量修正過舊股價（2：除權息、減資改用官方參考價）
const GONE_DAYS = 5; // 手上的股票抓不到股價，而且超過這麼多個交易日沒有成交，才當作下市
const CHANGED_PERCENT = 0.2; // 出場價和昨天公布的差超過幾 % 才算不同；四捨五入最多差 0.1%
export const BUY_COST = 1 + (RULES.feePercent + RULES.slippagePercent) / 100;
export const SELL_COST = 1 - (RULES.feePercent + RULES.taxPercent + RULES.slippagePercent) / 100;

/** 規則的版本；規則改過，以前的買賣就不能用了，要從頭模擬 */
const rulesKey = () => createHash('md5').update(JSON.stringify([VERSION, RULES, PLAN_SIZING, PRICE_WARNING])).digest('hex').slice(0, 8);

/** 這份操作單的帳本能不能接著用 */
export const hasBook = (plan) => plan?.book?.key === rulesKey();

/** 手上的股票是不是下市了：很久沒有成交。只是一時抓不到的不算，不然會把還在的持股賣掉 */
export const isGone = ({ seen }, dates) => dates.filter((d) => d > seen).length > GONE_DAYS;

/**
 * 接著算下一天時，一定要有股價的股票：手上的、昨晚公布要買的。少了要買的那檔，它會從帳本消失，照著買的人就永遠等不到出場價
 * @param previous 上一次的操作單
 * @param dataDate 這次股價到哪一天；同一天重算的話，買單會重排，不用管昨晚的
 * @param isTraded 這檔從那天以後有沒有成交；停止交易的買不到，不用等它
 */
export function neededCodes(previous, dataDate, isTraded) {
  const orders = previous.dataDate < dataDate ? [...previous.candidates, ...(previous.rebound?.candidates ?? [])].filter((c) => c.action === 'BUY') : [];
  return new Set([...previous.book.positions.map((p) => p.code), ...orders.map((c) => c.code).filter(isTraded)]);
}

/** 收盤後更新一檔一般持股 */
export function updateHolding(h, i, belowDays) {
  h.close = h.stock.closes[i];
  h.chip = h.stock.chips[i];
  h.hasWarning = h.stock.hasWarning[i];
  closeDay(h, { open: h.stock.opens[i], close: h.close, chipState: h.chip.state, hasWarning: h.hasWarning, isMarketExit: belowDays === RULES.marketExitDays });
}

/**
 * 把今天的結果記下來；金額都以一開始的總資金為 1
 * @param decidedEquity 規則定案日的總資金，用來算定案後的成績
 * @param since 帳本從哪天開始記的；從頭模擬就是當天，早上的檢查會看，因為以前公布過的買賣可能不同了。以前的帳本沒記，是 null
 */
export function writeBook({ cash, holding, rebounds }, date, decidedEquity, since = date) {
  const toPositions = (list, isRebound) =>
    [...list.values()].map(({ stock, entryIndex, shares, price, isUnpublished }) => ({ code: stock.code, entryDate: stock.dates[entryIndex], amount: shares * price, seen: stock.dates.at(-1), isRebound, ...(isUnpublished && { isUnpublished }) }));
  return { key: rulesKey(), date, since, cash, decidedEquity, positions: [...toPositions(holding, false), ...toPositions(rebounds, true)] };
}

/** 重建一檔持股：從買進那天，照規則一天一天走到帳本那天 */
function restore({ entryDate, amount, isRebound, isUnpublished }, stock, past) {
  const entryIndex = stock.dates.findLastIndex((d) => d <= entryDate);
  const [prices, rawPrices] = isRebound ? [stock.opens, stock.rawOpens] : [stock.closes, stock.rawCloses];
  const price = prices[entryIndex];
  const h = { ...startHolding(price), stock, entryIndex, rawPrice: rawPrices[entryIndex], shares: amount / price, close: price, heldDays: 0, isUnpublished };
  for (const { date, belowDays } of past) {
    const i = stock.index.get(date);
    if (i === undefined || i < entryIndex) continue;
    updateHolding(h, i, belowDays);
    h.heldDays++;
  }
  return h;
}

/** 用今天的資料重算昨天的出場價，和昨天公布的不同，代表這檔以前的股價、籌碼或營收被修正過；一樣就是 null */
function changeOf(h, published, date) {
  const { stock } = h;
  const i = stock.dates.findLastIndex((d) => d <= date);
  // 還原股價 → 那天看到的股價；今天剛配股、減資的，昨天公布的還是原本的水準，也要換回去
  const stopPrice = Number(((h.stop * stock.rawCloses[i]) / stock.closes[i] / stock.shareRates[i]).toFixed(2));
  if (Math.abs(stopPrice / published.stopPrice - 1) * 100 <= CHANGED_PERCENT && h.exitReason === published.exitReason) return null;
  return { code: stock.code, name: stock.name, date, before: published.stopPrice, after: stopPrice };
}

/**
 * 打開上一次公布的帳本，準備接著算
 * 帳本那天不在交易日裡，是股價的日期有問題：丟出錯誤，先沿用線上的。從頭模擬的話，公布過的買賣會全部被改掉
 * @param previous 上一次的操作單；規則改過、或沒有帳本時回傳 null（從頭模擬）
 * @param stocks prepare() 算好的股票；手上的股票不在裡面，代表下市了
 * @param days 每個交易日，由舊到新
 * @returns start 是那天收盤後的狀態，days 是之後的交易日，closed 是以前賣掉的，changed 是出場價和昨天公布的不同的持股
 */
export function openBook(previous, stocks, days) {
  if (!hasBook(previous)) return null;
  const { book } = previous;
  const at = days.findIndex((d) => d.date === book.date);
  if (at < 0) throw new Error(`帳本記到 ${book.date}，股價卻沒有那一天`);
  const past = days.slice(0, at + 1);
  const isSameDay = at === days.length - 1; // 同一天重算一次：用最新的資料決定明天要做什麼
  const stockOf = new Map(stocks.map((s) => [s.code, s]));
  const published = new Map(previous.holdings.map((h) => [h.code, h]));

  const closed = [...previous.closed];
  const changed = isSameDay ? [...book.changed] : []; // 同一天會部署好幾次，傍晚發現的要留著
  const holding = new Map();
  const rebounds = new Map();
  let cash = book.cash;
  for (const position of book.positions) {
    const { code, entryDate, amount, isRebound } = position;
    const stock = stockOf.get(code);
    if (!stock) {
      const { name, entryPrice, lastPrice, returnPercent } = isRebound ? previous.rebound.holdings.find((h) => h.code === code) : published.get(code);
      cash += amount * BUY_COST * (1 + returnPercent / 100);
      closed.push({ code, name, entryDate, entryPrice, exitDate: book.date, exitPrice: lastPrice, returnPercent, exitReason: 'DELISTED' });
      continue;
    }
    const h = restore(position, stock, past);
    if (!isSameDay && !isRebound) {
      const change = changeOf(h, published.get(code), book.date);
      if (change) changed.push(change);
      h.exitReason = published.get(code).exitReason; // 昨天公布要賣的才賣；舊資料後來變了，也不能說它早就賣掉
    }
    (isRebound ? rebounds : holding).set(code, h);
  }

  /** 昨天公布的買單，順序照舊；後面沒叫人買的是備案，前面的鎖漲停才輪到。下市空出來的位子昨天還不知道，所以那天不用備案 */
  const hasGone = closed.length > previous.closed.length;
  const ordersOf = (list) =>
    list.flatMap(({ code, action }) => {
      if (hasGone && action !== 'BUY') return [];
      const stock = stockOf.get(code);
      const i = stock?.index.get(book.date);
      return i === undefined ? [] : [{ stock, volatility: stock.volatility[i], chip: stock.chips[i] }];
    });
  const { belowDays, candidates, losers } = days[at];
  const orders = isSameDay ? (belowDays ? [] : candidates) : ordersOf(previous.market.isUp ? previous.candidates : []);
  const reboundOrders = isSameDay ? losers : ordersOf(previous.rebound.isActive ? previous.rebound.candidates : []);
  const equity = [...holding.values(), ...rebounds.values()].reduce((sum, h) => sum + h.shares * h.close, cash);
  return { start: { cash, equity, holding, rebounds, orders, reboundOrders }, days: days.slice(at + 1), closed, changed };
}
