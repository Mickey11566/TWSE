/** 圖示說明的一列 */
export interface LegendItem {
  /** 要說明的圖示或文字，例如 🟢 */
  mark: string;
  /** mark 的樣式：紅、綠、淺色 */
  style?: 'up' | 'down' | 'muted';
  text: string;
}

export interface LegendGroup {
  title: string;
  note?: string;
  items: LegendItem[];
}
