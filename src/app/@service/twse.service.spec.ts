import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { TwseService } from './twse.service';

it('大盤：取最後一天，並換成看得懂的日期', async () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
  const result = firstValueFrom(TestBed.inject(TwseService).getMarketOverview());
  const row = (Date: string, TAIEX: string, Change: string) => ({ Date, TAIEX, Change, TradeValue: '732987265306' });
  TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('FMTQIK')).flush([row('1151222', '38667.49', '10'), row('1151223', '37271.13', '-1396.36')]);
  expect(await result).toEqual({ index: 37271.13, change: -1396.36, changePercent: -3.61, turnover: 7330, date: '2026/12/23' });
});
