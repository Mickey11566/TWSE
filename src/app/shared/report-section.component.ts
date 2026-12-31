import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, ChangeDetectionStrategy } from '@angular/core';
import { stockCodeOf } from '../@service/report-parser';
import { yahooUrl } from '../@service/stock-info.service';
import { headingLabel, isShortColumn, legendsOf, lightLabel, STAT_HINTS } from './legend';
import { LegendComponent } from './legend.component';
import { InstitutionalRankComponent } from './institutional-rank.component';
import { LineChartComponent } from './line-chart.component';
import { MonthHeatmapComponent } from './month-heatmap.component';
import { TableScrollComponent } from './table-scroll.component';
import type { ReportSection, Tone } from '../models/report.model';
import type { StockInfo } from '../models/stock-info.model';

/** 用 TWSE 的卡片、表格樣式畫出報表的一個段落 */
@Component({
  selector: 'app-report-section',
  standalone: true,
  imports: [NgTemplateOutlet, LegendComponent, InstitutionalRankComponent, LineChartComponent, MonthHeatmapComponent, TableScrollComponent],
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

  /** 重點說明放在圖示說明上面，才會第一眼看到 */
  readonly keyNote = computed(() => this.section().blocks.flatMap((b) => (b.kind === 'text' && b.isKey ? [b.runs] : [])).at(0));
  readonly blocks = computed(() => this.section().blocks.filter((b) => b.kind !== 'text' || !b.isKey));
  readonly legends = computed(() => legendsOf(this.section()));

  readonly statHints = STAT_HINTS;
  readonly headingLabel = headingLabel;
  readonly isShortColumn = isShortColumn;
  readonly lightLabel = lightLabel;
  readonly stockCodeOf = stockCodeOf;
  readonly yahooUrl = yahooUrl;

  toneClass(tone: Tone): string {
    return tone ? `price-${tone}` : '';
  }

  hasData(): boolean {
    return this.section().blocks.some((b) => b.kind !== 'text');
  }
}
