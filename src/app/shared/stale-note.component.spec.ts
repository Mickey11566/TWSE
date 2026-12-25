import { TestBed } from '@angular/core/testing';
import { StaleNoteComponent } from './stale-note.component';

describe('StaleNoteComponent', () => {
  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  const at = (time: string) => jasmine.clock().mockDate(new Date(`${time}:00+08:00`));
  function render(date: string) {
    TestBed.resetTestingModule();
    const fixture = TestBed.createComponent(StaleNoteComponent);
    fixture.componentRef.setInput('date', date);
    const text = () => {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).textContent!.trim();
    };
    return text;
  }

  it('沒更新才提醒；國定假日、白天還沒到更新時間、還沒載入都不提醒', () => {
    at('2026-12-25T21:00');
    expect(render('2026-12-24')()).toBe('');
    expect(render('')()).toBe('');
    at('2026-12-28T14:00');
    expect(render('2026-12-24')()).toBe('');
    at('2026-12-28T20:00');
    expect(render('2026-12-24')()).toContain('資料只到 2026/12/24，2026/12/28 的還沒更新');
    expect(render('2026/12/28')()).toBe('');
  });

  it('網頁一直開著，切回來時重新判斷', () => {
    at('2026-12-28T08:00');
    const text = render('2026-12-24');
    expect(text()).toBe('');
    at('2026-12-28T20:00');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(text()).toContain('2026/12/28 的還沒更新');
  });
});
