import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { PlanComponent } from './plan.component';
import type { ChipState, PlanCandidate, PlanChip, PlanData, PlanHolding, PlanRebound, ReboundCandidate, ReboundHolding } from '../../models/plan.model';

const holding = (name: string, exitReason: PlanHolding['exitReason']): PlanHolding => ({
  code: '1000', name, entryDate: '2026/01/02', entryPrice: 100, lastPrice: 88, returnPercent: -12.7, weightPercent: 8,
  highPrice: 104, stopPrice: 90, stopBasis: 'STOP', stopReturnPercent: -10.9, exitReason,
});
const candidate = (code: string, name: string, action: PlanCandidate['action']): PlanCandidate => ({
  code, name, lastPrice: 50, volatility: 3, averageAmount: 50_000_000, weightPercent: 8.3, action, buyPercent: action === 'BUY' ? 8.3 : 0, restrictedUntil: null,
});
const chip = (state: ChipState, trailingPercent: number): PlanChip => ({ state, flowPercent: 4.3, marginPercent: 2.1, trailingPercent });
const plan: PlanData = {
  generatedAt: '2026-01-05T10:00:00Z',
  dataDate: '2026/01/05',
  startDate: '2021/01/04',
  market: { close: 100, average: 90, isUp: true },
  cashPercent: 40,
  holdings: [holding('要賣的', 'STOP')],
  candidates: [candidate('2000', '要買的', 'BUY'), candidate('3000', '排隊的', 'WAIT')],
  closed: [],
  stats: {
    annualPercent: 30, totalPercent: 270, maxDrawdownPercent: -17, annualRange: [25, 35], winRate: 48, averageWinPercent: 50, averageLossPercent: -10,
    best: { code: '4000', name: '大賺的', returnPercent: 900, annualWithout: 20 },
  },
  marketStats: { annualPercent: 20, totalPercent: 150, maxDrawdownPercent: -34 },
  live: { days: 0, percent: 0, marketPercent: 0 },
};

