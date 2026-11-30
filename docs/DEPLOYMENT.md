# 部署說明

## 正式站與專案識別

正式網址：`https://ntut-council-desk-20261022.caizongdai.chatgpt.site/`。

`.openai/hosting.json` 保留既有 Sites 專案識別、`DB` 及 `BUCKET` 綁定。更新原網址時保留這個檔案，不要新建 Site，也不要把專案 ID 換成 GitHub 儲存庫名稱。

## 更新原網址

1. 從 GitHub 取得已審閱的版本，確認 `npm ci`、`npm run typecheck`、`npm run build`、`npm test` 通過。
2. 由擁有該 Sites 專案編輯權的帳號，在 Codex 連接 Sites，另用一個資料夾開啟既有 Site 的託管來源。可直接要求：「先依 Sites 技能開啟既有 Site 的來源，再把這個 GitHub 版本的已審閱檔案同步到該來源，保留目標的 Git 歷史、`.openai/hosting.json`、DB、BUCKET 與公開入口，完成檢查、打包並部署。」
3. Sites 工作流程會使用短效原始碼存取權，把同一份來源提交到平台原始碼服務；建置 `node build-cloud.mjs`，打包 `dist`，保存版本後部署。驗證的 commit、封存包與部署版本必須一致。
4. 既有 owner-private 站先以私有發布流程更新，確認應用程式權限已部署後，再把整站入口設為 public。之後維持公開入口，內部功能由伺服器判斷權限。
5. 記錄 GitHub commit、Sites 版本號、部署時間及結果網址。原始碼存取 token 只透過支援的 stdin 流程傳入，不存檔。

`build-online.mjs --public` 產生 meeting 資產；`build-cloud.mjs` 再建置 Worker／SSR，補齊部署入口與資產綁定。請使用 `npm run build`，不要只跑框架 build。

同場填報由 `0007_report_sessions.sql` 新增共享場次表，部署時與既有 SQL 一起套用。資料還原時一併還原 `report_sessions` 及 `reports`，保留場次與個人回報的識別碼。

正式部署內容包含 `dist/.openai/drizzle` 的 SQL。0003 新增回報、附件索引、代表權限資料表，使用新增式遷移，不刪除既有簽核或 Google 資料。

### GitHub 與 Sites 的來源資料夾

GitHub 是正式維護與審閱的位置；Sites 另有自己的託管來源儲存庫。這兩份 Git 歷史不同，部署時保留兩個資料夾：一份 GitHub clone，一份透過 Sites 來源工作流程開啟的 checkout。

只同步已審閱的程式、設定、模板與文件。不要複製 `.git`、`node_modules`、`.env*`（`.env.example` 除外）、`.dev.vars*`、`.wrangler`、`.sites-runtime`、`dist`、瀏覽器草稿或備份；目標 `.openai/hosting.json` 的專案識別與儲存綁定保留。檔案刪除也須按 GitHub 變更逐項同步並檢查差異。

不要直接把 GitHub clone 當成既有 Sites 來源來執行來源同步，否則會因歷史分歧而停止。不得以強制推送處理歷史分歧。交付紀錄應同時記下 GitHub commit 與 Sites 來源 commit；它們內容對應，但 SHA 不同。

## 環境設定

下列值設定在 Sites 的環境變數／機密設定中。`.env.example` 只記錄名稱，不能填入真實憑證後提交。

| 變數 | 格式與作用 |
| --- | --- |
| `WORKSPACE_ADMIN_EMAILS` | JSON 信箱陣列；可初始化議會工作區並進入內部會議工具的指定管理員 |
| `REPORT_ADMIN_EMAILS` | JSON 信箱陣列；管理代表填報資格 |
| `REPORT_REPRESENTATIVES` | JSON 陣列，每筆含 `email`、`name`；初始代表名單 |
| `GOOGLE_CLIENT_ID` | Google OAuth 網站用戶端識別 |
| `GOOGLE_CLIENT_SECRET` | OAuth secret，設為機密 |
| `GOOGLE_REDIRECT_URI` | 精確等於正式站根網址，含末尾 `/`，並加入 Google OAuth 核准轉址 |
| `GOOGLE_EXPECTED_ACCOUNT` | 指定學校 Google 帳號 |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | 既有 token 加密金鑰，設為機密；不可任意更換 |

Google 歸檔帳號固定為 `ntut_sc@mail.ntut.edu.tw`。需在 Google Cloud 開啟相關 API，建立網站 OAuth 用戶端、加入正式轉址，並依組織要求完成同意畫面／測試使用者設定。承辦人於 `/meeting` 的 Google 連接按鈕完成授權。

Google 核准的 OAuth 回傳網址維持網站根網址 `/`，不可改為 `/meeting`。Worker 先核對議會成員資格，再處理帶有 state 及 code／error 的根網址回傳，不能把它交給私人靜態檔案查找。授權處理完成後才導回 `/meeting?google=connected` 或帶安全錯誤代碼的會議頁，顯示連線結果。

換 GitHub 儲存庫不會自動更換 Google OAuth、Sites 擁有者或資料庫。每項權限需分別交接。

## 發布後驗收

- 未登入：入口、`/public`、`/public/attendance` 正常；只看到已確認公開資訊。
- 未登入：`/meeting`、`/approval` 及 `/api/meeting-assets/personnel-data.js` 回傳 401；舊的名冊與模板直接網址為 401 或 404，不能直接下載。
- 檢查 `dist/client` 不含 `personnel-data.js`、會議工具內部程式或 `templates/`。私有資產只能存在於 Worker 程式碼，不能依賴靜態主機執行權限檢查。
- 已登入但未授權：私人功能為 403，不可讀取名冊或他人的回報與附件。
- 授權代表：可儲存自己的回報、上傳附件、Word 匯出；代表資格不會自動賦予議會內部功能。
- 議會成員：六寶工具及簽核可用；撤銷成員資格後重新要求即被拒絕。
- 管理員：可調整名單；最後一位有效簽核管理員不能移除。
- 寄送與核章需由實際操作者在畫面明確完成，不以測試代替正式操作。

## 回復與其他主機

功能版本有問題時部署上一個成功保存的 Sites 版本；先保留錯誤紀錄。新增資料表不因程式回復而刪除。正式資料損壞需使用資料備份回復，單獨回復程式版本無法恢復資料。

GitHub Actions 不保存部署密鑰，也不自動發布。若未來改用其他主機，必須先實作可信身分驗證、禁止外部偽造 `oai-authenticated-user-*`，並規劃使用者 ID、D1、R2 與 Google 加密資料的搬移。此版本尚未提供獨立主機身分驗證介接。

## 議會會議功能驗收

部署會追加 0005 議會會議與附件表，不在 migration 寫入正式資料。檢查 `/public/council` 與 `/public/council/attendance` 可匿名讀取；`/council-meetings`、內部 API 與六寶橋接資產須先授權。匯入先保存草稿，公開摘要與出席須各自確認。驗收應逐人核對不同比例與待確認狀態，不能只檢查全體人次。詳細操作及備份範圍見 COUNCIL-MEETINGS.md。

## 代表聯絡頁驗收

部署追加 0006 代表聯絡表，保留原資料。匿名可開 `/public/representatives` 及只含公開欄位的聯絡 API；私人 GET／POST 檢查代表或填報管理員資格。核對登入信箱不自動公開、本人不能修改他人、失效修訂回傳 409、清空方法後撤下、停用代表後不再出現。正式聯絡資料由代表／管理員填寫，不隨部署初始化。
