# 台股雷達（TWSE）

每天自動更新的台股選股網站：https://twse-screener.pages.dev
用 Angular 22 開發，放在 Cloudflare Pages。

## 快速開始

需要 Node 22.22.3 以上（或 24.15、26 以上）。

| 要做什麼 | 指令 |
|---|---|
| 安裝套件（第一次、套件更新後） | `npm ci` |
| 開本機網站 → http://localhost:4200 | `npm start` |
| 測試畫面 | `npm test` |
| 測試排程程式（每次部署前會自動跑） | `npm run test:scripts` |
| 打包 | `npm run build` |
| 檢查線上資料對不對 | `node scripts/check-live.mjs` |

推到 `main` 就會自動部署，約 3 分鐘。

## 畫面

| 畫面 | 網址 | 資料 |
|---|---|---|
| 台股雷達 | `/#/` | 證交所、Yahoo；入選紀錄部署時算好 |
| 操作單 | `/#/plan` | `data/plan.json`，部署時算好 |
| 持股健檢 | `/#/checkup` | 打開時抓 Yahoo 股價，其餘部署時算好 |
| AI 量化策略 | `/#/quant` | `public/quant/*.html`，wocker 每天覆蓋，**不要手改** |
| 訊號對照 | `/#/quant/compare` | 比對 AI 執行單、鉅額權證、台股雷達 |
| 鉅額權證 | `/#/block-warrant` | 讀 tw-block-warrant 的網頁資料 |

## 資料怎麼來

```mermaid
flowchart LR
  S[Cloudflare 排程<br>平日每 10 分鐘檢查] -->|準時啟動| I[tw-institutional-stocker<br>法人籌碼]
  S --> W[wocker<br>AI 報表]
  S --> B[tw-block-warrant<br>鉅額權證]
  W -->|同步報表| T[TWSE 部署<br>算操作單、雷達紀錄]
  O[證交所、櫃買中心<br>Yahoo、公開資訊觀測站] --> T
  T --> P[網站]
  I -->|打開網頁時直接讀| P
  B -->|打開網頁時直接讀| P
```

### 每天的更新時間

| 時間（平日） | 更新什麼 |
|---|---|
| 18:00 | 法人籌碼初版 |
| 法人完成後，最晚 19:30 | AI 報表，接著部署網站 |
| 19:00 | 鉅額權證初版 |
| 20:10 | 法人、鉅額權證最終版（最晚等到 23:50） |
| 21:23 | 備援部署（GitHub 排程，可能晚幾小時） |
| 22:10 | 上櫃外資持股最終版 |
| 隔天早上 | 自動檢查前一晚的資料，有問題會寄信 |

### 處理資料的原則

- **以官方為準**：收盤價、除權息、交易日都用證交所和櫃買中心的，Yahoo 只補不足。
- **抓不到就沿用線上的**，不用不完整的資料硬算。
- **已公布的買賣不改寫**：操作單用帳本，每天只往後加一天。
- **每份報表都核對**日期、筆數和欄位，因為證交所忙的時候會回錯的。

細節：[資料來源與陷阱](docs/資料來源與陷阱.md)

## 策略規則

### 台股雷達和操作單

| | 台股雷達（作多） | 操作單 |
|---|---|---|
| 大盤條件 | 無 | 0050 在季線上才買 |
| 選股 | MACD 翻正、布林開口、站上上揚月線 | 站上月線，挑波動小、成交額大的 |
| 共同條件 | 上市電子股、離一年高點 5% 以內、量 500 張以上 | 同左，另加日均成交額 3 千萬以上、不買電信三雄 |
| 買進 | 隔天收盤 | 隔天收盤 |
| 停損 | -10% | -10% |
| 停利（從最高收盤回落） | 15%，有警訊 10% | 15%，依籌碼 10%～18%，有警訊再少 5% |
| 最多持有 | 12 檔 | 12 檔 |
| 以後大概（年化／最大回撤） | 15.5%／-28% | 18%／-25% |

- 操作單另有兩條：大盤在季線下滿 10 個交易日，賠錢的先賣；0050 十天跌超過 8% 時，買跌最深的 3 檔抱 5 天（反彈單）。
- 「以後大概」是保守估計，比回測成績低，因為規則是看過歷史才挑的。

**賣出流程（兩者相同）**

```mermaid
flowchart LR
  A[收盤跌破出場價] --> B{收紅了嗎？<br>收盤高於開盤}
  B -->|是| D[隔天開盤賣]
  B -->|否| C{等滿 5 個交易日？}
  C -->|否，再等一天| B
  C -->|是| D
```

### 其他

- **持股健檢**：輸入股票、均價、股數，照操作單的規則看續抱還是賣。輸入的內容只存在瀏覽器。
- **AI 量化策略**：SURGE PRO、SURGE、GUARD 的規則在 wocker，這裡只顯示，不改數字。執行單最上面的「下個交易日預告」也由 wocker 算好。
- **作空**：回測仍小賠，只當風險提醒。

