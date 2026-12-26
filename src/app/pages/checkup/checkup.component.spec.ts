import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CheckupComponent } from './checkup.component';
import { CheckupService } from '../../@service/checkup.service';
import { StockInfoService } from '../../@service/stock-info.service';
import type { CheckupInput, CheckupResult, CheckupVerdict } from '../../models/checkup.model';

const STORAGE_KEY = 'stockie_checkup_v1';
const stocks = new Map([
  ['1519', { code: '1519', name: '華城', market: 'TWSE' }],
  ['2603', { code: '2603', name: '長榮', market: 'TWSE' }],
  ['5274', { code: '5274', name: '信驊', market: 'TPEX' }],
]);
const today = new Date().toLocaleDateString('sv-SE').replaceAll('-', '/');

const result = (more: Partial<CheckupResult> = {}): CheckupResult => ({
  dataDate: today, entryDate: '2026/08/04', isDateGuessed: false, verdict: 'HOLD', exitReason: null, signalDate: null, missedDate: null, isMissedLate: false, waitedDays: 0, breachDate: null, breachPrice: null, shareChange: null, worseDate: null, priceNow: 100,
  lastPrice: 120, highPrice: 130, lossPrice: 90, stopPrice: 110.5, stopBasis: 'TRAILING', bufferPercent: 7.9,
  profit: { amount: 19_327, percent: 19.3 }, hasDividend: false, stopProfit: { amount: 9_869, percent: 9.9 },
  chip: { state: 'NORMAL', flowPercent: 1.2, marginPercent: 8, trailingPercent: 15 }, hasChipData: true, hasRevenueData: true, warnings: [], belowDays: 0,
  stopIfWarned: 117, stopIfWeak: 117, recent: [{ date: '2026/12/23', close: 120, stopPrice: 110.5, verdict: 'HOLD' }], notes: [], ...more,
});
const holding = (code: string, name: string): CheckupInput => ({ code, name, market: 'TWSE', price: 100, shares: 1000, date: null });

