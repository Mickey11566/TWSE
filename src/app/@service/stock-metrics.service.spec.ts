import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { StockMetricsService } from './stock-metrics.service';

/** 證交所實際的 19 個欄位 */
const FIELDS = ['證券代號', '證券名稱', '外陸資買進股數(不含外資自營商)', '外陸資賣出股數(不含外資自營商)', '外陸資買賣超股數(不含外資自營商)', '外資自營商買進股數', '外資自營商賣出股數', '外資自營商買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數(自行買賣)', '自營商賣出股數(自行買賣)', '自營商買賣超股數(自行買賣)', '自營商買進股數(避險)', '自營商賣出股數(避險)', '自營商買賣超股數(避險)', '三大法人買賣超股數'];
const ROW = ['2330', '台積電', '0', '0', '-3,041,000', '0', '0', '0', '0', '0', '-61,726', '63,000', '0', '0', '40,000', '0', '0', '23,000', '-3,039,726'];

it('EPS 是今年累計到那一季的', async () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
  const result = firstValueFrom(TestBed.inject(StockMetricsService).getCumulativeEps());
  TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('t187ap14_L')).flush([{ 年度: '115', 季別: '3', 公司代號: '2330', '基本每股盈餘(元)': '78.75' }, { 年度: '115', 季別: '3', 公司代號: '9999', '基本每股盈餘(元)': '' }]);
  expect(await result).toEqual(new Map([['2330', { year: 2026, quarter: 3, value: 78.75 }]]));
});

describe('StockMetricsService - 法人日報', () => {
  async function load(note: string, rows = [ROW]) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const result = firstValueFrom(TestBed.inject(StockMetricsService).getLatestInstitutionalData());
    TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('/fund/T86')).flush({ stat: 'OK', fields: FIELDS, data: rows, notes: ['投信表示本國投資信託基金。', note] });
    return (await result)!;
  }

  it('自營商讀的是自營商合計，不是外資自營商', async () => {
    const { byCode } = await load('本統計資訊含一般、零股、盤後定價、鉅額，不含拍賣、標購。');
    expect(byCode.get('2330')).toEqual({ foreignNetShares: -3041000, trustNetShares: -61726, dealerNetShares: 63000, totalNetShares: -3039726 });
  });

  it('數字跑到隔壁欄的那一列不用，其他檔照常', async () => {
    const shifted = ['2317', '鴻海', ...ROW.slice(3), '0']; // 少一格，後面的全部往前移
    const { byCode } = await load('本統計資訊含一般、零股、盤後定價、鉅額，不含拍賣、標購。', [ROW, shifted]);
    expect([...byCode.keys()]).toEqual(['2330']);
  });

  it('從說明分辨初版和最終版', async () => {
    expect((await load('本統計資訊含一般、零股、盤後定價、鉅額，不含拍賣、標購。')).isPreliminary).toBe(false);
    expect((await load('本統計資訊含一般、零股、盤後定價，不含鉅額、拍賣、標購。')).isPreliminary).toBe(true);
  });

  it('證交所回了別天的報表就不用，往前一天找', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    const result = firstValueFrom(TestBed.inject(StockMetricsService).getLatestInstitutionalData());
    const reply = (titleOf: (date: string) => string) => {
      const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('/fund/T86'));
      const date = req.request.params.get('date')!;
      req.flush({ stat: 'OK', title: titleOf(date), fields: FIELDS, data: [ROW] });
      return date;
    };
    reply(() => '103年12月18日 三大法人買賣超日報');
    const date = reply((d) => `${Number(d.slice(0, 4)) - 1911}年${d.slice(4, 6)}月${d.slice(6)}日 三大法人買賣超日報`);
    expect((await result)!.date.replaceAll('-', '')).toBe(date);
  });

  it('連假直接跳到最後一個交易日，春節最後一天也找得到', () => {
    const firstAsked = (time: string) => {
      jasmine.clock().mockDate(new Date(`${time}+08:00`));
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
      TestBed.inject(StockMetricsService).getLatestInstitutionalData().subscribe();
      return TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('/fund/T86')).request.params.get('date');
    };
    jasmine.clock().install();
    try {
      expect(firstAsked('2026-12-27T21:00:00')).toBe('20261224');
      expect(firstAsked('2027-02-10T21:00:00')).toBe('20270201');
      expect(firstAsked('2026-12-28T08:00:00')).toBe('20261228'); // 交易日先問當天的，還沒公布再往前
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
