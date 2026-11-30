# 北科大學生議會工作台

整合校級會議資訊公開、代表回報、出席統計、會議六寶、影音紀錄、人事名冊與電子簽核。維護者應從此專案的原始碼及文件接續工作，不需要重讀產生網站的對話。

六寶提供簡化姓名選單、獨立副本、逐項大綱與提案、年度／發文字號及名單帶入。操作與相容性說明見 `docs/HANDOVER.md`；最近檢查結果與限制見 `docs/VERIFICATION.md`。

正式網址：https://ntut-council-desk-20261022.caizongdai.chatgpt.site/

程式碼接手位置：`ntutsc/NTUTSC`（以擁有者最後確認的私有儲存庫為準）。專案套件名稱為 `ntut-council-workspace`。

| 網址 | 用途 | 權限 |
| --- | --- | --- |
| `/` | 統一功能入口 | 公開 |
| `/public` | 已確認發布的摘要與連結 | 公開 |
| `/public/representatives` | 學生代表公開聯絡信箱、電話及其他聯絡方式 | 公開 |
| `/report/contact` | 維護本人的公開聯絡方式 | 授權代表；管理員可管理全部有效代表 |
| `/public/attendance` | 已確認、同意公開的代表個人出席率 | 公開 |
| `/public/council` | 議會會議摘要與確認公開的附件 | 公開 |
| `/public/council/attendance` | 議會人員的個人出席率 | 公開 |
| `/council-meetings` | 六寶／歷屆匯入、雲端會議、公開確認與出席核對 | 有效議會成員；建立者／管理員可修改 |
| `/report` | 回報、通知信解析、逐案追蹤、Word、附件歸檔包 | 授權代表 |
| `/report/access` | 授予／撤銷填報資格 | 填報管理員 |
| `/meeting` | 六寶、逐字稿、Word／PDF、人事、Google 歸檔及寄送 | 有效議會成員／指定管理員 |
| `/approval` | 文件送簽、電子印章、版本與歷程、角色管理 | 有效成員；受邀者可接受邀請 |
| `/report/migrate` | 舊站回報搬移說明 | 公開 |

## 開始開發

需要 Node.js 22.13 以上及 npm。專案以 `package-lock.json` 鎖定依賴。

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run dev
```

新環境先建置一次，以產生靜態資產。`npm run dev` 使用 Vite 的本機 Sites 登入模擬；不要把開發伺服器當成正式服務。

測試建置完成的 Worker：

```sh
npx wrangler d1 migrations apply site-creator-d1 --local --config dist/server/wrangler.json --persist-to .wrangler/state
npm run preview:built
```

若既有本機資料庫由另一套遷移工具建立，不要重複套用所有舊遷移；改用新的測試狀態目錄，或只執行尚未套用的 SQL。正式資料由 Sites 部署流程管理。

測試完整角色流程可執行 `node tests/workspace-built.integration.mjs`，它自行使用臨時資料庫。若要在開發頁面使用本機模擬登入，可在不提交的 `.dev.vars` 中設定 `WORKSPACE_ADMIN_EMAILS=["seedy@sites.test"]` 與 `REPORT_ADMIN_EMAILS=["seedy@sites.test"]`；這是本機 Sites 模擬帳號。正式環境只設定真實授權帳號，不能套用本機模擬設定。

## 部署、交接與資料

- [學生代表聯絡方式](docs/REPRESENTATIVE-CONTACTS.md)：公開聯絡頁、本人／管理員維護與停用後移除。
- [議會會議與個人出席率](docs/COUNCIL-MEETINGS.md)：六寶／歷屆匯入、分別公開、逐人計算與備份範圍。
- [排程寄送](docs/SCHEDULED-MAIL.md)：台灣時間、待寄快照、取消／改時間、雲端執行與失敗處理。
- [部署說明](docs/DEPLOYMENT.md)：既有網址更新、設定項目、驗收與回復。
- [交接維護](docs/HANDOVER.md)：換屆、帳號、管理員、Google 與例行維護。
- [資料與搬移](docs/DATA.md)：資料位置、備份、跨網站身分差異。
- [架構與權限](docs/ARCHITECTURE.md)：模組、入口、API、私有靜態資產。
- [驗證紀錄](docs/VERIFICATION.md)：本次實際執行的檢查與驗證界線。
- [安全維護](SECURITY.md) 與 [第三方程式](THIRD_PARTY_NOTICES.md)。

GitHub 儲存原始碼與維護文件；正式資料庫、附件、Google 憑證及個人瀏覽器草稿不在 GitHub。GitHub Pages 無法執行本專案所需的 Worker、身分驗證與資料庫。

目前以 Sites 提供的可信登入標頭與 Cloudflare D1／R2 綁定運作。若日後換成自行管理的主機，需要先完成正式身分驗證介接，再搬移資料；單獨執行 `wrangler deploy` 不等於已安全移轉正式網站。

## 已知行為

- 提交回報只會保存至個人雲端。到第三步「公開範圍及資料歸檔」，填寫公開摘要、確認人及公告負責人，選擇可公開範圍並勾選保密確認，再按「確認並公開摘要」。畫面會列出尚缺的公開條件；完整回報與私人附件不會公開。已提交回報也可選擇「已公開」後儲存；改為「待發布」後儲存可撤下摘要。
- 原回報網站資料保留；新站不會直接覆寫舊站的回報或附件。依搬移說明匯入後須重新核對公開與出席設定。
- 回報區提供完整 ZIP 歸檔包；其 Google Drive 自動上傳功能原站尚未實作，本整合版保留明確的「尚未上傳」狀態。六寶工具的 Google 歸檔／寄送維持既有功能，須由授權承辦人完成 Google 同意。
- Word 直接指定中文標楷體、英數 Times New Roman。PDF 若需重排文字，由瀏覽器使用裝置已安裝的兩種字型，將本份文件用到的字形寫入 PDF，可在其他裝置上閱讀。
- `npm test` 執行可在乾淨專案重現的測試；三份原稿／私有人事比對測試依賴原電腦的來源文件，另見驗證說明。

## 修改流程

建立功能分支 → 修改 → 型別檢查 → 建置 → 測試 → 提交 Pull Request → 管理員審閱 → 部署至原 Sites 專案 → 核對公開及受限頁面。

CI 只負責驗證；不會自動發布正式站、寄信或簽核。
