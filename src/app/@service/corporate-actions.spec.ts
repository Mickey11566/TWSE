import { actionDates, applyActions, isActions } from './corporate-actions';
import type { CorporateActions } from '../models/corporate-action.model';

const DAY = 86_400;
const FIRST = Date.UTC(2026, 11, 1, 1) / 1000; // 台灣時間 2026/12/01 早上 9 點
const dateOf = (index: number) => `2026/12/${String(index + 1).padStart(2, '0')}`;

type Prices = (number | null)[];
/** closes 是 Yahoo 的收盤價，adjusted 是還原價；從 2026/12/01 起每天一筆 */
const chart = (closes: Prices, adjusted: Prices = closes, volume = closes.map(() => 1000)) => ({
  chart: { result: [{ timestamp: closes.map((_, i) => FIRST + i * DAY), indicators: { quote: [{ open: [...closes], high: [...closes], low: [...closes], close: [...closes], volume }], adjclose: [{ adjclose: [...adjusted] }] } }] },
});
const actions = (more: Partial<CorporateActions>): CorporateActions => ({ through: { TWSE: '2026/12/31', TPEX: '2026/12/31' }, cash: {}, rights: {}, resized: {}, upcoming: {}, ...more });
/** 核對以後的 [收盤價, 還原價] */
const fixed = (json: ReturnType<typeof chart>, list: CorporateActions | null) => {
  const { quote, adjclose } = applyActions(json, '2474', 'TWSE', list).chart.result[0].indicators;
  const round = (values: Prices) => values.map((v) => (v === null ? null : Number(v.toFixed(3))));
  return [round(quote[0].close), round(adjclose[0].adjclose)];
};

describe('官方除權息：只配現金', () => {
  const cash = actions({ cash: { [dateOf(2)]: { 2474: 0.95 } } });

  it('Yahoo 漏掉的補上：以前的還原價扣掉股利，實際股價不變', () => {
    expect(fixed(chart([100, 100, 95, 96]), cash)).toEqual([[100, 100, 95, 96], [95, 95, 95, 96]]);
    expect(fixed(chart([100, null, 95]), cash)[1]).toEqual([95, null, 95]); // 前一天沒有資料也補得到
  });

  it('除息那天沒有人成交，價格是照抄前一天的：算在之後第一個有成交的日子', () => {
    expect(fixed(chart([100, 100, 100, 95, 96], [95, 95, 100, 95, 96], [1000, 1000, 0, 1000, 1000]), cash)[1]).toEqual([95, 95, 95, 95, 96]);
  });

  it('Yahoo 本來就對的不變；沒列在官方清單的配息（例如還沒上市時）照 Yahoo 的', () => {
    expect(fixed(chart([100, 100, 95], [95, 95, 95]), cash)[1]).toEqual([95, 95, 95]);
    expect(fixed(chart([100, 90, 90], [90, 90, 90]), actions({}))[1]).toEqual([90, 90, 90]);
    expect(fixed(chart([100, 100, 95], [100, 100, 95]), null)[1]).toEqual([100, 100, 95]);
  });

  it('還原價的微小浮動會拿掉，每次抓到的結果都一樣', () => {
    const noisy = chart([100, 100, 95], [100.00003, 99.99995, 95]);
    expect(applyActions(noisy, '2474', 'TWSE', actions({})).chart.result[0].indicators.adjclose[0].adjclose).toEqual([100, 100, 95]);
  });

  it('官方沒有的配息是假的（0050 在 2022/08/02），拿掉；第一次出現在清單以前的可能還沒上市，留著', () => {
    // 12/02 多扣 1%（清單上最早是 12/03）、12/05 多扣 0.2%
    const json = chart([100, 100, 95, 96, 97], [100 * 0.99 * 0.95 * 0.998, 100 * 0.95 * 0.998, 95 * 0.998, 96 * 0.998, 97]);
    expect(fixed(json, cash)[1]).toEqual([94.05, 95, 95, 96, 97]);
  });

  it('還沒收錄到的日子照 Yahoo 的', () => {
    const json = chart([100, 100, 95, 90], [90.25, 90.25, 90.25, 90]);
    const early = { ...cash, through: { TWSE: dateOf(2), TPEX: dateOf(2) } };
    expect(fixed(json, early)[1]).toEqual([90.25, 90.25, 90.25, 90]);
  });
});

