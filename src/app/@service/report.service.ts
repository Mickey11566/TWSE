import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { parseReport } from './report-parser';
import type { Report } from '../models/report.model';

@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly http = inject(HttpClient);

  /** 讀報表 HTML 並拆成資料 */
  load(url: string): Observable<Report> {
    return this.http.get(url, { responseType: 'text' }).pipe(map(parseReport));
  }
}
