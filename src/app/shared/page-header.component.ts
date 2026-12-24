import { Component, input, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

/**
 * 各畫面共用的標題列；日期等額外資訊用內容投影放在標題旁。
 * 切換按鈕固定在最右邊（窄螢幕在最上面），旁邊不放會變寬的東西，連續切換時才不用移動滑鼠
 */
@Component({
  selector: 'app-page-header',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  host: { class: 'block sm:sticky sm:top-0 sm:z-20' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <header class="border-b border-[#e8dedd] bg-white px-4 sm:px-6 py-4 shadow-xs">
      <div class="mx-auto flex max-w-7xl flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <nav class="flex overflow-x-auto rounded-lg border border-[#e4d8d6] bg-[#f5efee] p-1 text-xs sm:self-start lg:order-last lg:shrink-0 lg:self-auto" aria-label="主要畫面">
          @for (link of links; track link.path) {
            <a
              [routerLink]="link.path"
              routerLinkActive="bg-[#4a1c1c] text-white"
              #active="routerLinkActive"
              [routerLinkActiveOptions]="{ exact: link.path === '/' }"
              ariaCurrentWhenActive="page"
              [class.text-muted]="!active.isActive"
              class="tap flex-auto whitespace-nowrap rounded-md px-1 py-1.5 text-center font-bold transition-colors sm:px-3"
            ><span class="sm:hidden">{{ link.short }}</span><span class="hidden sm:inline">{{ link.label }}</span></a>
          }
        </nav>
        <div>
          <div class="flex min-h-7.5 flex-wrap items-center gap-2.5">
            <h1 class="text-xl font-bold tracking-tight text-[#4a1c1c]">{{ title() }}</h1>
            <span class="rounded bg-[#fbeae7] px-2 py-0.5 text-xs font-semibold text-[#8f2d1e] border border-[#f3cec7]">
              {{ badge() }}
            </span>
            <div class="flex flex-wrap items-center gap-2.5 text-xs"><ng-content /></div>
          </div>
          <p class="text-xs text-muted mt-0.5">{{ subtitle() }}</p>
        </div>
      </div>
    </header>
  `,
})
export class PageHeaderComponent {
  title = input.required<string>();
  badge = input.required<string>();
  subtitle = input.required<string>();

  /** short 是手機版的名稱，五個要剛好放得下一排 */
  readonly links = [
    { path: '/', label: '台股雷達', short: '台股雷達' },
    { path: '/plan', label: '操作單', short: '操作單' },
    { path: '/checkup', label: '持股健檢', short: '持股健檢' },
    { path: '/quant', label: 'AI 量化策略', short: 'AI 量化' },
    { path: '/block-warrant', label: '鉅額權證', short: '鉅額權證' },
  ];
}
