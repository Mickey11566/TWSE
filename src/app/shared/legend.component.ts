import { Component, input } from '@angular/core';
import type { LegendGroup } from '../models/legend.model';

/** 圖示與顏色說明，預設展開，看懂後可以收合 */
@Component({
  selector: 'app-legend',
  standalone: true,
  host: { class: 'block' },
  template: `
    <details open class="rounded-lg border border-[#ede4e3] bg-[#fdfbfa] px-3.5 py-2.5 text-xs text-[#523d3d]">
      <summary class="cursor-pointer font-semibold text-[#4a1c1c]">圖示與顏色說明</summary>
      <div class="mt-3 grid gap-x-8 gap-y-4 md:grid-cols-2">
        @for (group of groups(); track group.title) {
          <section>
            <h3 class="font-bold text-[#4a1c1c]">{{ group.title }}</h3>
            <dl class="mt-1.5 space-y-1">
              @for (item of group.items; track item.mark) {
                <div class="flex gap-2 leading-relaxed">
                  <dt
                    class="w-20 shrink-0 font-semibold"
                    [class.price-up]="item.style === 'up'"
                    [class.price-down]="item.style === 'down'"
                    [class.text-[#8c7a77]]="item.style === 'muted'"
                  >{{ item.mark }}</dt>
                  <dd>{{ item.text }}</dd>
                </div>
              }
            </dl>
            @if (group.note) { <p class="mt-1.5 leading-relaxed text-[#705e5e]">{{ group.note }}</p> }
          </section>
        }
      </div>
    </details>
  `,
})
export class LegendComponent {
  groups = input.required<LegendGroup[]>();
}
