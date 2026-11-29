# 長頸鹿內部報價系統

手機優先的批發目錄。客戶端位於 `dist/client`，提供分類、商品搜尋、日期排序、單品網址、分享及 LINE 詢價文字。正式 LINE 入口確認前，使用複製詢價內容。

## 大陸直發與現貨庫存

首頁是大陸直發，標示無本地現貨，沿用單價、箱入數和整箱估算。頁首「現貨庫存」開啟 `/?mode=stock`，使用同一個大圖與列表版型，提供「迷你機」、「標準台／大4格機」、「標準台以上」及「正版授權」篩選，可搜尋貨號、品名及相簿分類。現貨商品連結加入 `sku`，原直發商品連結使用 `p`。

現貨目錄以 ERP 貨號對應已核對的報價與相簿分類。列表與商品詳情共用「數量、單價、庫存」欄名，每檔實際報價用一行顯示。來源標明其他數量須詢價時顯示「其他數量」「請洽詢」。

庫存欄由 Worker 向採購訂貨工作台的 `/api/internal/catalog-stock` 讀取 NAS 同步的 ERP 全倉快照。請在 Sites 伺服器設定現貨站專用唯讀服務密鑰 `PROCUREMENT_INVENTORY_TOKEN`。每次讀取只查詢現貨目錄的貨號，回傳已核對的庫存數量和快照時間。有指定款式時須精確對到該款。查無對應庫存時以破折號顯示。

用 `node tools/import-stock-catalog.mjs <現貨來源 JSON>` 核對同貨號照片檔名、SHA-256、現貨資料和報價後產生私用索引與圖片。`albumCategory` 依正式相簿目錄核對，可用 `mini`、`standard4`、`standard-plus`、`licensed`。未核對的商品以「相簿分類待確認」保留在「全部」。`gallery` 可依順序加入已核對的 `{ image, imageSha256 }` 附圖，檔名由 `<貨號>-02.webp` 起。建置 Worker 會包入索引，`/api/stock-products` 僅供網站擁有者登入後讀取。GitHub 程式分支保存空白索引。

商品可用 `storage: 'r2'` 將照片存在同站的私人 `STOCK_MEDIA` 儲存空間。匯入前以 `PUT /api/internal/stock-media/<SHA-256>.webp` 放入驗收照片，使用 Sites 服務授權及臨時 `STOCK_MEDIA_UPLOAD_TOKEN`，並在批次完成後移除上傳金鑰。瀏覽器以登入的擁有者身分讀取照片。核對完成的尺寸、包裝等資訊可透過 `specs` 陣列提供 `{ label, value }`，顯示於商品詳情。

## 玩具分類搜尋試用

在「玩具」分類點「試用商品搜尋」，會在原批發目錄版型開啟 `/?trial=toys`，沿用大圖、報價及 LINE 操作。試用限定「玩具」分類由新到舊前 10 款，在原搜尋欄輸入品名、NO、商品編號或已核對的供應商貨號。每列的「原表」連到同款雲表列，點圖或品名可開啟既有商品頁。

`tools/build-product-search.mjs` 以目錄及兩份唯讀的來源清單核對這 10 款，使用試算表、分頁 ID 和 NO 綁定商品。建置命令為 `node tools/build-product-search.mjs <兩表來源設定 JSON> dist/client/catalog-data.js worker/internal-product-index.js`。來源設定包含 `checkedAt` 及 `sources.legacy`、`sources.no2`，各來源提供 `label`、`spreadsheetId` 和相對路徑 `file`。每筆來源資料包含 `no`、`name`、`sheetId`、`tab`、`row`，可填已核實的 `code`、`supplierSku`、`date`。

這 10 款索引僅由網站擁有者登入後經 `/api/product-search` 讀取。GitHub 程式分支提供空白索引模組。

## 產生與驗收

1. 依 no2 的實際分頁 ID 與 NO 核對報價、計價單位、箱入數、商品規格和驗收主圖。店主指定歷史原表的批次同樣查核，並以原表的同款 15% 報價為準。網站售價無條件進位到整元。例如 NT$120.4 顯示 NT$121，NT$120.0 顯示 NT$120。
2. 呼叫 `buildCatalogDraft(rows, previousDraft)` 更新內部草稿。同一來源與 NO 保留同一商品網址，歷史原表另外傳入 `spreadsheetId`。暫緩、規格待確認或驗收未通過的列送入最新狀態，既有草稿才會移除該項。
3. 讓店主確認一批商品的 `reviewId`，再呼叫 `exportReviewedCatalog(draft, reviewedIds)`。售價、欄位、圖片內容或附圖順序改變時，必須重新確認。圖片雜湊以實際供目錄展示的檔案計算。
4. 將匯出的陣列寫成 `dist/client/catalog-data.js` 的 `window.catalogProducts = [...];`，把通過對外展示檢查的圖片放在 `dist/client/images/`。套用任一對外版本前由店主核准。

