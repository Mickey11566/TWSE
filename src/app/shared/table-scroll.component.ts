import { afterNextRender, Component, computed, DestroyRef, ElementRef, inject, input, signal, viewChild, ChangeDetectionStrategy } from '@angular/core';

/** 放寬表格的框：螢幕太窄放不下時，上面多一行字提醒可以左右滑，才不會以為右邊沒有東西了 */
@Component({
  selector: 'app-table-scroll',
  standalone: true,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (isCut()) { <p class="px-3 py-1.5 text-2xs font-bold text-[#8f2d1e]">{{ hint() }}</p> }
    <div #box class="overflow-auto" [class]="boxClass()"><ng-content /></div>
  `,
})
export class TableScrollComponent {
  /** 要滑過去才看得到的欄位名稱；沒給就只說可以左右滑 */
  columns = input<string[]>([]);
  /** 外框要加的樣式，例如限制高度 */
  boxClass = input('');

  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  /** 表格比外框寬，有欄位看不到 */
  readonly isCut = signal(false);
  readonly hint = computed(() => `← 左右滑動表格 →${this.columns().length ? `　右邊還有：${this.columns().join('、')}` : ''}`);

  constructor() {
    const watcher = new ResizeObserver(() => {
      const { scrollWidth, clientWidth } = this.box().nativeElement;
      this.isCut.set(scrollWidth > clientWidth + 8);
    });
    // 外框（轉螢幕方向）和表格（資料載入後變寬）都要看
    afterNextRender(() => {
      const box = this.box().nativeElement;
      watcher.observe(box);
      if (box.firstElementChild) watcher.observe(box.firstElementChild);
    });
    inject(DestroyRef).onDestroy(() => watcher.disconnect());
  }
}
