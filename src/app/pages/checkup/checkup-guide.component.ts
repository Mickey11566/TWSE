import { Component, ChangeDetectionStrategy } from '@angular/core';
import { MARKET_LATE_DAYS } from '../../@service/checkup';
import { PLAN_RULES as RULES } from '../../@service/plan-rules';
import { PRICE_WARNING } from '../../@service/triple-signal';
import { IMPULSE_VALUES, RULE_VALUES } from '../../shared/plan-text';
import type { CheckupCriterion } from '../../models/checkup.model';

/** 「年化少 1.2%、回撤多 1.4%」 */
const loss = ({ annual, drawdown }: { annual: number; drawdown: number }) => `年化少 ${-annual}%、最大回撤多 ${drawdown}%`;

const { chip, warning } = RULES;
const { climax, plunge, farPercent, days } = PRICE_WARNING;

/** 每一項怎麼判斷、為什麼；數字都從規則檔帶過來，改規則時會一起變 */
const CRITERIA: CheckupCriterion[] = [
  {
    title: '停損',
    rule: `收盤比均價低 ${RULES.stopLossPercent}%。分批買的也是用均價算。`,
    why: '賠 10%，再漲 11% 就回本；賠 50%，要漲一倍才回本。先擋掉大賠最重要。8%～15% 都試過，成績差不多。',
  },
  {
    title: '停利',
    rule: `收盤從買進後的最高收盤價回落 ${RULES.trailingPercent}%。創新高時出場價跟著提高，只升不降。`,
    why: `獲利靠少數大漲的股票，太早賣就沒了：漲 20% 就先賣，長期年化少 ${-IMPULSE_VALUES.sellEarly.annual}%。所以不設目標價，等它轉弱再賣。`,
  },
  {
    title: '籌碼',
    rule: `法人（外資加投信）近 ${chip.flowWeeks} 週買超，超過最近 ${chip.volumeDays} 個交易日成交量的 ${chip.flowPercent}%，或融資使用率低於 ${chip.marginLowPercent}%：偏強，回落 ${chip.strongTrailingPercent}% 才賣。賣超超過 ${chip.flowPercent}%，或融資超過 ${chip.marginHighPercent}%：偏弱，回落 ${chip.weakTrailingPercent}% 就賣。`,
    why: `融資高，代表很多人借錢買，一跌就被迫賣，跌得更快；法人持續買的，比較會續漲。不看「偏弱」這條，${loss(RULE_VALUES.chipWeak)}。`,
  },
  {
    title: '警訊',
    rule: `有任何一種，回落幅度再少 ${warning.tightenPercent}%：① 近 ${warning.revenueMonths} 個月營收比去年同期少；② 比季線高 ${farPercent}% 以上；③ 爆量見頂（量是平均的 ${climax.volumeTimes} 倍、創 ${climax.highDays} 天新高，卻收在當天下半部）；④ 爆量長黑（一天跌超過 ${plunge.dropPercent}%、量是平均的 ${plunge.volumeTimes} 倍）。③④ 連同那天，共 ${days} 個交易日都算。`,
    why: `這些常是轉弱的前兆，早點賣可以少吐回獲利。不看警訊，${loss(RULE_VALUES.warning)}。`,
  },
  {
    title: '大盤',
    rule: `0050 連續在季線（${RULES.marketMaDays} 日均線）下滿 ${RULES.marketExitDays} 個交易日那天，還在賠錢的（收盤低於均價，不算手續費和稅）就賣；賺錢的照出場價續抱。`,
    why: `大盤兩週站不回去，還在賠的股票很難自己好起來。不看這條，${loss(RULE_VALUES.marketExit)}。`,
  },
  {
    title: '等收紅再賣',
    rule: `收盤跌破出場價先不賣，從隔天開始等：哪天收盤高於開盤，再隔天開盤賣；最多等 ${RULES.exitWaitDays} 個交易日。跌破那天本身收紅不算。`,
    why: `跌破那天大家一起賣，常常跌過頭；等有人接手再賣，價格通常比較好。不等的話，${loss(RULE_VALUES.waitRed)}。`,
  },
  {
    title: '該賣沒賣',
    rule: `現在還在出場價下：下個交易日開盤賣。已經漲回出場價上：重新算續抱。因為大盤弱該賣的，過了 ${MARKET_LATE_DAYS} 個交易日還沒賣，改照出場價處理。開盤就跌停賣不掉的，隔天開盤再賣。`,
    why: '還在出場價下的，之後 60 個交易日平均比其他股票少漲約 1%，再跌兩成的機會也比較高；漲回來的，之後和續抱的一樣好。',
  },
];

/** 用在使用者自己挑的股票，準不準：2026/12/24 的研究，不會每天更新 */
const RANDOM_TEST = [
  { name: '賠超過 2 成的機率', rule: '1.5%～2.5%', hold: '20%～29%' },
  { name: '賠超過 3 成的機率', rule: '0.1%～0.2%', hold: '10%～18%' },
  { name: '平均每年賺（上市電子）', rule: '17%', hold: '16%' },
  { name: '平均每年賺（上市其他）', rule: '8%', hold: '9%' },
  { name: '平均每年賺（上櫃）', rule: '7%', hold: '11%' },
];

/** 持股健檢的判斷基準、為什麼這樣定、準不準 */
@Component({
  selector: 'app-checkup-guide',
  standalone: true,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './checkup-guide.component.html',
})
export class CheckupGuideComponent {
  readonly rules = RULES;
  readonly criteria = CRITERIA;
  readonly randomTest = RANDOM_TEST;
}
