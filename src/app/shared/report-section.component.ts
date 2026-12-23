import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { stockCodeOf } from '../@service/report-parser';
import { yahooUrl } from '../@service/stock-info.service';
import { headingLabel, isShortColumn, legendsOf, lightLabel, STAT_HINTS } from './legend';
import { LegendComponent } from './legend.component';
import { InstitutionalRankComponent } from './institutional-rank.component';
import { LineChartComponent } from './line-chart.component';
import type { ReportSection, Tone } from '../models/report.model';
import type { StockInfo } from '../models/stock-info.model';

/** 用 TWSE 的卡片、表格樣式畫出報表的一個段落 */
@Component({
  selector: 'app-report-section',
  standalone: true,
  imports: [NgTemplateOutlet, LegendComponent, InstitutionalRankComponent, LineChartComponent],
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './report-section.component.html',
})
export class ReportSectionComponent {
  section = input.required<ReportSection>();
  /** 圖片所在資料夾 */
  assetBase = input('');
  /** 代號 → 名稱，用來補上報表沒寫的股票名稱 */
  stocks = input<Map<string, StockInfo>>(new Map());

  readonly legends = computed(() => legendsOf(this.section()));

  readonly statHints = STAT_HINTS;
  readonly headingLabel = headingLabel;
  readonly isShortColumn = isShortColumn;
  readonly lightLabel = lightLabel;
  readonly stockCodeOf = stockCodeOf;
  readonly yahooUrl = yahooUrl;
  readonly months = Array.from({ length: 12 }, (_, i) => i + 1);

  toneClass(tone: Tone): string {
    return tone ? `price-${tone}` : '';
  }

  /** 月報酬底色：漲紅跌綠，幅度越大越深（20% 封頂） */
  heatColor(value: number | null): string {
    if (value === null) return 'transparent';
    const alpha = (Math.min(Math.abs(value), 20) / 20) * 0.55;
    return value >= 0 ? `rgba(194, 63, 45, ${alpha})` : `rgba(22, 128, 95, ${alpha})`;
  }

  hasData(): boolean {
    return this.section().blocks.some((b) => b.kind !== 'text');
  }
}
