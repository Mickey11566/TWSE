import { Component, input, signal, ChangeDetectionStrategy } from '@angular/core';
import type { LegendGroup } from '../models/legend.model';

const OPEN_KEY = 'stockie_legend_open';

/** 圖示與顏色說明，預設展開；收合後會記住，其他說明也一起收合 */
@Component({
  selector: 'app-legend',
  standalone: true,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <details [open]="open()" (toggle)="remember($event)" class="rounded-lg border border-[#ede4e3] bg-[#fdfbfa] px-3.5 py-2.5 text-xs text-body">
      <summary class="font-semibold text-[#4a1c1c] hover:opacity-70">{{ title() }}</summary>
      <div class="mt-3 grid gap-x-8 gap-y-4 md:grid-cols-2">
        @for (group of groups(); track group.title) {
          <section>
            <h3 class="font-bold text-[#4a1c1c]">{{ group.title }}</h3>
            <dl class="mt-1.5 space-y-1">
              @for (item of group.items; track item.mark) {
                <div class="flex gap-2 leading-relaxed">
                  <dt
                    class="min-w-20 shrink-0 font-semibold"
                    [class.price-up]="item.style === 'up'"
                    [class.price-down]="item.style === 'down'"
                    [class.text-dim]="item.style === 'muted'"
                  >{{ item.mark }}</dt>
                  <dd>{{ item.text }}</dd>
                </div>
              }
            </dl>
            @if (group.note) { <p class="mt-1.5 leading-relaxed text-muted">{{ group.note }}</p> }
          </section>
        }
      </div>
    </details>
  `,
})
export class LegendComponent {
  groups = input.required<LegendGroup[]>();
  title = input('圖示與顏色說明');
  readonly open = signal(localStorage.getItem(OPEN_KEY) !== 'false');

  remember(event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    this.open.set(open);
    localStorage.setItem(OPEN_KEY, String(open));
  }
}