可在草稿來源的商品列加上 `specs`，依展示順序傳入已查證的客用規格，例如 `[{ label: '商品尺寸', value: '10 × 8 公分' }]`。原本沒有規格的草稿可傳入空清單並沿用既有核准。新增、移除或修改已展示的規格須重新確認。待核對事項請留在內部的 `specNotes` 或 `specsPending` 欄位。

`image` 為主圖。可透過 `galleryImages` 依展示順序加上已驗收的附圖，使用互不重複的 `./images/...` 路徑。內部欄位 `galleryImageSha256s` 依相同順序和數量傳入各張檔案的 SHA-256。公開目錄使用圖片路徑，雜湊留在內部草稿。

整箱毛重留在內部資料，外箱尺寸可列於客用規格。

圖文尺寸只有些微差異時，以已核對的報價文案為準。商品頁呈現採用的尺寸，待確認、待核對及未提供等資訊留在內部。

商品列的 `name` 傳原品名。來源明載「正版」或「正版授權」時傳 `licensedLabel: true`，明載「帶雷標」或「帶鐳射標」時傳 `laserLabel: true`。草稿依勾選的來源標示加上「【正版】」、「【帶雷標】」或「【正版・帶雷標】」。兩個標示各自核對，雷標只用來產生「帶雷標」。

目錄保留「正版帶雷標」、「玩具」、「生活用品」，可依實際商品用途增設分類。來源同時明載正版及雷標時，商品歸入「正版帶雷標」。其他商品可依用途歸入「車模與遙控車」、「吊飾與掛件」、「娃娃與毛絨」、「3C與小家電」等有實際上架商品的分類。

正式 no2 維持唯讀。GitHub 的程式分支提供空白資料檔。已確認的客用商品資料與主圖隨網站版本發布，LINE 廣告可使用相同的商品頁連結。

## 私人報價與 LINE 文案測試

測試版以 Sites 擁有者限定權限使用。每款可在 10% 至 20% 之間試算，預設 15%。下拉的數字為售價毛利率，依雲表報價規則取至小數一位，再無條件進位到台幣整元。

用 `tools/build-line-ad-templates.py` 讀取已驗收的目錄欄位，沿用採購專案的 LINE 文案函式。用 `tools/build-owner-quote-tools.mjs` 合併模板和經雲表唯讀驗證的各檔售價。生成的 `dist/client/owner-quote-tools.js` 僅放入擁有者測試部署，GitHub 程式分支只保存空的資料檔。雲表成本留在內部資料來源。

要恢復公開瀏覽時，先在私人狀態部署已驗收的一般目錄版（此輪對應到 Sites 的第 32 版），確認測試資料的網址已移除後，再依店主指示變更公開權限。

## 廣告選品

勾選可跨分類、搜尋與日期排序保留。送出待審時，Worker 依當下的商品與毛利率建立每款的售價、單位、箱入數、主圖、附圖、連結及 LINE 草稿，寫入 Sites D1。重送同一批可取回已保存的結果。

每個待審批次可下載一份 ZIP 圖文包，依保存的品號、圖片順序和 LINE 草稿組出資料夾。圖檔透過同站資產綁定讀取，保留已驗收的原有檔案格式，單包上限 32 MiB。

ZIP 省略清單記在 `worker/ad-cover-overlap.js`，每筆須核對同一商品、完整首圖與附圖的來源或畫面重合證據。可補充的新角度、較高解析度細節與無法確認的圖片保留。建置會以圖片內容雜湊挑出有效的配對，匯出時再檢查批次保存的首圖及附圖是否吻合。

準備 Worker 發布稿時，用 `node tools/build-site-worker.mjs`。Sites 擁有者專用部署須使用 `CATALOG_OWNER_EMAIL` 環境秘密及 `DB` 綁定，資料表由 `drizzle/` 遷移建立。筆電的讀取及判斷流程見 [筆電 Agent 廣告選品交接](./LAPTOP_AGENT.md)。
