import { applyActions } from './corporate-actions';
import { applyCloses, isCloses } from './official-closes';
import type { CorporateActions } from '../models/corporate-action.model';
import type { OfficialCloses } from '../models/official-closes.model';

type Prices = (number | null)[];

const DAY = 86_400;
const FIRST = Date.UTC(2026, 11, 1, 1) / 1000; // 台灣時間 2026/12/01 早上 9 點
const dateOf = (index: number) => `2026/12/${String(index + 1).padStart(2, '0')}`;
const NO_ACTIONS: CorporateActions = { through: { TWSE: '2026/12/31', TPEX: '2026/12/31' }, cash: {}, rights: {}, resized: {}, upcoming: {} };

/** Yahoo 的回應：從 2026/12/01 起每天一筆，開盤價比收盤價低 1 元；沒有股價的日子是 null */
const chart = (closes: Prices, { opens = closes.map((c) => c && c - 1) as Prices, volume = closes.map((c): number => (c ? 1000 : 0)), skip = -1 } = {}) => {
  const keep = <T>(list: T[]) => list.filter((_, i) => i !== skip);
  const quote = { open: keep(opens), high: keep(closes), low: keep(opens), close: keep(closes), volume: keep(volume) };
  return { chart: { result: [{ timestamp: keep(closes.map((_, i) => FIRST + i * DAY)), indicators: { quote: [quote], adjclose: [{ adjclose: keep(closes) }] } }] } };
};
/** 官方收盤價；from 是從第幾天開始有 */
const official = (closes: Prices, from = 0): OfficialCloses => ({ days: closes.map((_, i) => dateOf(i)).slice(from), closes: { 2330: closes.slice(from) } });
/** 把第 i 天改成 value */
const change = (list: Prices, i: number, value: number | null): Prices => list.map((v, k) => (k === i ? value : v));
const round = (values: Prices) => values.map((v) => v && Number(v.toFixed(3)));
/** 換成官方的以後：[收盤價, 開盤價, 還原價] */
const fixed = (json: ReturnType<typeof chart>, closes: OfficialCloses | null, actions: CorporateActions | null = NO_ACTIONS) => {
  const { quote, adjclose } = applyActions(applyCloses(json, '2330', 'TWSE', closes, actions), '2330', 'TWSE', actions).chart.result[0].indicators;
  return [round(quote[0].close), round(quote[0].open), round(adjclose[0].adjclose)];
};

