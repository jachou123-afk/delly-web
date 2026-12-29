# 雲端報價查詢

「大陸直發」搜尋框同時查詢已核准的批發商品及店主專用的雲端原表。雲表資料只供店主查價，不會加入選品、員工查詢或對客報價。搜尋可輸入廠商貨號、BGD 編號、NO、品名或規格。保留不同來源、規格、時間及毛利層級，停用表僅供查考。原表沒有可確認的報價時顯示待確認。

## 更新方式

由有權讀取原表的店主執行同步。這是按次更新，不會在瀏覽頁面時取得 Drive 授權。

1. 透過已授權的 Google Drive 列出現有與新增商品報價試算表，連同舊版與 no2 兩份半自動表分開查核。排除訂單、維修、月結、匯入暫存、微信原文、系統設定與其他非商品來源。Google Sheets 逐分頁讀取 FORMATTED_VALUE。Excel 僅採可核對的工作表與欄位。不要寫回來源。讀取不完整時保留原索引。
2. 在儲存庫外建立暫存目錄。inputs.json 是來源陣列，單筆含 i（工作檔整數索引）、id（雲端檔案 ID）、label（顯示名稱）、s（依原分頁索引排列的 [分頁 ID, 名稱, 列數, 欄數] 清單）。Excel 設 xlsx 為 true。半自動分別設 mode 為 legacy 與 no2。連續報價區塊可設 layout 為 same 或 hybrid。每份 wb編號.json 存 [分頁索引, 二維字串陣列] 清單，空列保留。hant.json 為簡轉繁查詢對照字典。另可用 labels.json 補足已人工核驗的圖上貨號，每筆依序提供檔案 ID、分頁 ID、列號、規格化品名、規格、圖上貨號。位置、品名、規格皆須相符。
3. 執行 node tools/build-cloud-quotes.mjs <暫存目錄>，檢查 stats.json 未命中的分頁、重複與目錄對應。抽驗不同格式、缺重量、停售、規格與重複貨號。禁止把下載檔、識別清單或完整輸出加入 Git。原表新增欄位時先核對格式。
4. 從店主登入的同站工作階段 HEAD /api/owner/quotes 取得 ETag。僅首次 404 使用 If-None-Match 星號，更新則用 If-Match 原 ETag，PUT 同一路徑，Content-Type application/json、X-Quote-Import v1，本文為 export.json。檔案只寫入私人 STOCK_MEDIA 的 quote-search/v1/current.json。版本不符、來源減少或筆數異常下降會拒絕更新。重讀 GET 全文與本次輸出逐位元組比較，再驗證既有 BGD 與廠商貨號，查核後清除工作檔。
5. 變更程式時跑 node tools/test-cloud-quotes.mjs 及 node tools/build-site-worker.mjs。保留登入權限、目錄審核、原圖和選品流程。一般資料更新無需重新發布網站。
