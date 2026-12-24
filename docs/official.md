# 惜食雷達 V4｜超商官方查詢與驗收

2026 年 12 月 17 日　·　淡江資管三 C 第 2 組　·　開發電腦本機版

[操作手冊](manual.md)　·　[品牌官方資料與門市來源](sources.md)　·　[驗收腳本](../scripts/verify-official.cjs)　·　[連線測試結果](evidence-v4.json)　·　[四項開發及課程規範](quality.md)

## 如何展示

1. 開啟[本機惜食雷達](http://127.0.0.1:5173/#radar)。先指出「到官方查庫存」下方的四筆商品是模擬資料。開啟全家或 7-ELEVEN 的官方說明後，回到原分頁。
2. 切換個人模式，無須允許 GPS。按「查淡江門市」，依序搜「北淡」與「淡大門市」。點店名展開可選取的文字、App 查詢路徑及資料來源。各列「官方說明」連到對應品牌，仍要在 App 內自行核對門市。
3. 切到「附近即期品」。若沒有有效紀錄，官方入口仍在。只有親眼確認商品、價格與停售時間後才使用「記錄」功能。打開外站不會建立現場紀錄或加入配餐。

| 示範模式 | 個人模式無有效商品 |
| --- | --- |
| ![官方入口與示範商品](screens/v4/lookup-390.png) | ![官方入口與空清單](screens/v4/empty-390.png) |

## 本機入口連線測試

使用隔離 Chrome 工作階段，從本機網站點選兩個「官方說明」。核對最終網址、頁面標題、主文件內容及 HTTP 狀態。連線測試只允許這兩頁的 HTML，阻擋圖磚、內嵌影片及其他外站資源。沒有下載庫存、登入或啟動品牌 App。

| 官方頁面 | 桌機 1380 × 950，鍵盤 Enter | 390 × 844，模擬觸控 |
| --- | --- | --- |
| [全家地圖趣](https://nevent.family.com.tw/map/) | HTTP 200 | HTTP 200 |
| [7-ELEVEN i珍食](https://www.7-11.com.tw/event/lovefood/) | HTTP 200 | HTTP 200 |

- 四次開啟都沒有送出 `Referer` 或 `Origin` 標頭，目的頁的 `document.referrer` 為空，`window.opener` 為 null。五個固定 HTTPS 入口與 13 個門市連結都檢查過網址、開啟方式和最小 44 像素高度。網址不加入定位、店名、店號、搜尋內容或本站使用者識別碼。
- 未點連結時，本站不會查詢兩家品牌的商品。開啟外站後，瀏覽器仍需與外站建立連線，品牌網站與 App 各自管理資料與權限。站內地圖另可能向 OpenStreetMap 請求圖磚。
- 另以 HTTPS GET 檢查[全家 App 轉址頁](https://app3.family.com.tw/home/RedirectApp?awq=MjAyMTA2MzAy&type=map_module)與 [Google Play](https://play.google.com/store/apps/details?id=tw.net.pic.m.openpoint&hl=zh_TW)，均回傳 200。[App Store](https://apps.apple.com/tw/app/id1014238801)先回傳 301，轉到同一應用程式的完整網址後回傳 200。此項只驗證網頁回應。
- [全家 FAQ](https://nevent.family.com.tw/map/)說明每 30 分鐘更新。[統一超商](https://www.7-11.com.tw/Company/esg/news_detail.aspx?id=914)說明 OPENPOINT App 內有 i珍食地圖。未查到本組可使用的授權庫存介面，無法據此驗證 10 分鐘內同步的專案目標。

## 回歸測試

| 範圍 | 驗收結果 |
| --- | --- |
| 不同模式與裝置 | Chrome 1380、390 像素連線驗證。另以 Chrome 1380、390、320 像素與 WebKit 390 像素攔截外站回應。展示、未開定位、指定淡江、查無門市及沒有有效商品時都能使用官方入口。未發現水平溢出 |
| 店名與篩選 | 13 筆校園門牌分別對應 6 間全家及 7 間 7-ELEVEN。可從[全家淡水北淡店](screens/v4/family-390.png)及 [7-ELEVEN 淡大門市](screens/v4/seven-390.png)核對路徑、店名與地址。空搜尋可清除條件，回復 13 筆 |
| 500 公尺 | [邊界測試](../scripts/verify-radius.cjs)在 390 與 628 像素使用固定座標。490、499、500 公尺列入，501、510 公尺排除。三枚圖釘均可點選篩選 |
| 原有功能 | [桌機與手機主流程](../scripts/browser-check.cjs)通過照片候選、冰箱增刪改、示範選品、本機 Qwen 配餐、料理步驟與個人現場紀錄。[Chrome 412、WebKit 390 像素](../scripts/verify-mobile.cjs)通過觸控、拍照選檔、換菜、門市搜尋、密集圖釘選店及模擬定位成功與失敗 |
| 自動化測試 | 前端 20 項、後端 194 項通過，TypeScript 檢查及正式建置成功。瀏覽器測試另計 |

### 重現測試

先依 [README](../README.md) 啟動本機 AI 版並設定 Playwright、Chrome 及 WebKit。以下指令在專案根目錄執行，保留空白的 `OFFERS_FEED_URL`。測試使用隔離的瀏覽器工作階段，報告及截圖存入各自的目錄。

```sh
OPEN_OFFICIAL=1 CAPTURE_DIR=test-results/official node scripts/verify-official.cjs
WIDTHS=1380,390,320 CAPTURE_DIR=test-results/v4-dry node scripts/verify-official.cjs
WEBKIT=1 WIDTHS=390 CAPTURE_DIR=test-results/v4-webkit node scripts/verify-official.cjs
CAPTURE_DIR=test-results/v4-radius node scripts/verify-radius.cjs
TEST_AI=1 WIDTHS=1380,390 CAPTURE_DIR=test-results/v4-regression node scripts/browser-check.cjs
CAPTURE_DIR=test-results/v4-mobile node scripts/verify-mobile.cjs
```

## 實機與交付限制

仍需在實體 iPhone 和 Android 確認已安裝、未安裝 App 兩種情況，測試轉址、手動開啟、返回原分頁、定位權限與現場資訊。這次沒有取得門市即時庫存、實地確認供應或完成外網部署。正式提交前依[期末交付清單](acceptance.md)核對網址、GitHub 權限、帳密、PDF 及實機影片。