describe('CheckupComponent', () => {
  let fixture: ComponentFixture<CheckupComponent>;
  let checked: CheckupInput[];
  /** 每檔要回傳什麼結果；沒指定的是續抱 */
  let outcomes: Record<string, CheckupResult | string>;

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEY);
    checked = [];
    outcomes = {};
    TestBed.configureTestingModule({
      imports: [CheckupComponent],
      providers: [
        provideRouter([]),
        { provide: StockInfoService, useValue: { stocks$: of(stocks) } },
        { provide: CheckupService, useValue: { check: async (input: CheckupInput) => (checked.push(input), outcomes[input.code] ?? result()) } },
      ],
    });
  });
  afterEach(() => localStorage.removeItem(STORAGE_KEY));

  const element = () => fixture.nativeElement as HTMLElement;
  const text = (selector = 'main') => [...element().querySelectorAll(selector)].map((e) => e.textContent!.replace(/\s+/g, '')).join('｜');
  async function render(saved: CheckupInput[] = []): Promise<void> {
    if (saved.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    fixture = TestBed.createComponent(CheckupComponent);
    await settle();
  }
  /** 等資料和畫面都更新完；ngModel 會晚一步才把值寫進輸入框，所以做兩次 */
  async function settle(): Promise<void> {
    for (let i = 0; i < 2; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  }
  /** 只有一檔庫存，指定健檢結果 */
  async function renderResult(more: Partial<CheckupResult>, input: Partial<CheckupInput> = {}): Promise<string> {
    outcomes['1519'] = result(more);
    await render([{ ...holding('1519', '華城'), ...input }]);
    return text('article');
  }
  async function fill(values: Record<string, string>): Promise<void> {
    for (const [name, value] of Object.entries(values)) {
      const field = element().querySelector<HTMLInputElement>(`#checkup-${name}`)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges(); // 瀏覽器裡每打一個字，畫面都會更新
    }
    element().querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle();
  }

  it('輸入均價和庫存股數後開始健檢，記在瀏覽器裡，表單清空', async () => {
    await render();
    expect(text()).toContain('還沒有資料');
    await fill({ stock: '1519 華城', price: '100', shares: '1000', date: '2026-08-04' });
    const input = { code: '1519', name: '華城', market: 'TWSE', price: 100, shares: 1000, date: '2026/08/04' };
    expect(checked).toEqual([input]);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual([input]);
    expect(text('article')).toContain('華城1519均價100×1,000股·2026/08/04買');
    expect(element().querySelector<HTMLInputElement>('#checkup-stock')!.value).toBe('');
  });

  it('沒填好就說是哪一格，不送出；改了那一格提醒就消失', async () => {
    await render();
    await fill({ stock: '0050', price: '-1', shares: '1.5' });
    expect(text('.checkup-error')).toContain('ETF不適用');
    expect(text('.checkup-error')).toContain('請輸入均價');
    expect(text('.checkup-error')).toContain('1張是1000股');
    expect(checked).toEqual([]);
    await fill({ stock: '長榮', price: '260', shares: '2000', date: '2999-01-01' });
    expect(text('.checkup-error')).toContain('日期不能晚於今天');
    await fill({ date: '' });
    expect(checked[0]).toEqual({ code: '2603', name: '長榮', market: 'TWSE', price: 260, shares: 2000, date: null });
  });

  it('打開網頁就用最新資料重新檢查；該賣的排最前面，並統計各有幾檔', async () => {
    outcomes = { 2603: result({ verdict: 'SELL', exitReason: 'STOP', profit: { amount: -5000, percent: -5 } }), 5274: '抓不到這檔的股價' };
    await render([holding('5274', '信驊'), holding('1519', '華城'), holding('2603', '長榮')]);
    expect(checked.length).toBe(3);
    expect([...element().querySelectorAll('article')].map((e) => e.id)).toEqual(['checkup-2603', 'checkup-1519', 'checkup-5274']);
    expect(text('section[aria-label=健檢總結]')).toContain('已檢查2檔：續抱1、等收紅0、該賣1。該賣的排在最上面。帳面合計+14,327元');
    expect(text('#checkup-5274')).toContain('抓不到這檔的股價');
  });

  it('按重新檢查會再抓一次；修改會帶回表單，同一檔再送出就換掉舊的；移除就不再記', async () => {
    await render([holding('1519', '華城')]);
    outcomes['1519'] = result({ verdict: 'WAIT', exitReason: 'TRAILING', lastPrice: 105, waitedDays: 2 });
    const click = async (label: string) => {
      [...element().querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!.click();
      await settle();
    };
    await click('用最新資料重新檢查');
    expect(text('article')).toContain('準備賣，等收紅');
    await click('修改');
    expect(element().querySelector<HTMLInputElement>('#checkup-stock')!.value).toBe('1519 華城');
    await fill({ price: '98.5' });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).map((i: CheckupInput) => i.price)).toEqual([98.5]);
    await click('移除');
    expect([text('article'), localStorage.getItem(STORAGE_KEY)]).toEqual(['', '[]']);
  });

  it('續抱：說明離出場價多遠、五項檢查、什麼情況結論會變', async () => {
    const card = await renderResult({ warnings: [{ type: 'FAR', percent: 61 }], belowDays: 3, chip: { state: 'WEAK', flowPercent: -4, marginPercent: 8, trailingPercent: 10 } });
    expect(card).toContain('續抱收盤120，在出場價110.5上面，還有7.9%的空間');
    expect(card).toContain('沒事停損：比均價低10%是90，收盤120，還在上面');
    expect(card).toContain('沒事停利：買進後最高收盤130，現在回落7.7%；回落10%就準備賣');
    expect(card).toContain('留意籌碼：偏弱（法人-4%、融資8%）');
    expect(card).toContain('留意警訊：比季線高61%，停利已經縮緊5%');
    expect(card).toContain('留意大盤：0050連續3個交易日在季線下，滿10天那天還在賠就要賣');
    expect(card).toContain('收盤跌到110.5（再跌7.9%）：準備賣，等收紅');
    expect(card).toContain('出現警訊（營收轉弱、漲太多、爆量）：出場價提高到117');
    expect(card).toContain('收盤超過130（創新高）：出場價跟著提高');
    expect(card).toContain('12/23120110.5續抱');
    expect(card).toContain('如果跌到出場價才賣約+9,869元+9.9%');
  });

  const reasonOf = async (verdict: CheckupVerdict, more: Partial<CheckupResult>) => renderResult({ verdict, lastPrice: 88, stopPrice: 90, stopBasis: 'STOP', ...more });
  it('等收紅：說的是哪天跌到出場價；收盤漲回上面時，不會寫成「還在下面」或「沒事」', async () => {
    const waiting = { verdict: 'WAIT', exitReason: 'STOP', stopBasis: 'STOP', lossPrice: 3510, stopPrice: 3510, highPrice: 3900, priceNow: 3900, breachDate: '2026/12/23', breachPrice: 3510 } as const;
    const back = await renderResult({ ...waiting, waitedDays: 1, lastPrice: 3515 }, { price: 3900 });
    expect(back).toContain('2026/12/23收盤跌到出場價3,510，在等收紅再賣：等了1天，最多5天。最新收盤3,515回到出場價上面，但還沒收紅，照規則一樣要賣');
    expect(back).toContain('出場停損：比均價低10%是3,510，2026/12/23碰到過；最新收盤3,515回到上面了');
    expect(back).not.toContain('已經跌破出場價');
    const first = await renderResult({ ...waiting, waitedDays: 0, lastPrice: 3505 }, { price: 3900 });
    expect(first).toContain('收盤3,505，跌到出場價3,510。先等收紅再賣，最多等5天');
    expect(first).toContain('出場停損：比均價低10%是3,510，收盤3,505，已經碰到');
  });

  it('出場價今天才提高、比收盤還高：不寫成「在出場價上面，還有負幾 %」', async () => {
    const card = await renderResult({ lastPrice: 48.8, highPrice: 55.5, lossPrice: 40, stopPrice: 50, bufferPercent: -2.5, chip: { state: 'WEAK', flowPercent: -4, marginPercent: 8, trailingPercent: 10 } });
    expect(card).toContain('續抱今天出現警訊或籌碼轉弱，出場價剛提高到50，比收盤48.8高。今天先不動作；下個交易日收盤沒有漲回50上面，就開始等收紅再賣');
    expect(card).toContain('今天剛提高，比收盤高');
    expect(card).toContain('留意停利');
    expect(card).toContain('下個交易日收盤還在50以下：準備賣，等收紅');
    expect(card).not.toContain('-2.5%');
  });

  it('配股過：寫出怎麼換算，判斷錯了可以按一下改；改過的記在瀏覽器裡', async () => {
    const shareChange = { date: '2026/09/02', count: 3, refund: 0, basis: 'BEFORE', price: 2058.33, shares: 3000 } as const;
    const card = await renderResult({ shareChange, priceNow: 2058.33, lossPrice: 1852.5, lastPrice: 2100, highPrice: 2200, stopPrice: 1870 }, { price: 6175 });
    expect(card).toContain('2026/09/02配股、減資或分割過，買進時的1股是現在的3股。你輸入的6,175元、1,000股是原本的數字，已經換算成約2,058.33元、3,000股來算。');
    expect(card).not.toContain('已經扣掉配息');
    outcomes['1519'] = result({ shareChange: { ...shareChange, basis: 'AFTER', price: 6175, shares: 1000 } });
    [...element().querySelectorAll('button')].find((b) => b.textContent!.includes('券商已經換算過了'))!.click();
    await settle();
    expect(checked.at(-1)!.basis).toEqual({ kind: 'AFTER', date: '2026/09/02' });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)[0].basis).toEqual({ kind: 'AFTER', date: '2026/09/02' });
    expect(text('article')).toContain('看起來已經是換算過的，直接拿來算。這是原本的數字，幫我換算');
  });

  it('沒填日期、更早買的話結論會更糟：在結論下面就說', async () => {
    const card = await renderResult({ isDateGuessed: true, entryDate: '2026/12/24', worseDate: { date: '2026/05/11', verdict: 'OVERDUE' } });
    expect(card).toContain('沒填日期，先當作2026/12/24買的。如果是更早買的（例如2026/05/11），結論會變成「早就該賣，下個交易日開盤賣」，請按「修改」填上第一次買進的日期。');
  });

  it('大盤弱的賣出訊號過了期限：說是過期，不說狀況變了', async () => {
    expect(await renderResult({ missedDate: '2026/11/11', isMissedLate: true })).toContain('2026/11/11也出現過賣出訊號，是大盤弱那一條。過了10個交易日還沒賣，就改照出場價處理。');
    expect(await renderResult({ missedDate: '2026/11/11' })).toContain('之後情況變了');
  });

  it('等到收紅、收盤已經回到出場價上面的：說規則是照賣，不寫「漲回就續抱」', async () => {
    const card = await renderResult({ verdict: 'SELL', exitReason: 'TRAILING', signalDate: today, breachDate: '2026/12/22', breachPrice: 110.5, lastPrice: 115 });
    expect(card).toContain('規則是照賣。沒賣的話，下個交易日收盤還在110.5上面，就重新算續抱');
    expect(card).toContain('出場停利');
  });

  it('上櫃轉上市的，換成現在的市場再抓', async () => {
    await render([{ ...holding('5274', '信驊'), market: 'TWSE' }]);
    expect(checked[0].market).toBe('TPEX');
  });

  it('停損價比較高、但回落也超過了：停利那一項不能寫沒事', async () => {
    const card = await renderResult({ verdict: 'OVERDUE', exitReason: 'STOP', stopBasis: 'STOP', signalDate: '2026/11/17', breachDate: '2026/11/16', breachPrice: 7.2, lastPrice: 5.5, highPrice: 8, lossPrice: 7.2, stopPrice: 7.2 }, { price: 8 });
    expect(card).toContain('出場停利：買進後最高收盤8，現在回落31.3%；回落15%就準備賣；停損價比較高，先看停損');
    const calm = await renderResult({ stopBasis: 'STOP', lastPrice: 98, highPrice: 101, stopPrice: 90 });
    expect(calm).toContain('沒事停利：買進後最高收盤101，現在回落3.0%；回落15%就準備賣；停損價比較高，先看停損');
  });

  it('該賣：寫出是停損、停利還是大盤弱', async () => {
    const card = await reasonOf('SELL', { exitReason: 'STOP', signalDate: today });
    expect(card).toContain('下個交易日開盤賣比均價低10%以上，也等到收紅或等滿天數了');
    expect(card).toContain('出場停損：比均價低10%是90，收盤88，已經碰到');
    expect(card).toContain('收盤漲回90以上：重新算續抱');
    expect(card).not.toContain('如果跌到出場價才賣'); // 已經跌破，賣不到出場價
  });

  it('早就該賣：寫出哪一天就該賣了；大盤弱的說明不一樣', async () => {
    expect(await reasonOf('OVERDUE', { exitReason: 'TRAILING', signalDate: '2026/11/04', stopBasis: 'TRAILING', highPrice: 130, stopPrice: 110.5 })).toContain(
      '早就該賣，下個交易日開盤賣從最高收盤價130回落太多，跌到出場價110.5。2026/11/04收盤後就該賣了，到現在還在出場價110.5下面',
    );
  });

  it('大盤弱漏賣的：說明為什麼還是該賣、什麼時候不算', async () => {
    const card = await renderResult({ verdict: 'OVERDUE', exitReason: 'MARKET', signalDate: '2026/11/11', lastPrice: 95, stopPrice: 90, stopBasis: 'STOP', belowDays: 14 });
    expect(card).toContain('大盤在季線下滿10天，這檔還在賠錢。2026/11/11收盤後就該賣了，現在還在賠，大盤也還沒站回季線');
    expect(card).toContain('出場大盤：0050連續14個交易日在季線下');
    expect(card).toContain('這檔漲回均價以上，或0050站回季線：重新算續抱');
  });

  it('讀不到籌碼、大盤：標「沒資料」，不當成沒事', async () => {
    const card = await renderResult({ hasChipData: false, belowDays: null, stopIfWeak: 117 });
    expect(card).toContain('沒資料籌碼：讀不到籌碼資料，當作普通');
    expect(card).toContain('沒資料大盤：讀不到大盤資料');
    expect(card).not.toContain('籌碼轉成偏弱');
  });

  it('很接近出場價時，提醒隔天再看一次；檢查途中出錯也會說明，不會一直卡在檢查中', async () => {
    expect(await renderResult({ bufferPercent: 1.3 })).toContain('還有1.3%的空間。很接近了，下個交易日收盤後再看一次');
    TestBed.inject(CheckupService).check = () => Promise.reject(new Error('格式不對'));
    await fixture.componentInstance.recheckAll();
    await settle();
    expect(text('article')).toContain('檢查時發生問題，請稍後再試');
  });

  it('資料太舊時提醒先不要照做', async () => {
    expect(await renderResult({ dataDate: '2020/01/02' })).toContain('資料只到2020/01/02');
  });

  it('寫出下個交易日是哪天', async () => {
    expect(await renderResult({ dataDate: '2026/12/24' })).toContain('用2026/12/24的收盤價算，下個交易日是12/28（一）');
  });

  it('判斷基準：每一項都有「怎麼判斷」和「為什麼」，也說明準不準、不適合用在哪', async () => {
    await render();
    const guide = text('app-checkup-guide');
    for (const title of ['停損', '停利', '籌碼', '警訊', '大盤', '等收紅再賣', '該賣沒賣']) expect(guide).toContain(`${title}怎麼判斷：`);
    expect(guide.match(/為什麼：/g)!.length).toBe(7);
    for (const part of ['結論會跟著市場變', '為什麼沒有看均線、KD、MACD', '準不準', '不適合用在', '不是投資建議']) expect(guide).toContain(part);
  });

  it('瀏覽器裡存的資料壞掉時，當作沒有', async () => {
    localStorage.setItem(STORAGE_KEY, '{"壞掉');
    await render();
    expect(text()).toContain('還沒有資料');
  });
});
