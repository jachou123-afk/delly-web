# 長頸鹿員工入口

員工以 LINE 帳號驗證身分。首次登入會建立待核准申請並顯示申請代碼。店主在原有報價網站的「員工審核」核准或停用。登入後可查詢現貨庫存和大陸直發報價。核准狀態在每次商品或圖片請求時重新查驗。

## 建置

使用 Node.js 24 執行 `npm test` 和 `npm run build`。Sites 透過 `.openai/hosting.json` 配置 D1。資料表由 `drizzle/` 遷移管理。

## 部署設定

| 位置 | 環境變數 | 用途 |
| --- | --- | --- |
| 員工入口 | `LINE_PORTAL_ORIGIN` | 員工入口的 HTTPS 網域，結尾無斜線 |
| 員工入口 | `LINE_LOGIN_CHANNEL_ID` | LINE Developers 的 LINE Login Web app Channel ID |
| 員工入口 | `LINE_LOGIN_CHANNEL_SECRET` | 對應的 Channel secret，以 Sites 秘密變數保存 |
| 雙站 | `LINE_STAFF_ADMIN_TOKEN` | 店主審核介面專用秘密，兩站設定同一組 |
| 員工入口 | `LINE_CATALOG_SOURCE_ORIGIN` | 原報價站的 HTTPS 網域，結尾無斜線 |
| 員工入口 | `LINE_CATALOG_FEED_TOKEN` | 對應原報價站的 `STAFF_CATALOG_FEED_TOKEN` |
| 員工入口 | `LINE_CATALOG_EDGE_TOKEN` | 存取原私人報價站的 Sites 服務憑證 |
| 原報價站 | `LINE_STAFF_PORTAL_ORIGIN` | 員工入口的 HTTPS 網域，結尾無斜線 |
| 原報價站 | `LINE_STAFF_PORTAL_EDGE_TOKEN` | 員工入口在私人試用期間的 Sites 服務憑證 |
| 原報價站 | `STAFF_CATALOG_FEED_TOKEN` | 員工入口專用唯讀商品資料秘密 |

LINE Developers 的 Callback URL 為員工入口網域加上 `/auth/line/callback`。使用 LINE Login 類型的頻道。上線前用兩組測試帳號確認申請、核准和停用，並確認登出及未核准狀態下的商品和圖片請求被拒絕。公開入口需可被員工與 LINE 回呼開啟，實際商品資料依員工核准狀態授權。
