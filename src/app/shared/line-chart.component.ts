import { DecimalPipe } from '@angular/common';
import { Component, computed, DestroyRef, ElementRef, inject, input, OnInit, signal, ChangeDetectionStrategy } from '@angular/core';
import { yahooUrl } from '../@service/stock-info.service';
import type { ReportChart } from '../models/report.model';

/** 固定順序，同一個策略在每張圖都是同一色（已用色盲檢查工具驗證） */
const COLORS = ['#b82e1f', '#2a78d6', '#c98500', '#4a3aa7', '#1baf7a', '#e87ba4', '#008300'];
/** 名稱固定的用固定的顏色；0050 是比較標準，用灰色 */
const FIXED_COLORS: Record<string, string> = { 'SURGE PRO': COLORS[0], SURGE: COLORS[1], GUARD: COLORS[2], '0050': '#6b5f5c' };
const colorOf = (name: string, index: number) => FIXED_COLORS[name] ?? COLORS[index % COLORS.length];
const HEIGHT = 300;
const PAD = { top: 12, right: 12, bottom: 28, left: 54 };

/** 簡單折線圖（SVG），滑過顯示當日數值 */
@Component({
  selector: 'app-line-chart',
  standalone: true,
  imports: [DecimalPipe],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @let c = chart();
    <div class="relative">
      <svg
        [attr.viewBox]="'0 0 ' + width() + ' ' + height"
        class="block w-full cursor-crosshair touch-pan-y"
        role="img"
        [attr.aria-label]="'折線圖：' + names()"
        (pointermove)="onMove($event)"
        (pointerleave)="hover.set(null)"
      >
        @for (t of yTicks(); track t) {
          <line [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="y(t)" [attr.y2]="y(t)" stroke="#f0e7e5" />
          <text [attr.x]="pad.left - 8" [attr.y]="y(t) + 4" text-anchor="end" font-size="13" fill="#4f3f3f">{{ t | number }}</text>
        }
        @for (i of xTicks(); track i) {
          <text [attr.x]="x(i)" [attr.y]="height - 6" text-anchor="middle" font-size="13" fill="#4f3f3f">{{ c.labels[i].slice(0, 7) }}</text>
        }
        @for (p of paths(); track p.name) {
          <path [attr.d]="p.d" fill="none" [attr.stroke]="p.color" stroke-width="2" stroke-linejoin="round" [attr.stroke-dasharray]="p.dashed ? '6 4' : null" />
        }
        @if (hover(); as h) {
          <line [attr.x1]="x(h.index)" [attr.x2]="x(h.index)" [attr.y1]="pad.top" [attr.y2]="height - pad.bottom" stroke="#8c7a77" />
        }
      </svg>
      @if (hover(); as h) {
        <div
          class="pointer-events-none absolute top-2 z-10 rounded-md border border-[#e0d4d2] bg-white px-3 py-2 text-xs shadow-md"
          [style.left.px]="h.index < c.labels.length / 2 ? x(h.index) + 10 : null"
          [style.right.px]="h.index < c.labels.length / 2 ? null : width() - x(h.index) + 10"
        >
          <p class="mb-1 font-semibold text-body">{{ c.labels[h.index] }}</p>
          @for (s of c.series; track s.name; let i = $index) {
            <p class="flex items-center gap-2 whitespace-nowrap text-body">
              <span class="h-0.5 w-3" [style.background]="colorOf(s.name, i)"></span>
              {{ s.name }}
              <b class="ml-auto pl-3 font-mono text-[#241c1c]">{{ s.values[h.index] === null ? '—' : (s.values[h.index] | number: '1.1-1') }}</b>
            </p>
          }
        </div>
      }
    </div>
    <ul class="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-body">
      @for (s of c.series; track s.name; let i = $index) {
        <li class="flex items-center gap-1.5">
          <span class="w-4 border-t-2" [style.border-color]="colorOf(s.name, i)" [class.border-dashed]="s.dashed"></span>
          @if (codeOf(s.name); as code) {
            <a [href]="yahooUrl(code, 'TWSE')" target="_blank" rel="noopener" class="underline decoration-[#d9c3bf] underline-offset-4 hover:decoration-[#4a1c1c]">{{ s.name }}</a>
          } @else {
            {{ s.name }}
          }
          <b class="font-mono text-[#241c1c]">{{ last(s.values) | number: '1.1-1' }}</b>
        </li>
      }
    </ul>
    <p class="mt-2 text-2xs text-muted">{{ c.caption ?? '起點 = 100，圖例數字為最新值' + (c.log ? '；縱軸為對數刻度' : '') }}</p>
  `,
})
export class LineChartComponent implements OnInit {
  readonly yahooUrl = yahooUrl;
  chart = input.required<ReportChart>();

  readonly colorOf = colorOf;
  readonly height = HEIGHT;
  readonly pad = PAD;
  readonly width = signal(800);
  readonly hover = signal<{ index: number } | null>(null);
  readonly names = computed(() => this.chart().series.map((s) => s.name).join('、'));

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  private readonly range = computed(() => {
    const all = this.chart().series.flatMap((s) => s.values).filter((v): v is number => v !== null);
    return { min: Math.min(...all), max: Math.max(...all) };
  });

  readonly yTicks = computed(() => {
    const { min, max } = this.range();
    if (this.chart().log) {
      return [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((t) => t >= min && t <= max);
    }
    const raw = (max - min || 1) / 4;
    const base = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * base).find((s) => s >= raw)!;
    const ticks: number[] = [];
    for (let t = Math.ceil(min / step) * step; t <= max; t += step) ticks.push(t);
    return ticks;
  });

  readonly xTicks = computed(() => {
    const last = this.chart().labels.length - 1;
    const count = Math.max(2, Math.min(7, Math.floor(this.width() / 110)));
    // 頭尾各留一點，避免文字超出邊界
    return Array.from({ length: count }, (_, i) => Math.round((last * (i + 0.5)) / count));
  });

  readonly paths = computed(() =>
    this.chart().series.map((s, i) => {
      let pen = 'M';
      const d = s.values
        .map((v, k) => {
          if (v === null) {
            pen = 'M'; // 缺值就斷線
            return '';
          }
          const point = `${pen}${this.x(k).toFixed(1)},${this.y(v).toFixed(1)}`;
          pen = 'L';
          return point;
        })
        .join('');
      return { name: s.name, d, dashed: s.dashed, color: colorOf(s.name, i) };
    }),
  );

  ngOnInit(): void {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) this.width.set(Math.round(entry.contentRect.width));
    });
    observer.observe(this.host.nativeElement);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  x(index: number): number {
    const span = this.width() - PAD.left - PAD.right;
    return PAD.left + (span * index) / Math.max(1, this.chart().labels.length - 1);
  }

  y(value: number): number {
    const { min, max } = this.range();
    const scale = this.chart().log ? Math.log : (v: number) => v;
    const ratio = (scale(value) - scale(min)) / (scale(max) - scale(min) || 1);
    return HEIGHT - PAD.bottom - ratio * (HEIGHT - PAD.top - PAD.bottom);
  }

  last(values: (number | null)[]): number | null {
    return values.filter((v) => v !== null).at(-1) ?? null;
  }

  onMove(event: PointerEvent): void {
    const box = (event.currentTarget as SVGElement).getBoundingClientRect();
    const count = this.chart().labels.length - 1;
    const ratio = (event.clientX - box.left - PAD.left) / (box.width - PAD.left - PAD.right);
    this.hover.set({ index: Math.min(count, Math.max(0, Math.round(ratio * count))) });
  }

  /** 圖例名稱開頭的股票或 ETF 代號，例如「00877 復華中國5G」；沒有就是空字串 */
  codeOf(name: string): string {
    return /^\d{4,6}(?= )/.exec(name)?.[0] ?? '';
  }
}