describe('官方除權、減資：股數有變', () => {
  it('配股：Yahoo 還沒換算的補上；已經換算的不動', () => {
    const stock = actions({ rights: { [dateOf(2)]: { 2474: [110, 101, 100] } } }); // 配股 10%
    const late = chart([110, 110, 101]);
    expect(fixed(late, stock)).toEqual([[100, 100, 101], [100, 100, 101]]);
    const { volume, rawVolume } = late.chart.result[0].indicators.quote[0] as { volume: number[]; rawVolume?: number[] };
    expect(volume.map(Math.round)).toEqual([1100, 1100, 1000]); // 股數多一成，成交金額不變
    expect(rawVolume!.map(Math.round)).toEqual([1000, 1000, 1000]); // 當時實際的股數
    expect(fixed(chart([100, 100, 101]), stock)[0]).toEqual([100, 100, 101]);
  });

  it('同一天也配現金：現金的部分留在還原價，實際股價只扣掉配股', () => {
    // 110 元配現金 5.5 元、配股 5%：參考價 99.52；Yahoo 算成 99.524，照官方的
    const both = actions({ rights: { [dateOf(2)]: { 2474: [110, 100, 99.52] } } });
    const yahoo = chart([104.762, 104.762, 100], [99.524, 99.524, 100]);
    expect(fixed(yahoo, both)).toEqual([[104.758, 104.758, 100], [99.52, 99.52, 100]]);
  });

  it('現金增資：Yahoo 只換算除權前幾天，更早的沒有，中間多一個假的下跌', () => {
    // 正達 2026/07：官方 87.2、87.9、86.2、85.5、93.5 → 除權那天 79.6，參考價 86.68；Yahoo 把後三天乘 0.93916
    const rate = 87.811 / 93.5;
    const rights = actions({ rights: { [dateOf(5)]: { 2474: [93.5, 79.6, 86.68, 93.5] } } });
    const [closes] = fixed(chart([87.2, 87.9, 86.2 * rate, 85.5 * rate, 93.5 * rate, 79.6]), rights);
    const official = 86.68 / 93.5;
    expect(closes).toEqual([...[87.2, 87.9, 86.2, 85.5, 93.5].map((p) => Number((p * official).toFixed(3))), 79.6]);
  });

  it('現金增資比例很大、股價沒有照參考價跌：用只扣股利的參考價', () => {
    // 天瀚 2026/08/18：前收 44.4、參考價 30.04，實際收 48.8（漲停）
    const rights = actions({ rights: { [dateOf(1)]: { 2474: [44.4, 48.8, 30.04, 44.4] } } });
    expect(fixed(chart([44.4, 48.8]), rights)[0]).toEqual([44.4, 48.8]);
  });

  it('行情標了除息、官方名單還沒列出來：那天照 Yahoo 扣的股利；沒有標的才當作多出來的', () => {
    const paid = chart([100, 100, 95], [95, 95, 95]); // Yahoo 扣了 5 元
    const old = { cash: { [dateOf(0)]: { 2474: 0.99 } } }; // 以前收錄過，才知道官方清單管得到這檔
    expect(fixed(paid, actions({ ...old, pending: { [dateOf(2)]: ['2474'] } }))[1].slice(-2)).toEqual([95, 95]);
    expect(fixed(chart([100, 100, 95], [95, 95, 95]), actions(old))[1].slice(-2)).toEqual([100, 95]);
  });

  it('減資後的股數、退還的現金用官方公布的；參考價已經扣掉現金，不能拿來算股數', () => {
    const cut = actions({ resized: { [dateOf(4)]: { 2474: [11, 10.9, 10.88, null, null, [0.9, 1]] } }, rights: { [dateOf(1)]: { 2474: [22, 11, 11] } } });
    const json = chart([22, 11, 11, 11, 10.9], undefined, [900, 900, 0, 0, 900]);
    fixed(json, cut);
    const { shareCount, refund } = json.chart.result[0].indicators.quote[0] as { shareCount?: number[]; refund?: number[] };
    expect(shareCount!.map((v) => Number(v.toFixed(4)))).toEqual([1.8, 0.9, 1, 1, 1]); // 更早先配股變成 2 股，再減成 1.8 股
    expect(refund!.map((v) => Number(v.toFixed(4)))).toEqual([1.1111, 1.1111, 0, 0, 0]); // 每股退 1 元，換成現在的 0.9 股
  });

  it('現金減資：退還的現金 Yahoo 扣在停止交易的第一天，改到恢復交易那天', () => {
    // 中環 2026/10：停止交易前 11 元、參考價 10.88、恢復交易收 10.9（漲 0.2%）；Yahoo 換算成 12.222，還原價先漲 10.9% 再跌 10.8%
    const cut = actions({ resized: { [dateOf(4)]: { 2474: [11, 10.9, 10.88] } } });
    const [closes, adjusted] = fixed(chart([12.222, 12.222, 12.222, 12.222, 10.9], [11.022, 11.022, 12.222, 12.222, 10.9], [900, 900, 0, 0, 900]), cut);
    expect(closes).toEqual([10.88, 10.88, 10.88, 10.88, 10.9]);
    expect(adjusted).toEqual(closes);
  });

  it('除權那天沒有成交量（照抄前一天的價格）：不能拿來核對，照 Yahoo 的', () => {
    const cut = actions({ resized: { [dateOf(2)]: { 2474: [11, 10.9, 10.88] } } });
    expect(fixed(chart([12.2, 12.2, 12.2], [12.2, 12.2, 12.2], [900, 900, 0]), cut)[0]).toEqual([12.2, 12.2, 12.2]);
  });
});

describe('官方除權息：提醒用的日子', () => {
  it('股數變過的、下一次除權息；格式不對的當作沒有', () => {
    const list = actions({ rights: { '2026/12/23': { 2323: [11, 10.9, 10.88] } }, resized: { '2026/08/03': { 2323: [10, 10, 9] } }, upcoming: { '2027/01/05': ['2454', '2323'], '2026/12/30': ['2323'] } });
    expect(actionDates('2323', list)).toEqual({ shareChanges: ['2026/08/03', '2026/12/23'], next: '2026/12/30' });
    expect(actionDates('2330', list)).toEqual({ shareChanges: [], next: null });
    expect(actionDates('2330', null)).toEqual({ shareChanges: [], next: null });
    const check = actions({ rights: { '2026/06/02': { 8487: [82, 78.5, 82, null, 0] } } }); // 參考價和前一天一樣：只是用來核對 Yahoo
    expect(actionDates('8487', check).shareChanges).toEqual([]);
    expect([isActions(list), isActions({ days: [] }), isActions(null)]).toEqual([true, false, false]);
  });
});