describe('官方收盤價', () => {
  const REAL = [100, 101, 102, 103, 104, 105, 106, 107];
  const OPEN = REAL.map((c) => c - 1);

  it('某一天寫錯：收盤價換成官方的，開高低本來就對，不動', () => {
    const wrong = chart(change(REAL, 3, 94), { opens: OPEN });
    expect(fixed(wrong, official(REAL))).toEqual([REAL, OPEN, REAL]);
  });

  it('有幾天多換算了 1%：開高低也跟著換回來，成交量照比例', () => {
    const scaled = REAL.map((c, i) => (i === 3 || i === 4 ? c * 0.99 : c));
    const json = chart(scaled, { opens: OPEN.map((c, i) => (i === 3 || i === 4 ? c * 0.99 : c)), volume: REAL.map((_, i) => (i === 3 || i === 4 ? 1000 / 0.99 : 1000)) });
    expect(fixed(json, official(REAL))).toEqual([REAL, OPEN, REAL]);
    expect(json.chart.result[0].indicators.quote[0].volume.map(Math.round)).toEqual(REAL.map(() => 1000));
  });

  it('Yahoo 漏掉一天、照抄前一天：補上官方的收盤價', () => {
    expect(fixed(chart(REAL, { skip: 4 }), official(REAL))[0]).toEqual(REAL);
    expect(fixed(chart(change(REAL, 4, null)), official(REAL))[0]).toEqual(REAL);
    const copied = chart(change(REAL, 4, 103), { volume: REAL.map((_, i) => (i === 4 ? 0 : 1000)) });
    expect(fixed(copied, official(REAL))[0]).toEqual(REAL);
  });

  it('官方沒有收盤價的那天沒有人成交，照抄前一天；官方檔案缺那天的，照 Yahoo 的', () => {
    const untraded = change(REAL, 4, null);
    expect(fixed(chart(REAL), official(untraded))[0]).toEqual(change(REAL, 4, 103));
    const { days, closes } = official(REAL);
    const hole = { days: days.filter((_, i) => i !== 4), closes: { 2330: closes[2330].filter((_, i) => i !== 4) } };
    expect(fixed(chart(REAL), hole)[0]).toEqual(REAL);
  });

  it('後來配股過：Yahoo 換算對不對都沒關係，一律照官方的參考價；更早的日子也接得起來', () => {
    // 第 5 天配股 10%：前一天 110 元，參考價 100 元
    const real = [106, 107, 108, 109, 110, 101, 102, 103];
    const actions = { ...NO_ACTIONS, rights: { [dateOf(5)]: { 2330: [110, 101, 100] } } } as CorporateActions;
    const right = real.map((c, i) => (i < 5 ? (c * 100) / 110 : c));
    const yahoo = (rates: number[]) => chart(real.map((c, i) => c * rates[i]), { opens: real.map((c, i) => (c - 1) * rates[i]) });
    const all = 100 / 110;
    for (const rates of [[all, all, all, all, all, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1, 1], [1, 1, 0.98, 0.98, all, 1, 1, 1]]) {
      expect(fixed(yahoo(rates), official(real), actions)[0]).toEqual(round(right));
    }
    expect(fixed(yahoo([all, all, all, all, all, 1, 1, 1]), official(real, 2), actions)[0]).toEqual(round(right)); // 前兩天沒有官方的
  });

  it('除權、減資那天（或前一天）Yahoo 沒有資料：一樣照官方的參考價換算', () => {
    const real = [106, 107, 108, 109, 110, 101, 102, 103];
    const actions = { ...NO_ACTIONS, resized: { [dateOf(5)]: { 2330: [110, 101, 100] } } } as CorporateActions;
    const right = round(real.map((c, i) => (i < 5 ? (c * 100) / 110 : c)));
    for (const skip of [4, 5]) expect(fixed(chart(real, { skip }), official(real), actions)[0]).toEqual(right);
  });

  it('收盤價比除權息清單新：清單還沒收錄到的日子照 Yahoo 的', () => {
    // 最後一天配股 10%，Yahoo 已經換算好以前的股價，但清單只到前一天
    const real = [106, 107, 108, 109, 110, 111, 110, 101];
    const yahoo = real.map((c, i) => (i < 7 ? c / 1.1 : c));
    const behind = { ...NO_ACTIONS, through: { TWSE: dateOf(6), TPEX: dateOf(7) } };
    expect(fixed(chart(yahoo, { opens: real.map((c, i) => (i < 7 ? (c - 1) / 1.1 : c - 1)) }), official(real), behind)[0]).toEqual(round(yahoo));
  });

  it('今天剛除權、官方清單晚上才會有：先照 Yahoo 換算的倍數', () => {
    const json = chart([...REAL.map((c) => c * 0.9), 96], { opens: [...OPEN.map((c) => c * 0.9), 95] });
    expect(fixed(json, official(REAL))[0]).toEqual([...round(REAL.map((c) => c * 0.9)), 96]);
    expect(fixed(chart([...REAL, 108]), official(REAL))[0]).toEqual([...REAL, 108]); // 平常的日子
  });

  it('沒有這檔、讀不到官方資料：照 Yahoo 的；格式不對的當作沒有', () => {
    const wrong = () => chart(change(REAL, 3, 94), { opens: OPEN });
    expect(fixed(wrong(), null)[0]).toEqual(change(REAL, 3, 94));
    expect(fixed(wrong(), { days: [dateOf(0)], closes: {} })[0]).toEqual(change(REAL, 3, 94));
    expect(fixed(wrong(), official(REAL), null)[0]).toEqual(change(REAL, 3, 94));
    expect([isCloses(official(REAL)), isCloses(null), isCloses('<!doctype html>'), isCloses({ days: [] })]).toEqual([true, false, false, false]);
  });
});
