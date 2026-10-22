# 維護規則

- 先讀 README、docs/ARCHITECTURE.md、docs/DEPLOYMENT.md。
- 保留 `.openai/hosting.json` 的既有 project_id、DB、BUCKET，除非使用者明確要求遷移網站。
- 公開入口可匿名；填報、六寶、人事、簽核及直接資產網址都要伺服器授權。
- 不提交正式資料、OAuth 憑證、加密金鑰、私人草稿、私人原始人事表或備份。
- 不變更核章本人、順序、角色、版本與完整性校驗規則來繞過測試。
- 模板使用原公版。改模板或公開投影前核對使用者要求及相應測試。
- 執行 `npm run typecheck`、`npm run build`、`npm test`。三項本機來源稽核另見 docs/VERIFICATION.md。
- 測試不能對正式郵件收件人寄信，也不能代替真實人員執行正式核章。
- 這份規則不要求委派子代理；依使用者實際需求執行。
