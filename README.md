# Stock

用 Angular 22 開發，需要 Node 22.22.3 以上（或 24.15、26 以上）。第一次下載或套件更新後，先執行 `npm ci`。

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Karma](https://karma-runner.github.io) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.

## 畫面與資料來源

| 畫面 | 網址 | 資料 |
|---|---|---|
| 台股雷達 | `/#/` | TWSE、Yahoo API；入選紀錄讀 `data/triple-trades.json`（部署時算好） |
| 操作單 | `/#/plan` | `data/plan.json`（部署時算好） |
| AI 量化策略 | `/#/quant` | `public/quant/*.html`，由 wocker 專案每日同步覆蓋，**不要手改** |
| 訊號對照 | `/#/quant/compare` | 比對 AI 執行單、鉅額權證主窗、台股雷達（Yahoo 股價） |
| 鉅額權證 | `/#/block-warrant` | 直接讀 Mickey11566/tw-block-warrant（fork）的 GitHub Pages（每交易日 19:00 更新） |
| 法人籌碼排行（量化報表內） | — | 直接讀 Mickey11566/tw-institutional-stocker（fork）的 GitHub Pages（平日 18:00、22:00 更新） |

- 報表 HTML 由 `report-parser.ts` 拆成資料，再用本專案的樣式重畫。
- 入選紀錄：`npm run build:trades` 會回測全部上市電子股（近 5 年）。已包在 `deploy:cf` 裡，每天 wocker 同步後跟著部署更新，平日 21:23 另有備援部署；抓取失敗會沿用線上的舊結果。
- 台股雷達規則（作多）：三條件（MACD 翻正、布林開口、站上上揚月線、量 500 張以上）＋收盤離一年高點 5% 以內 → 隔天收盤買（鎖漲停就不買）；收盤比買進價低 10%，或從最高收盤價回落 15%（有股價警訊 10%）→ 等到收紅（收盤高於開盤）那天，隔天開盤賣，最多等 5 個交易日。最多 12 檔，波動小的先買、買多一點。
  - 2026/12/24 改了三個地方：等收紅再賣、隔天收盤買、有股價警訊（漲太多、爆量見頂、爆量長黑）就縮緊停利。上市電子 19 年從 16.7%、-23% 變 18.3%、-19%；只算日均 3 千萬以上是 13.6%、-24% 變 16.7%、-21%。把規則的數字隨機調整 48 組，回撤平均少 3.5%、96% 的組合變小，年化多 0.5%；等收紅從最多 3 天改成 5 天，年化再多 0.2%、回撤再少 0.3%。作空沒有改。
  - 股價警訊在 `triple-signal.ts` 的 `PRICE_WARNING` 和 `priceWarnings()`，操作單也用同一份；雷達沒有看營收和籌碼，因為網頁上的即時重算只抓得到股價。
  - 進場濾網在 `triple-signal.ts` 的 `YEAR_FILTER`，出場規則在 `backtest.ts` 的 `BACKTEST_CONFIGS`，檔數與部位在 `portfolio.ts`。
  - 數字來自 2026/12/23 的研究：上市、上櫃、電子、非電子各分 2008–2017、2017–2026 共八組資料，整體都有效才採用。附近的數字成績差不多，不要再為了回測成績微調。
  - 試過沒採用：固定停利、大盤 200 日線濾網、SURGE PRO 出場規則、月營收、加碼、期貨避險、波動度控管、日週月均線與上下影線（當選股條件或出場條件都沒有變好）、週線 MACD 進場（年化多 1.6%，但單獨檢查沒有比較準）。
  - 進場條件影響很小：同月份、波動相近的近高點股票，不管有沒有三條件訊號，之後的報酬差不多。要再改善，先看出場、部位和選股範圍，不用再加進場指標。
- 操作單規則：0050 在季線上時，從離一年高點 5% 以內、站上月線、量 500 張以上、日均成交額 3 千萬以上的上市電子股，挑「波動名次＋成交額名次」最小的補滿 12 檔；不買電信三雄（中華電、台灣大、遠傳）；停損 -10%、從最高收盤價回落 15% 停利。
  - 成交時間：一般買單在隔天**收盤**（13:25～13:30 下單），賣單和反彈單在隔天開盤。台股常常盤中弱、隔夜強：符合條件的股票，隔天開盤到收盤平均跌 0.2%～0.4%，2000 年以後每個年代都一樣；收盤買讓六組台股年化多 0.2%～0.5%、回撤也都小一點。收盤鎖漲停當作買不到，改買下一檔；不加這個限制，回測會高估。
  - 收盤跌破出場價後不馬上賣：等到收盤高於開盤（收紅）那天，隔天開盤賣，最多等 5 個交易日。
    - 天數原本是 3 天。用隨機數字比，等 5 天在 9 組市場裡有 8 組年化變高（上市電子多 0.3%、上櫃多 0.2%～0.4%、2001～2007 年多 0.6%、韓國多 0.5%），回撤也多半變小；再等更久差不多。只看定案數字看不出差別（27.1% 變 27.0%），所以不要因為那個數字改回去。
  - 大盤弱時（`marketExitDays`）：0050 連續在季線下滿 10 個交易日那天，還在賠錢的隔天開盤就賣，不等收紅；賺錢的續抱。隨機數字 60 組，年化平均多 0.6%、回撤少 0.6%；改成滿 8～20 天也都變好。另外 8 組市場 6 組回撤變小、5 組年化變高，上櫃電子兩項都差一點。
  - 警訊：有任何一種，回落幅度就少 5 個百分點（同時好幾種也只算一次）。① 營收轉弱：近 3 個月營收合計比去年同期少；② 漲太多：收盤比季線高 50% 以上；③ 爆量見頂：量超過前 20 天平均 4 倍、盤中創 60 天新高、收在當天下半部；④ 爆量長黑：一天跌超過 5%、量超過前 20 天平均 2 倍。③④ 發生後 10 個交易日都算。
    - 怎麼驗證的：全部規則的數字隨機調整 240 組，加上這條後年化平均多 0.9%、回撤少 0.8%；上市非電子、上櫃電子、上櫃非電子也都兩項變好（回撤少 1.7%～2.7%）；把別檔股票的警訊套過來重做 12 次，年化 12 次都變差。門檻換 10 種也都有效。沒有營收資料、只看股價的市場（2001～2007 年台股、韓日美）大約打平，所以營收是主力。
    - 營收資料（`scripts/revenue.mjs`）：每檔每月一筆，每個月 11 日起用上個月的。部署時從線上的 `data/revenue.json` 接著補，線上沒有就用 `scripts/revenue-seed.json`；來源是公開資訊觀測站的 CSV（公司一申報就更新），抓不到才用證交所開放資料（每月 17 日左右才更新）。
  - 急跌反彈單（`PLAN_RULES.rebound`）：0050 近 10 個交易日跌超過 8% 時，用閒錢買「5 天跌超過 20%」裡跌最深的 3 檔，每檔總資金的 5%，買進那天算第 1 天，抱滿 5 天隔天開盤賣，中間不停損。和一般持股分開算，平常不會出現。
    - 成績：19 年從 25.5% 變 27.0%，回撤一樣，四個年代年化都變高，最久沒創新高從 15 個月縮短到 14 個月。隨機數字 60 組，年化平均多 1.4%、回撤不變，98% 的組合年化變高。
    - 怎麼驗證的：同樣的日子改買隨機股、強勢股、權值股，年化只多 0.2%～0.4%、回撤多 2%～3%；用證交所當年完整名單（含後來下市的）重算，抱 5 天 276 筆平均 +5.9%、勝率 70%，只算還活著的 +5.7%；三個年代都在 +6% 左右（抱 3 天是 +4.0%）；台股上櫃、非電子、2001～2007 年、韓國、日本、美國共 10 組，年化全部變高，8 組回撤也變小（上市非電子變大 2%）。
    - 換 72 種數字（抱 2～5 天）年化全部變高；抱幾天原本是 3 天，改 5 天年化再多 0.2%、回撤一樣；個股只跌 15%～20% 的沒有賺頭，抱 10 天以上回撤會變大。每檔 5% 是為了不放大回撤：把全部規則的數字隨機調整 240 組，5% 平均年化多 1.1%、回撤不變；買到 8.3%（一份）年化多 1.7%，但回撤平均多 0.5%。
    - 要開盤就買：等到隔天收盤才買，年化少 1%。盤中到價先賣、加停損、賣掉同一天買回，都沒有更好。
  - 模擬從 `PLAN_RULES.simulateFrom` 空手開始，日期固定。以前每天往後移，少數日子會換到另一條路徑，模擬持股憑空變動。
  - Yahoo 漏掉的日子（最新一天常在半夜暫時不見）由 `scripts/official-quotes.mjs` 用證交所行情補上；補不了、資料比線上舊時，沿用線上的，不會往回退。
  - 出場看籌碼：法人（外資＋投信）近 13 週賣超超過成交量 3%，或融資使用率超過 20%，算偏弱，回落 10% 就賣；法人買超超過 3%，或融資使用率低於 4%，算偏強，回落 18% 才賣、買進金額乘 1.3；其他維持 15%。出場價只升不降。
  - 數字都在 `src/app/@service/plan-rules.ts`，計算在 `scripts/plan.mjs`，畫面在 `src/app/pages/plan/`。
  - 籌碼資料（`scripts/chips.mjs`，只保留算得到 `simulateFrom` 的週數，不能再砍，否則模擬開頭會變）：每檔每週一筆，整週都用上一週的。部署時從線上的 `data/chips.json` 接著補新的一週（證交所 2 個請求），線上沒有就用 `scripts/chips-seed.json`；抓不到會沿用舊的，畫面超過 16 天會警告，超過 3 週沒更新就全部當「普通」。法人週報只能用「那週第一個交易日」查。
  - 和台股雷達的差別：不等三條件訊號，每天都從近高點的股票挑；加了大盤濾網，並排除實際上買不到的冷門股。
  - 研究結果（2008～2026 年）：年化 27.0%、回撤 -19%；不做反彈單是 25.5%、-19%；跌破隔天就賣、不看警訊是 23.3%、-19%；不看籌碼是 24.7%、-21%。用這份程式重跑：19 年 26.4%、-19.0%；2022 年起 54.6%、-16.3%。
  - 估計以後的成績用 24%、-19%（畫面上的 `EXPECTED`）：把 27 個數字同時隨機調整約 25%，240 組的中間值；定案的數字排在前 3%，有一部分是挑出來的。2026/12/23 以前的版本用同樣方法算是 20.1%、-22.7%，同一組數字前後比，年化平均多 4.5%、回撤少 4.0%，240 組全部年化變高、98% 回撤變小。
  - 以後改規則，也要用這個方法判斷：同一組隨機數字，「有這條」和「沒有這條」比，多數兩項變好才算數。只看定案數字會被運氣騙：當沖比濾網（年化 +1.2%）和 VIX 濾網（+1.5%）用隨機數字一測都變成 0。
  - 用這個方法檢查現有規則：季線、排名（挑波動小的）、籌碼偏弱縮緊、警訊縮緊、大盤弱時先賣賠錢的、等收紅、反彈單都真的有用；成交額名次、部位大小、10% 停損、站上月線有沒有都差不多，留著但不用再調。只看「等收紅＋爆量見頂」，沒看過的 2001～2007 年從 17.8%、-26% 變 21.5%、-23%。台股雷達同樣滑價是 17.6%、-19%，只買日均 3 千萬以上的是 16.2%、-21%。2017～2021 年操作單比較差（15% 對 20%）。
  - 籌碼規則怎麼驗證的：把別檔股票的籌碼套過來重做 20 次，年化 20 次、回撤 19 次輸給真的；門檻、幅度、倍數換 31 種，28 種兩項都比原本好；12 檔、24 檔、上市非電子也都變好。沒看過的上櫃股票年化變好（多 0.8%～1.9%），回撤有好有壞。
  - 不買電信三雄：起伏太小，會占住位置好幾年。連它們也買是年化 26.3%、回撤 -16%，所以剔除後報酬多一點、回撤也比較大。
  - 試過沒採用：用波動門檻剔除（一年平均震幅、一年高低差、ATR），門檻越高年化越低、回撤越大；剔除後再改檔數、部位、停利，也沒辦法只縮小回撤而不減少報酬。
  - 消息面沒採用：重大訊息標題（公開資訊觀測站，157 萬則、16 類）、季報、庫藏股、處置股，單獨用或和法人買賣超組合起來都沒過關。
  - 下單晚了、漏了會差多少（`LATE_VALUES`）：買單晚 1 天年化少 0.2%、買賣都晚 1 天少 0.9%；賣單拖到收盤才賣少 1.6%，所以賣單一定要開盤賣。
  - 忍不住自己改會差多少（`IMPULSE_VALUES`）：漲 20% 就先賣少 5.7%、大盤一天跌 3% 就全賣少 2.7%、跌破不賣再看 10 天少 2.2% 且回撤多 4.7%、連賠後停買 10 天少 0.6% 且回撤多 1.1%。
  - 資金大小：每檔約總資金的 1/12。以 2022 年後的買單算，總資金 100 萬時有 41% 買不起一整張（50 萬是 75%），要用盤中零股；1000 萬時有 37% 超過日均成交額 1%，滑價會變大。盤中零股從 2026/12/07 起也是 9:00 第一次撮合，所以一樣可以開盤賣。
  - 股價資料可靠：抽 40 個股票月份、787 天，跟證交所官方價格比，只有 2 天的收紅判斷不同；其餘差異是減資、配股的換算，不影響報酬。
  - 已下市的公司影響不大：從證交所的終止上市名單挑出 2008 年以後的 71 檔電子股，用 FinMind 的歷史股價補進來重算（60 組隨機數字），操作單年化平均少 0.6%、回撤多 0.1%；台股雷達年化少 0.3%。沒有一檔抱到倒閉。
  - 內部人申報賣股（公開資訊觀測站「持股轉讓日報表」，2000～2026 年，只看「一般交易」）：申報股數超過日均量 10% 的電子股，40 天平均比同業少漲 3%（791 次，t 值 -5）。加進停利（40 天內再縮 5%）年化只多：上市電子 0.2%～0.3%、上櫃電子 0.3%、2001～2007 年 0.15%，回撤不變。訊號是真的，但一年碰不到幾次，不值得多接一個資料來源。
  - 成交額門檻降到 2 千萬：上市電子年化多 0.3%、回撤少 1%，上櫃好很多；但 2001～2007 年回撤大 1.5%、上市非電子年化少 0.4%，冷門股也比較難買賣，維持 3 千萬。
  - 鉅額交易與認購權證（tw-block-warrant 2023/07 起的資料）：鉅額折溢價、認購淨買、認購爆量等 10 種，對之後 5～40 天的超額報酬沒有穩定的預測力，上市電子和非電子的方向還相反，所以只當參考頁，不接進操作單。
  - 籌碼只對「抱多久」有用，拿來選股沒用：用法人買賣超、融資增減、融券、週轉率當選股條件或排名都沒變好。大盤融資總額（暴增就不買、過熱縮停利、大減後提早買）、法人買超的股票比例也沒用。
  - 2026/12/24 又試了一千七百多種，只採用等收紅、警訊、大盤弱時先賣賠錢的、急跌反彈單和收盤買：40 種 TradingView 策略（最好的回撤 -34%）、60 多種大盤條件（美股、VIX、匯率、外資、新高家數、電子業營收、月份）、50 種組合管理（加碼、分批、回撤時少買、相關性、汰弱換強）、60 多種進場條件、90 多種營收獲利估值的用法。VIX 低於 20 日均才買，在台股電子有效，換到韓國、日本、美國就沒用。
  - 籌碼規則上再加東西，也沒有更好：借券餘額、融券、融資 13 週增減、盤中與隔夜漲幅、族群強弱、族群法人買賣超、法人 4 週轉向、檔數和金額大小，以及用機器學習排買進順序（每年只用以前的資料學）。
  - 買幾份影響不大（每檔一樣多，年化少約 2%、回撤多 2%），集中才危險（只買 3 檔，回撤 -24%）。隔天收盤買比開盤買好一點，開盤買也可以。
  - 「開盤買進」要有空位、也要有現金：`plan.mjs` 的 `nextBuys()` 和回測共用同一個規則。曾經只看空位，股票很穩、錢先用完的時期會一直叫人買。
  - 「規則定案後的成績」從 `PLAN_RULES.decidedOn` 開始累計；改規則時要一起改日期，並重算 `plan.component.ts` 的 `LONG_TERM`、`EXPECTED`、`RULE_VALUES`、`LATE_VALUES`、`IMPULSE_VALUES` 和 `WORST`。
  - 資料過期的提醒在 `data-freshness.ts`；沒有假日表，平日休市也會提醒。處置中的股票讀證交所每日清單，只標示，不影響回測。
  - 畫面上的近 5 年成績是漏掉 15% 股票、跑 100 次的中間值；持股清單是每天照做的那一次。
- 作空：條件反過來，離一年低點 10% 以內；盤中漲 7% 或從最低收盤價反彈 10% 就回補。回測平均仍小賠，只當風險提醒；沒算平盤以下禁空、強制回補與標借費。
- 選股只含個股：`isCommonStock()` 排除 00 開頭的 ETF；0050 只用在對照。
- 報酬含股利（用還原股價），並扣手續費、證交稅、滑價；減資等超過漲跌幅限制的跳空會抹平。
- 策略對照：同一支指令也會拿均線、20 日突破、KD、RSI 策略來比（`scripts/indicator-strategies.mjs`、`strategy-compare.mjs`），出場與資金規則相同；每次隨機漏掉 15% 訊號、跑 100 次取中間成績；漏不漏由「第幾次、股票、日期」決定，同一份資料重算結果相同。SURGE PRO 只讀報表的月報酬。
- 畫面上的策略說明在 `strategy-guide.component.*` 和 `plan.component.*`；其中「長期驗證成績」是固定數字，改規則時要重新研究並更新。
- 排程程式的測試：`npm run test:scripts`。
- 回測期間在 `triple-signal.ts` 的 `HISTORY_PERIOD` 調整；會多抓 1 年股價來算一年高點。
- `interface`、`type` 都放在 `src/app/models/`，功能檔只放程式。
- 字級與文字顏色集中在 `src/styles.scss` 的 `@theme`：`text-2xs`（13px）是最小的字，說明文字用 `text-muted`，刻意淡化才用 `text-dim`。想整站放大或加深改這裡就好，不要再寫死 `text-[11px]` 或色碼。
- 顯示股票時用 `app-stock-link`（名稱＋代號，點了開 Yahoo 股市）。
- 圖示與顏色說明的文字在 `src/app/shared/legend.ts`，門檻和 wocker 相同，wocker 改了要一起改。
- wocker 仍會產生 v8.5 基準，網頁由 `remove-baseline.ts` 拿掉，不顯示。
- 來源報表若改了版面，先看 `report-parser.ts` 要不要跟著調整。

## 部署到 Cloudflare Pages（給 WordPress.com 免費／個人方案用）

WordPress.com 免費／個人方案不能裝外掛、不能嵌 iframe，所以把工具放在 Cloudflare Pages（免費），WordPress 頁面放連結按鈕。

1. 到 https://dash.cloudflare.com/sign-up 註冊帳號（免費）
2. 第一次部署前登入：`npx wrangler login`（會開瀏覽器按允許）
3. 部署：`npm run deploy:cf`，完成後會印出網址（例如 `https://twse-screener.pages.dev`）
4. WordPress.com 編輯頁面 → 加「按鈕」區塊 → 連結填上一步的網址

說明：
- `functions/` 是 Cloudflare 的 API 代理，路徑和 `proxy.conf.json` 一樣（`/twse-api`、`/twse-data`、`/yahoo-api`），程式不用改。
- 代理邏輯在 `cloudflare/proxy.js`，只允許畫面會用到的網址，快取 10 分鐘。
- 更新畫面後重跑 `npm run deploy:cf` 即可。

## 資安設定

- **安全標頭**（`public/_headers`）：網頁只執行本站自己的程式，也不能被別的網站嵌入。要連新的外部網站時，把它加到 `connect-src`，不然瀏覽器會擋下來。
- **不要寫行內程式**：`<script>` 內容、`onclick` 屬性都會被擋。`angular.json` 的 `inlineCritical` 也因此關掉。
- **API 代理**：只放行畫面會用到的網址。`cloudflare/proxy.js` 和 WordPress 外掛要一起改，`npm run test:scripts` 會檢查兩邊相同。
- **部署金鑰**：只給 `deploy_cloudflare.yml` 最後的上傳步驟。`wrangler` 的版本鎖在 `package-lock.json`，不要改回 `npx wrangler@3` 這種每次抓最新版的寫法。
- **套件漏洞**：定期跑 `npm audit`。Angular 每個大版本大約維護一年半，過期後就不再修補漏洞，要跟著升級。

## 準時觸發每日更新（Cloudflare Worker）

GitHub 的排程常延遲或漏跑，所以由 `cloudflare/scheduler/` 每 10 分鐘檢查一次（平日 18:00～20:50），時間到了就啟動更新；失敗會重試，每天最多 3 次。

| 更新 | 時間 |
|---|---|
| 法人籌碼 | 18:00 |
| AI 報表（wocker） | 法人完成後，最晚等到 19:30 |
| 鉅額權證 | 19:00 |

1. 建立 GitHub 金鑰（Fine-grained token）：https://github.com/settings/personal-access-tokens/new
   - Repository access：只選 `wocker`、`tw-institutional-stocker`、`tw-block-warrant`
   - Permissions：只加 **Actions → Read and write**
2. 部署：`npx wrangler deploy -c cloudflare/scheduler/wrangler.toml`
3. 存入金鑰（貼上後按 Enter）：`npx wrangler secret put GITHUB_TOKEN -c cloudflare/scheduler/wrangler.toml`

- 測試：`node --test cloudflare/scheduler/worker.test.mjs`
- 執行紀錄：Cloudflare 後台 → Workers → `twse-scheduler` → Logs
- 金鑰到期後要重做步驟 1、3，不然不會觸發（GitHub 原本的排程仍會當備援）。

## 部署到 WordPress（自架站）

1. 打包：`npm run build:wp`，產出 `dist/twse-screener.zip`
2. WordPress 後台 →「外掛」→「安裝外掛」→「上傳外掛」，選這個 zip，安裝後啟用
3. 在任一頁面或文章插入短代碼：`[twse_screener]`（可加 `height="900"` 設定初始高度）

說明：
- 畫面用 iframe 嵌入，樣式不會和佈景主題互相干擾，高度會自動跟著內容調整。
- 外掛提供 `/wp-json/twse-screener/v1/proxy` 代理 TWSE / Yahoo API（只允許白名單路徑，快取 10 分鐘），取代開發時的 `proxy.conf.json`。
- 外掛原始碼在 `wordpress/twse-screener/`；更新畫面時重新打包、上傳覆蓋即可。
