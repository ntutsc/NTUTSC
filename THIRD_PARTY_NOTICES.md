# 第三方程式與素材

NPM 相依套件及版本記錄於 package.json／package-lock.json，使用時遵守各套件授權。

既有瀏覽器程式包含 JSZip、pdf-lib、fontkit、PDF.js，授權或來源說明分別保留在 vendor 目錄。Sites Vite 整合的授權保留於 build/sites-vite-plugin.LICENSE。

Word 匯出測試使用 @xmldom/xmldom 0.9.12；測試用來源及 MIT LICENSE 保留在 tests/vendor/xmldom，讓乾淨專案可重現測試。這不是正式瀏覽器下載資產。

品牌圖、公版文件、規章與原有人事名冊來自使用者提供的既有專案；本次整合不替這些素材新增開源授權。內部名冊需維持權限限制。標楷體、Times New Roman 等字型檔未打包。
