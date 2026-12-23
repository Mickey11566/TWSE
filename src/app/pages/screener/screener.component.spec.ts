import { TestBed } from '@angular/core/testing';
import { ScreenerComponent } from './screener.component';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideRouter } from '@angular/router';

describe('ScreenerComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ScreenerComponent],
      providers: [provideHttpClient(withXhr()), provideRouter([])]
    }).compileComponents();
  });

  it('should create the screener page', () => {
    const fixture = TestBed.createComponent(ScreenerComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('每日更新沒跟上時提醒；剛用即時股價重算過就不提醒', () => {
    const app = TestBed.createComponent(ScreenerComponent).componentInstance;
    expect(app.staleNote()).toBe('');
    app.dailyDataDate.set('2020/01/02');
    expect(app.staleNote()).toContain('資料只到 2020/01/02');
    app.tradesRecalculatedAt.set('12/24 10:00');
    expect(app.staleNote()).toBe('');
  });
});
