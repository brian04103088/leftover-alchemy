# 剩食鍊金術 V5.1（Leftover Alchemy）

淡江大學資管三 C 第 2 組｜系統分析與設計期末專題

先用冰箱裡快到期的食材決定今天煮什麼，需要時再找附近 500 公尺內能搭配的即期品。專為外宿學生與小資租屋族打造的繁體中文 Mobile-first Web App，**$0 成本（全本機免費模型）、無須註冊或付費 API 金鑰**。

## 專題核心亮點一覽

| 面向 | 實作成果與驗證證據 |
| --- | --- |
| **四大核心模組** | ① 首頁「今晚先救哪一樣？」效期優先推薦與飲食條件篩選 ② **我的冰箱** AI 拍照入庫與 CRUD ③ **惜食雷達** 500m 篩選、淡江 13 門市門牌與官方查詢入口 ④ **AI 鍊金室** 5 種偏好配餐、營養估算與烹飪後原子扣庫存 |
| **免費本機 AI 辨識** | 本機 ONNX Runtime 執行 **CLIP ViT-B/32**（38 種食材、單次最多 4 張、照片不上雲也不寫入資料庫）；28 張實拍對照將非食材誤判由 `6/11` 降至 `1/11`（詳見[照片小樣本測試](docs/vision-evaluation.md)） |
| **互動 3D 與行動體驗** | 即時繪製 3D 鍋具／冰箱／門市／料理場景（支援拖曳、暫停、Web Worker 與 Reduced Motion）；內建 PWA 靜態外殼快取（`sw.js`，略過 `/api/*`）與手機窄螢幕防遮擋版面 |
| **資料精準與合規設計** | MySQL 經緯度升級為 `DECIMAL(16,13)` 修正 500m 浮點邊界誤差；現場觀察採 10 分鐘時效自動清理；合規提供全家地圖趣與 7-ELEVEN i珍食官方查詢指引，不爬蟲也不混充官方庫存 |
| **系統分析與自動化驗證** | 備妥 **9 類共 14 張系統圖表**（[系統設計與圖表](docs/design.md)）；**319 項自動化測試全數通過**（後端 Pytest 270 項 ＋ 前端 Vitest 49 項），另含唯讀隔離、鍵盤無障礙與跨瀏覽器腳本 |
| **開箱即用與資料保護** | 免登入匿名 Cookie 隔離（示範模式／個人模式雙冰箱獨立），烹飪扣庫存具 `request_id` 冪等防呆；系上 Container 正式入口網址請見期末報告第一頁 |

