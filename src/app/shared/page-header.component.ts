import { Component, input, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

/** 各畫面共用的標題列；右側額外資訊用內容投影放進來 */
@Component({
  selector: 'app-page-header',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  host: { class: 'block sm:sticky sm:top-0 sm:z-20' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <header class="border-b border-[#e8dedd] bg-white px-4 sm:px-6 py-4 shadow-xs">
      <div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2.5">
            <h1 class="text-xl font-bold tracking-tight text-[#4a1c1c]">{{ title() }}</h1>
            <span class="rounded bg-[#fbeae7] px-2 py-0.5 text-xs font-semibold text-[#8f2d1e] border border-[#f3cec7]">
              {{ badge() }}
            </span>
          </div>
          <p class="text-xs text-muted mt-0.5">{{ subtitle() }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
          <nav class="inline-flex rounded-lg border border-[#e4d8d6] bg-[#f5efee] p-1" aria-label="主要畫面">
            @for (link of links; track link.path) {
              <a
                [routerLink]="link.path"
                routerLinkActive="bg-[#4a1c1c] text-white"
                #active="routerLinkActive"
                [routerLinkActiveOptions]="{ exact: link.path === '/' }"
                ariaCurrentWhenActive="page"
                [class.text-muted]="!active.isActive"
                class="tap whitespace-nowrap rounded-md px-3 py-1.5 font-bold transition-colors"
              >{{ link.label }}</a>
            }
          </nav>
          <ng-content />
        </div>
      </div>
    </header>
  `,
})
export class PageHeaderComponent {
  title = input.required<string>();
  badge = input.required<string>();
  subtitle = input.required<string>();

  readonly links = [
    { path: '/', label: '台股雷達' },
    { path: '/plan', label: '操作單' },
    { path: '/quant', label: 'AI 量化策略' },
    { path: '/block-warrant', label: '鉅額權證' },
  ];
}
