/** 某一段期間的成績，和同期 0050；都是已經排好格式的文字，例如 +24%、-16.1% */
export interface Score {
  annual: string; // 平均年化報酬
  drawdown: string; // 最大回撤
  marketAnnual: string;
  marketDrawdown: string;
}