describe('PlanComponent', () => {
  /** 回傳畫面文字，去掉空白方便比對 */
  function render(body: unknown): string {
    TestBed.configureTestingModule({
      imports: [PlanComponent],
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(PlanComponent);
    TestBed.inject(HttpTestingController).expectOne('data/plan.json').flush(body as object);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, '');
  }

  it('列出下個交易日要賣、要買的，並提醒成績靠哪一檔', () => {
    const text = render(plan);
    expect(text).toContain('下個交易日01/06（二）要做的事');
    expect(text).toContain('可以買新股');
    expect(text).toContain('開盤賣出要賣的');
    expect(text).toContain('收盤買進要買的2000參考價50，投入總資金的8.3%');
    expect(text).not.toContain('收盤買進排隊的');
    expect(text).toContain('其中大賺的一檔影響很大，不買它剩+20.0%');
  });

  it('以後大概的成績和這幾年的模擬分開寫，說得出為什麼差很多', () => {
    const months = [{ month: '2021/12', equity: 1.1, market: 1.05 }, { month: '2022/01', equity: 2.2, market: 1.155 }];
    const text = render({ ...plan, months });
    expect(text).toContain('以後大概2008～2026年估的2021/01起模擬近幾年的回測平均年化報酬+18%+30.0%同期0050+13.1%+20.0%最大回撤-25%-17.0%同期0050-52%-34.0%');
    expect(text).toContain('只看2008～2021年（沒有近幾年的大漲）是+14%、-23%，同期0050是+10%、-52%');
    expect(text).toContain('剛好遇到電子股大漲，所以特別高。光2022年就賺100%。');
    expect(text).toContain('每月報酬2021/01起模擬');
    expect(text).toContain('2022+100.0%+10.0%+100.0%2021+10.0%+5.0%+10.0%');
  });

  it('舊資料沒有每月淨值時，不顯示熱圖', () => {
    expect(render(plan)).not.toContain('每月報酬');
  });

  it('下個交易日除權息的持股和買單，先說清楚不是下跌；還沒到的只標日期', () => {
    const text = render({
      ...plan,
      holdings: [{ ...holding('明天除息的', null), exDate: '2026/01/06' }, { ...holding('下週除息的', null), code: '1001', exDate: '2026/01/13' }],
      candidates: [{ ...candidate('2000', '要買的', 'BUY'), exDate: '2026/01/06' }],
    });
    expect(text).toContain('明天除息的1000那天除權息：股價會少掉股利的部分');
    expect(text).toContain('比參考價低是正常的');
    expect(text).not.toContain('下週除息的1001那天除權息');
    expect(text).toContain('01/13除權息');
  });

  it('有股票抓不到股價時，提醒排名可能少了幾檔', () => {
    const text = render({ ...plan, missing: 46 });
    expect(text).toContain('有46檔電子股今天抓不到股價，排名可能少了幾檔');
    expect(text).toContain('下面要買的可能排錯。先不要買，等下次更新');
    TestBed.resetTestingModule();
    expect(render({ ...plan, missing: 0 })).not.toContain('抓不到股價');
  });

  it('抓不到處置股名單、又有要買的，提醒下單前自己查；沒公布過買單的持股標成補算的', () => {
    const unknown = render({ ...plan, isRestrictedUnknown: true, holdings: [{ ...holding('補算的股票', null), isUnpublished: true }] });
    expect(unknown).toContain('今天抓不到處置股名單。下單前先查');
    expect(unknown).toContain('補算的：前一天網站沒更新，沒公布過買單');
    TestBed.resetTestingModule();
    const normal = render({ ...plan, isRestrictedUnknown: false });
    expect(normal).not.toContain('抓不到處置股名單');
    expect(normal).not.toContain('補算的');
  });

  it('網站漏了幾天沒更新、賣單沒公布過的：叫還抱著的人補賣；買單也沒公布過的、以前補過的不列', () => {
    const late = (name: string, more: object) => ({ code: '5000', name, entryDate: '2025/10/01', entryPrice: 50, exitDate: '2026/01/02', exitPrice: 45, returnPercent: -10.9, exitReason: 'STOP' as const, lateExit: '2026/01/05', ...more });
    const closed = [late('要補賣的', {}), late('沒公布過的', { entryDate: '2025/12/30', isUnpublished: true }), late('上次補過的', { entryDate: '2025/09/01', lateExit: '2026/01/02' })];
    const text = render({ ...plan, holdings: [], candidates: [], closed });
    expect(text).toContain('開盤賣出要補賣的50002026/01/02就該賣，但前一天網站沒更新、沒有公布。手上還有的話，開盤賣掉。');
    expect(text).not.toContain('開盤賣出沒公布過的');
    expect(text).not.toContain('開盤賣出上次補過的');
    expect(text).not.toContain('不用動作。');
  });

  it('勝率含反彈單時，另外寫一般持股的', () => {
    const trade = (code: string, returnPercent: number, exitReason: 'STOP' | 'REBOUND') => ({ code, name: code, entryDate: '2026/01/02', entryPrice: 1, exitDate: '2026/01/05', exitPrice: 1, returnPercent, exitReason });
    const closed = [trade('1', 5, 'REBOUND'), trade('2', 5, 'STOP'), trade('3', -5, 'STOP'), trade('4', -5, 'STOP'), trade('5', -5, 'STOP')];
    expect(render({ ...plan, closed })).toContain('只算一般持股是25%');
    TestBed.resetTestingModule();
    expect(render({ ...plan, closed: closed.slice(1) })).not.toContain('只算一般持股');
  });

  it('出場價今天才提高、比收盤還高：說清楚還不用動作，不寫「離出場價還有負幾 %」', () => {
    const raised: PlanHolding = { ...holding('剛提高的', null), lastPrice: 88, stopPrice: 90, waitedDays: null };
    const text = render({ ...plan, holdings: [raised], candidates: [] });
    expect(text).toContain('今天剛提高，比收盤高。先不動作；下個交易日收盤沒漲回上面，就開始等收紅');
    expect(text).not.toContain('離出場價還有');
  });

  it('跌破出場價還在等收紅的：寫先不賣和等了幾天，不算要賣', () => {
    const waiting: PlanHolding = { ...holding('等收紅的', null), waitedDays: 1 };
    const text = render({ ...plan, holdings: [waiting], candidates: [] });
    expect(text).toContain('先不賣等收紅的1000之前收盤跌到出場價，在等收紅再賣（已等1天，最多5天）；今天收盤88');
    expect(text).toContain('收紅＝收盤價高於開盤價');
    expect(text).toContain('收盤跌破90等收紅再賣·停損約-11%已經碰到，在等收紅：等了1天，最多5天');
    expect(text).not.toContain('開盤賣出');
    expect(text).not.toContain('不用動作。');
  });

  it('以前的資料被修正，出場價和公布過的不同：在那一檔寫原本公布多少；已出場的寫得出下市', () => {
    const book = { key: 'k', date: '2026/01/05', cash: 0.4, decidedEquity: 1, positions: [] };
    const changed = [{ code: '1000', name: '改過的', date: '2026/01/02', before: 91.5, after: 90 }];
    const sold = { code: '5000', name: '下市的', entryDate: '2025/10/01', entryPrice: 50, exitDate: '2026/01/02', exitPrice: 55, returnPercent: 9.2, exitReason: 'DELISTED' as const };
    const text = render({ ...plan, holdings: [holding('改過的', null)], closed: [sold], book: { ...book, changed } });
    expect(text).toContain('902026/01/02公布91.5，資料修正過');
    expect(text).toContain('下市的');
    expect(text).toMatch(/\+9\.2%.*下市/);
    TestBed.resetTestingModule();
    expect(render({ ...plan, book: { ...book, changed: [] } })).not.toContain('資料修正過');
  });

  it('有警訊的持股和候選股都標出是哪一種，並說明四種警訊', () => {
    const text = render({
      ...plan,
      revenueMonth: '2025/11',
      holdings: [{ ...holding('爆量的', null), warnings: [{ type: 'REVENUE', percent: -12.3 }, { type: 'CLIMAX', date: '2026/01/02' }] }],
      candidates: [{ ...candidate('2000', '漲太多的', 'WAIT'), warnings: [{ type: 'FAR', percent: 61.7 }, { type: 'PLUNGE', date: '2026/01/05' }] }],
    });
    expect(text).toContain('營收年減12.3%01/02爆量見頂');
    expect(text).toContain('比季線高62%01/05爆量長黑');
    expect(text).toContain('四種警訊：有任何一種，上面的回落幅度都再少5%');
    expect(text).toContain('目前用到2025/11，每月11日換新的一個月');
  });

  it('大盤在季線下：提醒先不買，沒有要賣的就不用動作', () => {
    const text = render({ ...plan, market: { ...plan.market, isUp: false }, holdings: [], candidates: [candidate('2000', '候選', 'WAIT')] });
    expect(text).toContain('先不買新股');
    expect(text).toContain('不用動作');
  });

  describe('急跌反彈單', () => {
    const loser = (code: string, name: string, action: ReboundCandidate['action']): ReboundCandidate => ({
      code, name, lastPrice: 70, changePercent: -28.5, action, buyPercent: action === 'BUY' ? 5 : 0, restrictedUntil: null,
    });
    const held = (name: string, heldDays: number): ReboundHolding => ({
      code: '5000', name, entryDate: '2026/01/02', entryPrice: 60, lastPrice: 66, returnPercent: 9.1, weightPercent: 9, heldDays, isLeaving: heldDays >= 5,
    });
    const quiet: PlanRebound = { isActive: false, marketChangePercent: -3.8, candidates: [], holdings: [], stats: { trades: 26, winRate: 80.8, averagePercent: 7.8 } };
    const withRebound = (rebound: Partial<PlanRebound>, isUp = false) =>
      render({ ...plan, market: { ...plan.market, isUp }, holdings: [], candidates: [], rebound: { ...quiet, ...rebound } });

    it('平常只寫一行大盤跌多少、還沒啟動', () => {
      const text = withRebound({});
      expect(text).toContain('先不買新股');
      expect(text).toContain('0050近10個交易日-3.8%，跌超過8%才啟動急跌反彈單，現在沒有。');
      expect(text).toContain('不用動作');
      expect(text).not.toContain('買進那天算第1天');
    });

    it('啟動時列出要買的、抱幾天，以及風險', () => {
      const text = withRebound({ isActive: true, marketChangePercent: -9.2, candidates: [loser('6000', '跌最深', 'BUY'), loser('6001', '第四名', 'WAIT')] });
      expect(text).toContain('大盤急跌，只買反彈單');
      expect(text).toContain('開盤買進跌最深6000反彈單，參考價70，投入總資金的5%，抱5天就賣');
      expect(text).toContain('最多3檔，每檔總資金的5%');
      expect(text).toContain('買進那天算第1天，第5天收盤後，隔天開盤就賣');
      expect(text).toContain('做過26筆，平均+7.8%、勝率81%');
      expect(text).toContain('第四名6001-28.5%70先等');
      expect(text).not.toContain('不用動作。');
    });

    it('抱滿 5 天的列在要賣的；還沒滿的寫第幾天，不用動作', () => {
      const leaving = withRebound({ holdings: [held('抱滿的', 5)] });
      expect(leaving).toContain('開盤賣出抱滿的5000反彈單，抱滿5天了，賺賠都賣；今天收盤66');
      expect(leaving).toContain('明天開盤賣');
      TestBed.resetTestingModule();
      const second = withRebound({ holdings: [held('剛買的', 2)] });
      expect(second).toContain('抱第2/5天');
      expect(second).toContain('不用動作');
      expect(second).toContain('另有反彈單1檔');
    });

    it('大盤還在季線上也可能啟動；沒有股票跌夠深就寫不用買', () => {
      const text = withRebound({ isActive: true, marketChangePercent: -8.4 }, true);
      expect(text).toContain('可以買新股，另外有急跌反彈單');
      expect(text).toContain('沒有股票5天跌超過20%，今天不用買');
    });

    it('舊資料沒有這個欄位，畫面照常顯示', () => {
      const text = render(plan);
      expect(text).toContain('可以買新股');
      expect(text).not.toContain('急跌反彈單，現在沒有');
    });
  });

  it('大盤在季線下：寫第幾天、滿 10 天會做什麼；滿 10 天還賠錢的列在要賣的', () => {
    const below = (belowDays: number, holdings: PlanHolding[]) =>
      render({ ...plan, market: { ...plan.market, isUp: false, belowDays }, holdings, candidates: [] });
    const waiting = below(4, [holding('還在賠的', null)]);
    expect(waiting).toContain('已經連續4個交易日在季線下。滿10天那天，還在賠錢的會賣掉。');
    TestBed.resetTestingModule();
    const selling = below(10, [holding('還在賠的', 'MARKET')]);
    expect(selling).toContain('開盤賣出還在賠的1000大盤在季線下滿10天，這檔還在賠錢（-12.7%），不等了；今天收盤88');
    expect(selling).toContain('已經連續10個交易日在季線下。手上的股票');
    expect(selling).not.toContain('續抱，不用動作');
  });

  it('說明建議資金怎麼算，並用排名第一的股票示範', () => {
    const first = (volatility: number, weightPercent: number) =>
      render({ ...plan, candidates: [{ ...candidate('2000', '示範股', 'BUY'), volatility, weightPercent }] });
    const text = first(4, 6.3);
    expect(text).toContain('一份＝總資金÷12檔＝8.3%');
    expect(text).toContain('最少0.4份（3.3%），最多1.5份（12.5%）');
    expect(text).toContain('例如示範股：3÷4＝0.75份，所以是總資金的6.3%');
    TestBed.resetTestingModule();
    expect(first(1.5, 12.5)).toContain('3÷1.5＝2.00份，超過上限，改成1.5份，所以是總資金的12.5%');
    TestBed.resetTestingModule();
    expect(first(10, 3.3)).toContain('3÷10＝0.30份，低於下限，改成0.4份，所以是總資金的3.3%');
  });

  it('模擬持股列出三個價格區間要做的事，並標出現在在哪一格', () => {
    const profit: PlanHolding = { ...holding('賺錢的', null), code: '1001', lastPrice: 220, highPrice: 220, stopPrice: 187, stopBasis: 'TRAILING', stopReturnPercent: 85.3 };
    const small: PlanHolding = { ...holding('剛買的', null), code: '1002', lastPrice: 100 };
    const paid: PlanHolding = { ...small, code: '1003', name: '配過息的', stopPrice: 85 };
    const text = render({ ...plan, holdings: [holding('要賣的', 'STOP'), profit, small, paid] });
    expect(text).toContain('收盤跌破90等收紅再賣·停損約-11%等到了，下個交易日開盤賣');
    expect(text).toContain('收盤跌破187等收紅再賣·停利約+85%＝最高收盤價220×0.85187～220續抱，不用動作現在在這裡，離出場價還有15%');
    expect(text).toContain('收盤超過220（創新高）續抱，出場價提高');
    expect(text).toContain('＝買進價100×0.990～104');
    expect(text).toContain('＝買進價100×0.9，已扣掉配息85～104');
  });

  it('籌碼狀態：列出判斷條件、用到哪一週，排名和持股都標示', () => {
    const text = render({
      ...plan,
      chipDate: '2026/01/02',
      holdings: [{ ...holding('強的', null), chip: chip('STRONG', 18) }],
      candidates: [{ ...candidate('2000', '弱的', 'WAIT'), chip: { ...chip('WEAK', 10), flowPercent: -5, marginPercent: null } }],
    });
    expect(text).toContain('用到2026/01/02那週，每週更新一次');
    expect(text).toContain('偏強法人買超超過3%，或融資使用率低於4%18%才賣1.3倍');
    expect(text).toContain('偏弱法人賣超超過3%，或融資使用率超過20%（有一項就算）10%就賣1倍');
    expect(text).toContain('偏強法人+4.3%、融資2.1%');
    expect(text).toContain('偏弱法人-5%先等');
  });

  it('籌碼太久沒更新時提醒先照普通處理', () => {
    expect(render({ ...plan, chipDate: '2025/12/12' })).toContain('籌碼資料超過兩週沒更新');
    TestBed.resetTestingModule();
    expect(render({ ...plan, chipDate: '2026/01/02' })).not.toContain('籌碼資料超過兩週沒更新');
  });

  it('出場價照籌碼狀態算；之前提高過的寫只升不降', () => {
    const strong: PlanHolding = { ...holding('強的', null), lastPrice: 190, highPrice: 200, stopPrice: 164, stopBasis: 'TRAILING', chip: chip('STRONG', 18) };
    const kept: PlanHolding = { ...holding('提高過', null), code: '1001', lastPrice: 190, highPrice: 200, stopPrice: 180, stopBasis: 'KEPT', chip: chip('NORMAL', 15) };
    const text = render({ ...plan, holdings: [strong, kept] });
    expect(text).toContain('＝最高收盤價200×0.82');
    expect(text).toContain('新出場價＝新高×0.82');
    expect(text).toContain('＝之前提高到這裡，只升不降');
    expect(text).toContain('新出場價＝新高×0.85，比現在高才換');
  });

  it('籌碼偏強的股票，示範建議資金時要多乘 1.3', () => {
    const text = render({ ...plan, candidates: [{ ...candidate('2000', '強的', 'BUY'), volatility: 4, weightPercent: 8.1, chip: chip('STRONG', 18) }] });
    expect(text).toContain('例如強的：3÷4＝0.75份，籌碼偏強再乘1.3，所以是總資金的8.1%');
  });

  it('資料過期時最上面警告不要照著做，剛更新就不提醒', () => {
    jasmine.clock().install();
    try {
      jasmine.clock().mockDate(new Date('2026-01-06T20:00:00+08:00'));
      expect(render(plan)).toContain('資料只到2026/01/05，2026/01/06的還沒更新，或那天臨時休市（例如颱風）。確認後再照著做。');
      TestBed.resetTestingModule();
      jasmine.clock().mockDate(new Date('2026-01-05T20:00:00+08:00'));
      expect(render(plan)).not.toContain('還沒更新');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('現金不夠時，寫出實際能投入的比例', () => {
    const text = render({ ...plan, candidates: [{ ...candidate('2000', '錢不夠的', 'BUY'), buyPercent: 4.1 }] });
    expect(text).toContain('參考價50，投入總資金的4.1%（現金不夠，原本建議8.3%）');
    TestBed.resetTestingModule();
    expect(render(plan)).not.toContain('現金不夠');
  });

  it('處置中的股票提醒跳過；單一股票占太多時標示', () => {
    const text = render({
      ...plan,
      holdings: [{ ...holding('太多的', null), weightPercent: 26 }],
      candidates: [{ ...candidate('2000', '處置的', 'BUY'), restrictedUntil: '2026/01/12' }],
    });
    expect(text).toContain('處置中到2026/01/12，很難買到。跳過，改買排名下一檔');
    expect(text).toContain('26.0%占太多');
  });

  it('列出每條規則拿掉會差多少，差最多的在最上面', () => {
    const text = render(plan);
    expect(text).toContain('挑波動小的（改成隨機挑）少2.6%多4.6%看大盤季線（季線下也買）少2.1%多9.3%等收紅再賣少1.6%多1.7%');
    expect(text).toContain('籌碼偏強放寬停利、多買一點少1.0%少0.5%');
    expect(text).toContain('急跌反彈單少1.1%少0.1%');
  });

  it('列出下單晚了、忍不住自己改會差多少', () => {
    const text = render(plan);
    expect(text).toContain('買單晚1天少0.1%少0.2%');
    expect(text).toContain('賣單拖到收盤才賣少1.8%多1.7%買單、賣單都晚1天少0.7%多0.9%');
    expect(text).toContain('漲20%就先賣少5.4%少0.3%');
    expect(text).toContain('跌破出場價不賣，再看10天少2.1%多4.4%');
  });

  it('規則定案後的成績另外列出；第一天還沒有資料', () => {
    expect(render(plan)).toContain('規則定案後的成績2026/12/23起下個交易日開始累計');
    TestBed.resetTestingModule();
    const text = render({ ...plan, live: { days: 12, percent: 3.4, marketPercent: -1.2 } });
    expect(text).toContain('操作單+3.4%，同期0050-1.2%（12個交易日）');
  });

  it('資料格式不對時顯示讀不到', () => {
    expect(render({})).toContain('讀不到操作單資料');
  });
});
