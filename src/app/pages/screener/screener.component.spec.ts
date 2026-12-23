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
});
