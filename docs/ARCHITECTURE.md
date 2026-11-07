# 架構與權限

前端為 React／Vinext，正式服務是 Cloudflare Worker，保留 Sites 託管登入。原六寶工具是現有 HTML／UMD 模組，由 Worker 在 `/meeting` 提供；回報與簽核是 React 頁面。共用同一網址與 D1／R2。

## 來源分工

| 位置 | 作用 |
| --- | --- |
| `app/portal.*` | 公開入口 |
| `app/report/`、`app/studio.tsx`、`app/report-*` | 代表回報與權限頁 |
| `app/public/`、`app/attendance*` | 安全公開投影與統計 |
| `index.html`、根目錄 UMD 模組 | 原六寶、影音、Word、附件、名冊與字型工具 |
| `meeting-form.js` | 簡化表單、逐項條列、獨立副本、年度／字號與名單帶入；舊專案副本分類升級 |
| `app/approval/`、`lib/council/` | PDF 電子章、簽核狀態機、角色、版本及完整性校驗 |
| `server/google-*`、`server/meeting-registry.mjs` | Google 連接、歸檔寄送及字號預約 |
| `app/council-meetings/`、`app/public/council/` | 議會會議內部管理與兩份公開投影 |
| `server/council-meetings.mjs`、`lib/council-meeting*.mjs` | 草稿、匯入、原件、公開快照與逐人統計 |
| `server/workspace-access.mjs` | 議會成員判斷、內部路徑與靜態資產保護 |
| `build/sites-worker.ts` | 公開與內部請求分流；先授權再提供檔案 |
| `db/schema.ts`、`drizzle/` | 資料結構與追加式 SQL 遷移 |
| `report-assets/`、`templates/`、`vendor/` | 品牌、公版及附授權文件的第三方程式 |

## 權限分界

Sites 驗證訪客並注入可信身分標頭。登入只代表已確認帳號；程式再檢查授權代表或議會成員。

- 代表名單由環境初始名單加上 `report_access` 覆寫；撤銷紀錄優先於初始名單。
- 私人回報及附件以本網站的 user ID 核對 owner，代表之間不共用完整回報。
- 議會工作區有效成員可使用內部工具；受邀者只可進入簽核頁接受邀請，尚不能讀取名冊或使用六寶。
- 初始化工作區只允許 `WORKSPACE_ADMIN_EMAILS`，不能由第一位陌生訪客搶先建立。
- 簽核動作另查承辦人、簽核順序、角色及本人同意，不能因為能開頁面就代他人蓋章。
- 公開 API 只輸出核准欄位；出席統計需要另行確認與同意公開。

內部 JavaScript、名冊與公版模板不放在公開靜態目錄。`build-online.mjs` 由來源生成只供伺服器使用的 `build/generated-private-assets.mjs`，由 Worker 在 `/api/meeting-assets/` 完成議會成員授權後提供；HTML 的相對資產使用此受保護入口。此生成檔不提交 GitHub。

代表匯出公版另由 `/api/report-template` 核對代表資格，不需要議會成員資格。品牌、樣式與一般第三方函式庫可作公開靜態資產。`build-cloud.mjs` 保留 Worker 優先設定，但權限不依賴主機是否先處理靜態檔案；打包時再次確認私人檔案未進入 CDN 目錄。私人回應使用 `private, no-store`。

## 資料變更

簽核保存採修訂版本比對，競爭更新回傳 409；退回重編會建立新版本，不沿用舊核章。Google 寄送及字號預約保留既有識別、鎖定與不確定狀態，避免以重試造成重複寄送或重複核號。

資料庫遷移依 `drizzle/meta/_journal.json` 與 SQL 順序追加。手工加入的遷移需同步檢查實際 schema；現有歷史包含手工 SQL，新增 migration 前先比對正式表結構，不可只憑舊快照生成破壞式變更。

議會會議資料另存於 0005 新增的兩張表。摘要與實際出席分別確認並產生公開快照；草稿修改不變更公開快照。附件預設私有，只有摘要快照明確選取的檔案可匿名下載。個人出席率依每人的已確認應出席紀錄計算，待確認與衝突不列入分母。

代表聯絡方法獨立保存於 0006 新增的 representative_contacts。`app/api/representative-contacts` 使用填報資格判斷本人／管理員；`lib/representative-contacts.mjs` 明確投影公開欄位，與登入信箱及私人回報隔離。公開名單每次讀取均與有效代表名單交集。