細節、驗證方法和試過沒用的做法：[策略規則與研究](docs/策略規則與研究.md)

## 改程式前要知道

| 要改什麼 | 去哪裡 |
|---|---|
| 操作單的規則數字 | `src/app/@service/plan-rules.ts` |
| 操作單的計算、帳本 | `scripts/plan.mjs`、`scripts/plan-book.mjs` |
| 雷達的進場、出場、檔數 | `triple-signal.ts`、`backtest.ts`、`portfolio.ts` |
| 出場規則（操作單、健檢共用） | `holding-rule.ts` |
| AI 報表的解析、段落順序、說明文字 | `report-parser.ts`、`arrange-report.ts`、`clarify-report.ts` |
| 圖示與顏色說明（門檻要和 wocker 相同） | `src/app/shared/legend.ts` |
| 字級、文字顏色 | `src/styles.scss` 的 `@theme`，不要寫死 |
| `interface`、`type` | 一律放 `src/app/models/` |

- 顯示股票用 `app-stock-link`，會附名稱和 Yahoo 連結。
- v8.5 基準由 `remove-baseline.ts` 拿掉，不顯示。

**改操作單規則時**
1. 先用隨機數字比「有這條」和「沒有這條」，多數兩項變好才採用。
2. 改的是計算方式而不是數字時，把 `plan-book.mjs` 的 `VERSION` 加 1。
3. 執行 `node scripts/golden.mjs` 存新的標準答案，用 `git diff` 看買賣的變化對不對。
4. 更新定案日期和畫面上的固定數字，清單在[策略規則與研究](docs/策略規則與研究.md#操作單)。

## 部署

### Cloudflare Pages（目前使用）

平常推到 `main` 就好。要從自己的電腦部署：

1. 第一次先登入：`npx wrangler login`
2. 部署：`npm run deploy:cf`

- `functions/` 是 API 代理，邏輯在 `cloudflare/proxy.js`：只放行畫面會用到的網址，快取 10 分鐘。
- 要放進 WordPress.com：免費方案不能嵌入，用「按鈕」區塊連到網站。

### WordPress 自架站

1. 打包：`npm run build:wp`，產出 `dist/twse-screener.zip`
2. 後台 → 外掛 → 安裝外掛 → 上傳外掛，選這個 zip 並啟用
3. 在頁面插入 `[twse_screener]`（可加 `height="900"`）

外掛原始碼在 `wordpress/twse-screener/`。更新畫面時重新打包、上傳覆蓋。

## 準時觸發每日更新（Cloudflare Worker）

GitHub 的排程常晚 6～7 小時，所以由 `cloudflare/scheduler/` 準時啟動。失敗會重試，每天最多 3 次。

**重新設定（金鑰失效時做 1、3）**

1. [建立 GitHub 金鑰](https://github.com/settings/personal-access-tokens/new)
   - Repository access：只選 `wocker`、`tw-institutional-stocker`、`tw-block-warrant`
   - Permissions：只加 **Actions → Read and write**
2. 部署：`npx wrangler deploy -c cloudflare/scheduler/wrangler.toml`
3. 存入金鑰：`npx wrangler secret put GITHUB_TOKEN -c cloudflare/scheduler/wrangler.toml`

- 執行紀錄：Cloudflare 後台 → Workers → `twse-scheduler` → Logs
- 早上的自動檢查：`.github/workflows/check-data.yml` → `scripts/check-live.mjs`

## 資安設定

| 項目 | 規則 |
|---|---|
| 安全標頭 `public/_headers` | 要連新的外部網站，先加到 `connect-src` |
| 行內程式 | 不能寫 `<script>` 內容或 `onclick`，會被擋；`angular.json` 的 `inlineCritical` 也因此關掉 |
| API 代理 | `cloudflare/proxy.js` 和 WordPress 外掛要一起改，測試會檢查兩邊相同 |
| `wrangler` 版本 | 鎖在 `package-lock.json`，不要改成 `npx wrangler@3` |
| 套件漏洞 | 定期跑 `npm audit`；Angular 大版本約維護一年半，要跟著升級 |

**三把金鑰**：都沒有到期日（2026/12 確認）。失效時會寄信。

| 金鑰 | 放在哪裡 | 用途 | 失效後 |
|---|---|---|---|
| `GITHUB_TOKEN` | Worker `twse-scheduler` | 準時啟動更新 | 改由 GitHub 排程跑，晚 6～7 小時 |
| `TWSE_DEPLOY_TOKEN` | wocker 的 Actions secrets | 把 AI 報表送過來 | AI 量化策略停在舊日期 |
| `CLOUDFLARE_API_TOKEN` | 這個專案的 Actions secrets | 部署網站 | 整個網站停在舊日期 |

不要在 Cloudflare 按 **Roll**，金鑰會被換掉；按了就要把新的存回 Actions secrets。