**獨立唯讀驗收請直接開啟 `#preview`（本機為 [http://localhost:5173/#preview](http://localhost:5173/#preview)）**。保留網址最後的 `#preview`，畫面會顯示「V5.1 · 唯讀體驗」。可修改模擬豆腐效期、試填三家虛構門市的紀錄、調整料理用量和試算餘量。留在此頁不會載入帳戶冰箱、建立示範食材或送出 API 請求。一般首頁首次進入會建立示範庫存，並註冊 Service Worker（`sw.js`）快取靜態外殼以支援離線冷啟動（不快取 `/api/*`）。

[V5 操作驗收與測試證據](docs/tonight.md)　·　[V4 官方查詢與驗收](docs/official.md)　·　[四項開發與課程驗收](docs/quality.md)　·　[操作手冊](docs/manual.md)　·　[系統設計與圖表](docs/design.md)　·　[API 與資料契約](backend/README.md)　·　[門市資料來源](docs/sources.md)　·　[實地觀察資料](docs/observations.md)　·　[照片小樣本測試](docs/vision-evaluation.md)　·　[測試紀錄與交付清單](docs/acceptance.md)

![首頁與今晚的效期推薦](docs/screens/v5/home-1380.png)

## 學校 Container 部署（無 Docker-in-Docker 環境）

本專案已支援系上 Container 的分開環境變數（`DB_HOST`、`DB_PORT`、`DB_USER`、`DB_PASSWORD`、`DB_NAME`，由 `backend/database.py` 以 SQLAlchemy `URL.create` 安全組合）以及零依賴靜態前端服務（Port `3000`）與 FastAPI 後端（Port `8000`）：

```sh
# 於系上 Container 內的專案目錄執行（需先建立不含於 Git 的本機 .env）
sh scripts/run_container.sh start
sh scripts/run_container.sh status
```

`run_container.sh` 會以自我修復迴圈在背景維持後端（`8000`）與前端（`3000`）運行，若任一程序異常中止會自動於 2 秒後重啟並記錄時間戳。

## 啟動本機版

先啟動 Docker，確認有 Docker Compose v2.20 以上及 Python 3。在含有 `compose.yaml` 的專案根目錄執行下列指令。

```sh
sh scripts/start.sh --ai
```

上述指令會啟用本機照片辨識及 AI 配餐。首次安裝須連網取得映像、套件、約 89 MB 的 CLIP 影像模型及約 491 MB 的 Qwen 配餐模型。兩個模型都會比對 SHA-256。腳本在缺少 `.env` 時才產生兩組隨機密碼，保留已存在的設定。若想省下配餐模型的下載和運算，可執行 `sh scripts/start.sh`，使用本機照片辨識及內建食譜庫。兩種啟動方式均可用於免費展示。

- **入口**為 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)，僅限啟動容器的電腦。若調整過連接埠，請使用腳本最後印出的網址。
- **今晚先救哪一樣？** 首頁先選飲食條件，按「下一步，看附近」或「直接配餐」。在食譜按「跟著煮」，完成後可以修改實際用量。只有「確認扣除庫存」會扣減，另購品不會扣除。詳見[操作手冊](docs/manual.md)。
- **示範**可先按「惜食雷達」→ 蘑菇右側的「＋」→「前往鍊金室」→「湯品」→「開始鍊金」→「跟著煮」。第一次進入已有四筆示範食材，門市及商品為模擬資料。
- **查超商庫存**可直接開啟[惜食雷達](http://127.0.0.1:5173/#radar)的「到官方查庫存」。兩種模式都能查看全家地圖趣與 7-ELEVEN i珍食的說明，再到品牌 App 核對門市。本站不顯示官方庫存。
- **個人使用**可從右上角切換「個人模式」。可手動輸入或拍照，確認後才建檔。欲查看校園周邊門牌，可開啟「惜食雷達」→「查淡江門市」。不提供定位也能配餐。
- **一般本機版**免登入，採匿名 Cookie。每種模式的冰箱獨立，沒有管理者畫面。更換瀏覽器或清除 Cookie 後無法自動存取原冰箱。

AI 版可用以下指令查看狀態、暫停、重新啟動。基本版請省略 `-f compose.ai.yaml`。停止容器會保留 MySQL 資料卷。變更程式或設定後請再執行啟動腳本。

```sh
docker compose -f compose.yaml -f compose.ai.yaml ps
docker compose -f compose.yaml -f compose.ai.yaml stop
docker compose -f compose.yaml -f compose.ai.yaml start
```

### 選配課程驗收入口

使用 `sh scripts/start.sh --ai --review` 可在同一個網站入口啟用測試帳密。一般開發時省略 `--review`，會恢復免登入。維持驗收版時，管理容器的指令須在 `ps`、`stop` 或 `start` 之前另加 `-f compose.review.yaml`。

1. 啟用驗收版需要 Apache 的 `htpasswd` 工具。第一次由[初始化程式](scripts/init_review.py)個別產生隨機密碼，帳號和密碼分別存放在本機 `.review/credentials.txt` 前兩行。下次啟動會保留原設定。借用電腦時可用無痕視窗驗收。
2. [驗收設定](compose.review.yaml)只將密碼雜湊檔及 Nginx 設定掛進 web 容器，透過 HTTP Basic 保護前端和同源 API。登入可用所有一般功能。每個瀏覽器的冰箱仍各自獨立。
3. 對外提供驗收網址時僅公開 HTTPS 網站，封閉直接連線至後端及資料庫的途徑。驗收帳密只填入繳交給教師的報告，勿使用個人、資料庫或主機密碼。不要把 `.review/` 放入 Git、公開壓縮包或靜態網站。
4. 現有主機實測時，可保留免登入開發版。先依下方設定瀏覽器測試工具，再執行 `python3 scripts/init_review.py` 和 `node scripts/verify-review.cjs`。腳本會在隨機本機埠開一個暫時 web 容器，測試未登入及已登入情境後移除。

### 無法啟動時

1. 用上述 `ps` 確認 db、api、web 都健康，使用 AI 版時另查 planner 是否運作，再查看 [API 健康檢查](http://127.0.0.1:5173/api/health)。若已改埠，請同步調整網址。
2. 若連接埠占用，修改 `.env` 的對應埠再重啟。已初始化的 MySQL 資料卷需使用原密碼，請保留本機的 `.env`。
3. 若容器在建置時無法下載模型，可在可連線的主機先執行 `python3 scripts/setup_vision.py`，AI 版另執行 `python3 scripts/setup_planner.py`，再重跑啟動腳本。程式會重用已驗證的本機檔案。
4. 查看錯誤可用 `docker compose logs --tail 40 api web`。請勿公開含密碼、位置、照片或其他個資的紀錄。

## 架構與設定

| 層面 | 本機配置 | 對應程式 |
| --- | --- | --- |
| Web App | React 19、TypeScript、Vite、Nginx，主機 5173 | [前端](frontend/src/main.tsx)、[3D 場景](frontend/src/Scene.tsx) |
| API | Python 3.12、FastAPI、SQLAlchemy，主機 8100 | [入口](backend/main.py)、[庫存與資料表](backend/database.py) |
| 資料庫 | MySQL 8.4，主機 3307，容器內 3306 | [Docker Compose](compose.yaml) |
| 雷達 | Leaflet、500 公尺篩選、選配共享來源每 3 分鐘同步、10 分鐘資料時限 | [雷達](backend/radar.py)、[地圖](frontend/src/OfferMap.tsx)、[官方查詢指引](frontend/src/OfficialLookup.tsx) |
| 辨識與配餐 | ONNX Runtime、38 種辨識標籤、112 組食材與份量規則 | [照片辨識](backend/vision.py)、[食譜與營養](backend/kitchen.py) |
| 選配 AI | CPU 上執行 Qwen2.5 0.5B。模型服務只連內部網路，不對主機開放連接埠 | [協作規劃](backend/agents.py)、[AI 容器](compose.ai.yaml) |

- [各頁 3D 場景與料理成品](docs/screens/scenes-v3.png)以幾何、深度緩衝及光照即時繪製，支援拖曳、方向鍵與暫停。可用時透過 Web Worker 在背景繪圖。未支援的瀏覽器由主執行緒繪製。持續繪製耗時偏高時會自動降低畫布解析度。
- 拍照時可依序辨識最多 4 張照片，數量和保存期限由使用者核對。AI 版由同一個 Qwen 模型依序負責食材搭配、料理規劃和配餐複核。模型無法完成時改用內建食譜庫。兩種方式都受庫存、份量、做法與營養規則限制。介面標示採用的方案，可選 5 種偏好及 1 至 4 人份。按「換一道」可沿用食材和偏好，輪替可行做法。
- 個人模式可查看淡江周邊的 13 個門牌點位，並自行記錄現場看到的折扣。紀錄只供本人查詢，10 分鐘或販售期限到達即失效。共享的 `OFFERS_FEED_URL` 預設留空。可指定[授權 JSON 快照](backend/README.md)或設成 `local:observations` 讀取[實地紀錄 CSV](docs/observations.md)。沒有內建即時連鎖店庫存。查詢或生成食譜時會重新檢查可用性。
- 校園查詢使用固定中心，瀏覽器毋須傳送座標，校園地圖使用 OpenStreetMap 圖磚。主動允許 GPS 後座標會傳給本站進行附近查詢，不寫入庫存表。GPS 地圖預設顯示相對位置，手動載入街圖才會向 OpenStreetMap 請求附近圖磚。個人照片及食譜不存入資料庫。
- 另有預設關閉的 Ollama 與 Gemini 介面。開啟會把照片或食材資訊送往所選服務，雲端方案可能產生費用。免費展示保持本機設定即可。

### 環境與交付範圍

以 [環境變數範例](.env.example) 為準。三個本機埠並非系上指定值。若採系上主機，公開前須依系上核定值設定 `FRONTEND_PORT`、`BACKEND_PORT`、`MYSQL_PORT`，規劃 HTTPS 入口與 `WEB_BIND`，並在 HTTPS 環境設定 `COOKIE_SECURE=1`。預設僅綁定 127.0.0.1，前端透過同源 `/api` 存取後端。資料庫維持在受限網路。請勿將 `.env`、`.review/`、模型權重、使用者資料、門市紀錄或密鑰提交到 Git。

目前這份程式可在本機執行，未公開部署、推送至 GitHub 或繳交。學校要求的可對外測試網址、實機驗收、PDF 和操作影片仍待完成。

## 開發測試

下列為獨立執行的開發檢查。Python 使用 3.12，前端建置環境採 Node.js 24 與 pnpm 11.25.0。日常操作網站只需要前述啟動流程。

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python -m pytest -q
cd frontend
pnpm install --frozen-lockfile
pnpm test
pnpm build
cd ..
```

瀏覽器測試請先用 `sh scripts/start.sh --ai` 啟動本機容器，保留空白的 `OFFERS_FEED_URL` 及本機辨識模式。需另有 Google Chrome 及 Playwright。以下將測試工具放在暫存目錄。一般操作測試會在本機資料庫建立獨立匿名測試冰箱，唯讀測試只開啟獨立靜態頁面。畫面存到 `test-results/`。

```sh
tools_dir=$(mktemp -d)
npm install --prefix "$tools_dir" --no-save playwright
export NODE_PATH="$tools_dir/node_modules"
TEST_AI=1 node scripts/browser-check.cjs
node scripts/verify-390.cjs
node scripts/verify-radius.cjs
node scripts/verify-official.cjs
node scripts/verify-keyboard.cjs
node scripts/verify-readonly.cjs
node scripts/verify-tonight.cjs

# 以下兩項使用 --ai 版本，需有本機 Chrome 與 Playwright WebKit
"$tools_dir/node_modules/.bin/playwright" install webkit
node scripts/verify-mobile.cjs
docker compose -f compose.yaml -f compose.ai.yaml exec -T api python - < scripts/verify-planner.py
```

僅查唯讀入口時，設定好 Playwright 後單獨跑 `node scripts/verify-readonly.cjs` 即可。其餘腳本可建立隔離的測試資料。`verify-tonight.cjs` 會在自己的測試冰箱執行新增、修改與確認用量，並移除測試的現場紀錄。變更食材別名或飲食條件後，請從根目錄以後端虛擬環境執行 `python -m backend.diet` 重新產生前端食材表。

基本版請移除 `TEST_AI=1`，並省略最後兩項 AI 專用檢查。預設攔截外部圖磚，若要測試連線地圖，可在 `node scripts/browser-check.cjs` 前加上 `ALLOW_MAP_TILES=1 WIDTHS=1380`。若已改埠，先匯出對應的 `FRONTEND_PORT`。

官方入口測試預設離線模擬外站。執行 `OPEN_OFFICIAL=1 node scripts/verify-official.cjs` 可實際開啟兩家官方說明頁的 HTML 文件，詳見[測試範圍](docs/official.md)。

如要重做門市資料比對，請見[門市核對步驟與資料下載連結](docs/sources.md)。

已建置 API 映像且本機已有 `mysql:8.4` 時，也可執行 `sh scripts/verify-mysql.sh`。它在暫時容器驗證舊版欄位升級、500 公尺邊界和並行扣庫存，不連線到網站的資料庫。

## 資料及模型來源

- [食藥署食品營養成分資料集](https://data.gov.tw/dataset/8543) 採政府資料開放授權條款第 1 版。代表樣品編號列於料理程式各品項旁。食材別名、每件重量及每人份量由本專案估算，結果不含調味料。
- [Xenova CLIP ViT-B/32](https://huggingface.co/Xenova/clip-vit-base-patch32) 提供量化模型。[下載程式](scripts/setup_vision.py) 固定版本與檔案雜湊，`backend/labels.npz` 存放文字特徵。
- [Qwen2.5-0.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) 由[配餐模型腳本](scripts/setup_planner.py)安裝，透過 [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/docs/docker.md) 執行。
- 地圖圖資由 [OpenStreetMap 貢獻者](https://www.openstreetmap.org/copyright) 提供。地圖與即期庫存資料來源各自獨立。
