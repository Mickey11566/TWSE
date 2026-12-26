import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { freshnessNote } from '../@service/data-freshness';

/** 資料沒跟上時的紅色提醒；已經是最新的就不顯示。網頁放到隔天再打開會重新判斷 */
@Component({
  selector: 'app-stale-note',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block empty:hidden', '(document:visibilitychange)': 'refresh()' },
  template: `
    @if (text(); as t) {
      <p role="status" class="w-full rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-800">{{ t }}</p>
    }
  `,
})
export class StaleNoteComponent {
  /** 資料日期，YYYY/MM/DD 或 YYYY-MM-DD；空的代表還沒載入 */
  readonly date = input.required<string>();
  /** 資料沒更新時要怎麼辦；AI 頁不是給人照著買賣的，寫法不同 */
  readonly advice = input('確認後再照著做。');

  private readonly now = signal(new Date());
  protected readonly text = computed(() => {
    const date = this.date().replaceAll('-', '/');
    const note = date ? freshnessNote(date, this.now(), undefined, this.advice()) : null;
    return note?.isWarning ? note.text : '';
  });

  protected refresh(): void {
    this.now.set(new Date());
  }
}
