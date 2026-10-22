# 整合版驗證紀錄

驗證日期：2026-10-22（臺北時間）。

## 已完成

- TypeScript 型別檢查通過。
- `node build-cloud.mjs` 正式 Worker／SSR 建置通過，原六寶模板雜湊檢查通過。
- 可重現回歸套件：629 項通過、0 失敗、0 跳過。
- 四份 SQL 遷移在全新本機 D1 成功套用。
- 編譯完成的實際 Worker 在臨時 Miniflare 環境通過完整角色測試；資料庫與附件空間均為臨時測試資料，不使用正式資料。
- 公開入口在瀏覽器可正常顯示六個功能入口；公開摘要及出席統計可匿名讀取。
- 原始碼憑證樣式掃描未發現真實金鑰；環境檔、正式資料、附件、瀏覽器草稿與備份均排除於 GitHub。
- 正式主機的靜態檔案會先於應用程式提供；因此名冊、內部工具與公版改為伺服器內嵌資產，公開靜態目錄不含這些檔案。完整 Worker 測試涵蓋受保護資產入口，以及僅具代表資格的 Word 公版存取。

完整 Worker 測試包含：匿名 401、未授權帳號 403、直接／URL 編碼的名冊與模板保護、管理員初始化、邀請接受、代表與議會角色分離、同源限制、回報 owner 隔離、公開欄位投影、出席統計、附件 owner 隔離、撤銷代表後立即拒絕私人資料存取。

## 重現

```sh
npm ci
npm run typecheck
npm run build
npm test
node tests/workspace-built.integration.mjs
```

完整 Worker 測試會自行建立暫時 D1／R2，套用專案 SQL，直接呼叫編譯後的 Worker，結束時清理執行環境。沒有正式 Google API 呼叫、郵件寄送或真實人員核章。

也可設定 `COUNCIL_TEST_URL` 指向已用相同測試帳號設定的本機預覽；腳本只接受 `127.0.0.1`。本次 Windows 的 Wrangler HTTP 預覽在大量連續拒絕請求後出現連線逾時；完整角色流程改由臨時 Worker 執行環境驗證並已通過。此本機代理限制不以跳過權限檢查處理。

## 原始來源稽核

下列三份舊稽核依賴原電腦的私人人事／原稿來源，未加入乾淨專案的預設套件，也未把私人來源放入 GitHub：

- `tests/personnel-public.test.cjs`
- `tests/template-reference.test.cjs`
- `tests/public-signin-template.test.cjs`

在保有完整原始來源且路徑正確的原環境，另執行 `node scripts/test.mjs --with-local-audit`。預設測試仍核對模板內容、記錄的雜湊、公版輸出及部署資產白名單。

## 驗證界線

正式 Google 同意畫面、學校帳號授權與真實郵件寄送需由承辦人操作；本次不以正式寄送或正式核章作測試。舊回報網站的個人資料與附件尚未搬移，需由資料擁有者依 DATA.md 操作。

GitHub Actions 已驗證乾淨安裝、型別檢查、正式建置、回歸及完整 Worker 角色流程，結果成功：[執行紀錄](https://github.com/ntutsc/NTUTSC/actions/runs/39748385661)。

正式站已確認入口、公開摘要與出席統計為 200；私人頁面、直接名冊與模板網址、受保護資產 API、私人資料 API 均拒絕匿名存取。偽造使用者識別標頭仍回傳 401。授權帳號可在瀏覽器正常載入六寶與內部名冊。
