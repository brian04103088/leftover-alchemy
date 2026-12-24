# 剩食鍊金術 V5.0｜系統分析與設計素材

[唯讀體驗、正式操作與驗收證據](tonight.md)　·　[使用手冊](manual.md)

本檔供小組核對程式、整理期末報告與安排驗收。圖表依目前的 [HTTP 契約](../backend/README.md)、[資料模型](../backend/database.py)、[即期品同步](../backend/radar.py)、[料理服務](../backend/kitchen.py) 與 [容器設定](../compose.yaml) 繪製。圖中列出的選配服務和建議時程，不代表已取得門市授權、完成對外部署或達成效益指標。

## 1. 使用情境與系統邊界

外宿學生或租屋族想先用掉冰箱裡的食材，也希望知道附近是否有適合搭配的即期品。以番茄和雞蛋為例，使用者可以只用庫存配餐，也可以查看附近的蘑菇、選取後再取得料理建議。**冰箱食材是必要輸入，附近商品可自由選取。**

- 首頁按效期、飲食條件和可用庫存推薦最多四筆食材。到期日未知者可手選，已過期者不可配餐。[唯讀體驗](../frontend/src/Preview.tsx)使用本頁模擬資料，獨立於登入識別與冰箱初始化。
- 個人冰箱保存使用者確認過的食材、數量、單位和選填效期。拍照辨識或產生食譜均不會自動改動庫存。
- 個人模式採瀏覽器匿名識別，使用者可選瀏覽器定位或「查淡江門市」指定中心。展示模式使用另一個冰箱，首次進入且該冰箱為空時，前端會放入範例食材供試用。查詢中心固定在淡江大學附近，門市與商品皆為虛構範例。
- 雷達在兩種模式提供[超商官方查詢指引](official.md)。網頁以固定 HTTPS 連結開啟品牌說明，由使用者在品牌 App 核對門市。這條路徑無須本站定位，不向本站回傳庫存。
- 個人雷達可顯示本人現場紀錄與選配的共享快照。校園門市目錄收錄 13 個門牌點位（7 間 7-ELEVEN、6 間全家），供實地訪查。詳見[來源、授權和查核限制](sources.md)。門牌、活動介紹與地圖均不能證明店家目前有庫存。金流、保留商品、代購配送及回寫店家庫存皆在系統範圍外。

### 使用案例圖

以 Mermaid 流程圖表示角色、橢圓形使用案例與系統邊界。連線表示參與關係。UC01 和 UC02 可以接續操作，也可直接手動執行 UC02。

```mermaid
flowchart LR
    person["外宿學生／租屋族"]
    subgraph app["剩食鍊金術 Web App"]
        direction TB
        u1(["UC01 拍照辨識食材"])
        u2(["UC02 查看與維護冰箱庫存"])
        u3(["UC03 查詢即期品及維護現場紀錄"])
        u4(["UC04 取得食譜建議"])
        u5(["UC05 同步即期品資料"])
        u6(["UC06 核對料理用量與更新庫存"])
    end
    person --- u1
    person --- u2
    person --- u3
    person --- u4
    person --- u6
    u1 --- model["選配外部模型服務"]
    u4 --- model
    u3 --- geo["瀏覽器定位／地圖圖磚服務"]
    u3 --- official["超商官方說明頁"]
    u5 --- partner["獲准讀取的快照或團隊紀錄"]
```

UC05 由 API 程序內的排程工作觸發。初版分析圖列出的外部排程器，在現有部署中已改由內部工作負責。UC01 和 UC04 都能採用本機方案，外部模型僅在設定後參與。

| 案例 | 開始條件與主流程 | 替代流程或失敗處理 | 結束時的資料 |
| --- | --- | --- | --- |
| UC01 拍照辨識 | 一次選擇最多 4 張照片，前端逐張轉 JPEG 送出。後端清除 EXIF 並辨識。使用者手填每項實際數量 | 無結果、照片無效或模型忙碌時，重拍或手動輸入 | 畫面中可修正的草稿 |
| UC02 維護庫存 | 讀取當前冰箱，編輯後確認，後端驗證欄位與資料歸屬 | 無效欄位需修正。取消不寫入。已用完的食材用刪除操作 | 新增、更新或移除指定項目 |
| UC03 惜食雷達 | 個人模式選中心點後可依門市記錄現場商品、移除自己的紀錄，或從有效清單挑選商品 | 未選中心或沒有有效商品仍可開啟官方說明。選好中心即可查看門市 | 短期私人紀錄與當次商品選擇 |
| UC04 取得食譜 | 選取可用庫存、選填的即期品、料理偏好及 1 至 4 人份，伺服器重查後配餐 | 無庫存需先建檔。即期品已失效要重新選取或移除。選配模型無法配餐時使用本機規則 | 當次顯示材料、步驟、時間與每人營養估算 |
| UC05 同步來源 | 設定來源後定時讀取完整快照，驗證後於同一交易內更新門市及品項 | 來源或寫入失敗時保留原快取，查詢照常排除過舊資料 | 成功時替換快照，合法空清單會清空可售品項 |
| UC06 確認用量 | 完成料理，核對預計量，按原單位輸入實際用量並確認 | 取消不寫入。任一筆失效就整批拒絕。相同請求重送只讀取結果 | 更新庫存餘量及防重送摘要 |

選擇「換一道」會再次執行 UC04。前端沿用仍可用的食材與偏好，另附上一次的做法及輪替次數。後端重查庫存、期限與距離後，在可行清單中移到下一種做法。沒有替代做法時隱藏按鈕。配餐失敗會保留上一份結果。每次配餐的用量、另購金額、營養估算和料理步驟都由程式根據實際採用的食材計算。

## 2. 系統架構圖

```mermaid
flowchart LR
    subgraph client["瀏覽器"]
        ui["React 操作介面"]
        canvas["3D 動畫"]
        map["Leaflet 地圖"]
        ui --> canvas
        ui --> map
        map --> directory["13 筆門市位置"]
    end
    map -.-> tiles["OpenStreetMap 圖磚"]
    ui -.->|"使用者點選固定網址"| guide["品牌官方說明與 App 入口"]
    ui -->|"同源 API"| api
    subgraph server["FastAPI 應用程式"]
        api["驗證與路由"]
        api --> inventory["庫存與私人紀錄"]
        api --> usage["確認料理用量與重送核對"]
        usage --> orm
        api --> radar["附近即期品"]
        api --> photo["照片辨識"]
        api --> cook["配餐與營養估算"]
        photo --> clip["本機 CLIP"]
        inventory --> orm["SQLAlchemy"]
        radar -->|"個人"| orm
        radar -->|"展示"| fixture["模擬資料"]
        job["共享快照同步"] --> orm
        cleanup["私人紀錄清理"] --> orm
    end
    orm --> db[("SQLite 或 MySQL")]
    job -.-> feed["JSON 或團隊 CSV"]
    photo -.-> models["選配模型服務"]
    cook -.-> models
```

圖中的虛線表示依設定或連線狀態使用的服務與資料來源。照片辨識可選 Ollama 或 Gemini，配餐規劃另可選本機 Qwen。

**前後端分工。** 手機瀏覽器負責拍攝、核對與互動。伺服器以資料庫中的實際庫存和當下符合條件的商品為準。畫面中的模型數量與圖示是視覺提示，實際數量依食材清單和單位判定。

| 原五層設計 | 現有程式的對應責任 |
| --- | --- |
| P1 操作介面 | `frontend/src/` 下的 `Edit.tsx`、`Visits.tsx`、`OfficialLookup.tsx`、`OfferMap.tsx`、`RecipeTools.tsx`、`Scene.tsx` 負責照片草稿、門市表單、官方入口、地圖、偏好、備料清單、逐步料理與 3D 場景 |
| P2 業務領域 | `main.py` 驗證庫存與配餐輸入，`radar.py` 共用篩選條件，`kitchen.py` 產生偏好和庫存允許的方案，`agents.py` 協調角色決策 |
| P3 資料存取 | `database.py` 定義資料表，端點及同步工作使用 SQLAlchemy 工作階段與交易 |
| P4 執行與外部整合 | `sync_loop`、`cleanup_loop`、`fetch_snapshot`、`vision.predict` 及 `_model_json` 處理排程、來源、影像和模型請求 |
| P5 共用型別與運算 | `distance_m` 計算公尺距離，價格以新台幣整數表示，輸入模型限制座標與份量 |

五層是程式職責對照。庫存與雷達共用 FastAPI 和 SQLAlchemy，原設計的部分介面由 Python 模組及函式實作。選配的模型推論服務獨立於 API，仍由 API 驗證輸入、安排決策順序及換算營養。

**配餐分工。** 預設本機食譜庫依庫存、份數和偏好挑選可行做法。`auto` 自動搭配，`quick` 比較預估分鐘，`soup` 優先湯品，`light` 視材料選水煮或水燜，`protein` 只在可用庫存內調整合適的蛋白質來源。無法完全滿足偏好時顯示理由。組合、份量與可用方案先由程式限制，模型不能自行新增食材。

選配本機 Qwen 或 Ollama 時，[三角色流程](../backend/agents.py)以不同提示及獨立對話重複使用同一模型。食材搭配角色選主角，料理規劃角色選烹調方式，配餐複核角色可採用、退回本機食譜庫，或在有替代方案時要求一次修正及重審。模型未回應、答案不合規或複核未通過時改用本機規則，畫面依回傳的 `source`、`agents` 與 `note` 顯示實際路徑。選用 Gemini 時只做一次方案選擇。配餐模型接收食材標準名稱、克數、偏好、份數與候選做法等資料，流程不傳門市名稱、查詢座標或 Cookie。

架構及部署圖以 HTTP 快照為選配來源。另可透過 [實地觀察模式](observations.md) 將主機的 `observations/` 以唯讀方式掛載到 API 容器的 `/app/backend/data/`，由同一個背景工作讀取。兩種來源擇一，預設都關閉。

## 3. 部署圖

下圖描述 `compose.yaml` 的目標配置。節點群組代表部署位置，箭頭表示通訊或本機讀取。

```mermaid
flowchart TB
    phone["手機或電腦瀏覽器"]
    endpoint["對外 HTTPS 入口待確認"]
    phone --> endpoint
    subgraph host["部署主機"]
        subgraph project["Docker Compose 網路"]
            web["web 容器 Nginx 80"]
            api["api 容器 FastAPI 8100"]
            model["本機 ONNX 模型與標籤"]
            mysql[("db 容器 MySQL 3306")]
            web -->|"/api/"| api
            api --> model
            api -.->|"選配內部網路"| planner["planner 容器 llama.cpp 8080"]
            planner --> gguf["唯讀 Qwen GGUF 權重"]
            api -->|"SQL"| mysql
        end
        data[("stock 持久化磁碟區")]
        mysql --> data
    end
    endpoint -->|"FRONTEND_PORT"| web
    api -.-> third["選配模型主機或即期品來源"]
    phone -.-> osm["地圖圖磚服務"]
    phone -.-> official["超商官方說明與 App 入口"]
```

- `sh scripts/start.sh --ai` 會先下載或校驗模型，再將 [compose.ai.yaml](../compose.ai.yaml) 疊加至基礎設定。`planner` 以 CPU 執行 Qwen2.5 0.5B Instruct 量化權重，只接內部推論網路，無主機對外埠。Qwen 只用於配餐，拍照仍採本機 CLIP。未啟用 `--ai` 的預設部署只需 web、api 和 db。
- 本機開發由 Vite 代理 `/api`，未指定 `DATABASE_URL` 時採 SQLite。容器方案使用 MySQL，沒有把 SQLite 和 MySQL 串成上下游。
- 選用 [compose.review.yaml](../compose.review.yaml) 時，web 容器的 Nginx 增加 HTTP Basic 測試帳密驗證。僅掛載密碼雜湊檔，登入後仍由個別瀏覽器的 Cookie 區分冰箱，帳號無管理權限。外部只公開 HTTPS 入口。
- 容器內部連接埠、主機對外連接埠及系上分配的連接埠需分別核對。`FRONTEND_PORT`、`BACKEND_PORT`、`MYSQL_PORT` 依部署環境設定。開發用範例值不能當作系上核准的編號。
- API 與資料庫主機埠目前限制本機。公開測試時需驗證 HTTPS、同源代理、定位、照片選取及 Cookie。禁止將本機網址當作期末驗收入口。

## 4. ER 模型圖

```mermaid
erDiagram
    pantries ||--o{ inventory_items : owns
    pantries ||--o{ consumption_receipts : confirms
    consumption_receipts {
        varchar pantry_key PK,FK
        varchar request_id PK
        varchar payload_hash
    }
    stores ||--o{ discount_offers : lists
    private_offers {
        varchar id PK "私人紀錄識別碼"
        varchar pantry_key "匿名雜湊索引，無外鍵"
        varchar store "選定門市名稱"
        decimal lat
        decimal lng
        varchar name
        int price
        int observed_quantity "舊資料可空"
        datetime observed_at
        datetime valid_until
    }
    pantries {
        varchar key PK "模式與匿名識別碼的雜湊"
    }
    inventory_items {
        int id PK
        varchar pantry_key FK
        varchar name
        decimal quantity "正數，最多三位小數"
        varchar unit
        date expiry "可空"
    }
    stores {
        varchar id PK
        varchar name
        decimal lat
        decimal lng
    }
    discount_offers {
        varchar id PK
        varchar store_id FK
        varchar name
        int price "新台幣"
        int observed_quantity "可空"
        datetime valid_until
        datetime fetched_at
        datetime observed_at "可空"
        varchar feed_key "資料來源網址雜湊"
    }
```

每筆食材只能屬於一個冰箱，每筆共享即期品只能屬於一間門市。兩組資料只在選取食材及產生食譜時合併，沒有永久關聯。照片、候選草稿、食譜和使用者查詢座標均無對應資料表。`stores` 與 `private_offers` 的座標均為門市位置。`private_offers` 由 `Visit` 對應，依相同的匿名雜湊篩選。使用者可在尚未建立第一筆食材前記錄商品，因此此欄位沒有指向 `pantries` 的實體外鍵。門市名稱與位置隨該筆紀錄獨立保存，不依賴共享快照的門市表。

### 使用案例與資料表對照

| 使用案例 | pantries | inventory_items | stores | discount_offers | private_offers | consumption_receipts |
| --- | --- | --- | --- | --- | --- | --- |
| UC01 辨識 | — | — | — | — | — | — |
| UC02 維護 | C／存在檢查 | C、R、U、D | — | — | — | — |
| UC03 查詢及個人紀錄 | — | — | R＊ | R＊ | C、R、D＊ | — |
| UC04 食譜 | — | R | R＊ | R＊ | R＊ | — |
| UC05 同步 | — | — | D、C | D、C | — | — |
| UC06 核對用量 | R | R、U、D | — | — | — | R、C |
| 背景清理現場紀錄 | — | — | — | — | D | — |

C、R、U、D 分別表示新增、讀取、更新及刪除。＊表示只在個人模式操作，UC04 還須有選取即期品。UC02 新增食材時先確保冰箱存在。UC04 直接用冰箱鍵篩選庫存。UC05 接收完整快照，在同一交易中刪除舊資料並插入新資料。這與原分析中的逐筆新增或更新有別，可同步移除已售完的品項。

## 5. 類別圖

圖中以 `module` 標記 Python 模組，其餘為主要資料類別。實線呈現關聯與多重性，虛線表示使用關係。

```mermaid
classDiagram
    direction TB
    class Pantry {
        +str key
    }
    class ConsumptionReceipt {
        +str pantry_key
        +str request_id
        +str payload_hash
    }
    class InventoryItem {
        +int id
        +str pantry_key
        +str name
        +Decimal quantity
        +str unit
        +date expiry
    }
    class Store {
        +str id
        +str name
        +float lat
        +float lng
    }
    class DiscountOffer {
        +str id
        +str store_id
        +str name
        +int price
        +int observed_quantity
        +datetime valid_until
        +datetime fetched_at
        +datetime observed_at
        +str feed_key
    }
    class Visit {
        +str id
        +str pantry_key
        +str store
        +float lat
        +float lng
        +str name
        +int price
        +int observed_quantity
        +datetime observed_at
        +datetime valid_until
    }
    class Main {
        <<module>>
        +pantry_key(request, response)
        +owned_item(db, key, item_id)
        +insert_items(db, key, inputs)
        +confirm_usage(body, request, key)
        +make_jpeg(value)
        +observe(body, request, key)
        +forget(visit_id, key)
    }
    class Radar {
        <<module>>
        +nearby(db, url, mode, lat, lng, key)
        +discard_old_visits(sessions)
        +distance_m(lat, lng, x, y)
        +sync_loop(sessions, url)
        +replace_snapshot(sessions, key, snapshot, now)
    }
    class Kitchen {
        <<module>>
        +generate_recipe(items, offers, servings, preference)
        +recognize_photo(data)
    }
    class Agents {
        <<module>>
        +select_plan(mode, ask, context, styles, focuses)
    }
    class Plan {
        +str style
        +str focus
        +str source
        +tuple agents
        +str fallback
    }
    class Portion {
        +Food food
        +str label
        +float grams
        +bool offer
        +float on_hand
        +date expiry
        +description()
        +usage()
    }
    class Food {
        +str aliases
        +str family
        +int serving
        +int piece
        +float carbs
        +float protein
    }
    Pantry "1" -- "0..*" InventoryItem : owns
    Pantry "1" -- "0..*" ConsumptionReceipt : confirms
    Main ..> ConsumptionReceipt
    Store "1" -- "0..*" DiscountOffer : lists
    Main ..> InventoryItem
    Main ..> Radar
    Main ..> Kitchen
    Main ..> Visit
    Radar ..> Visit
    Radar ..> DiscountOffer
    Kitchen ..> Agents
    Agents ..> Plan
    Kitchen ..> Portion
    Portion "0..*" --> "1" Food : estimates
```

**修正食材的契約。** `PUT /api/items/{id}` 要求食材屬於目前冰箱，名稱及單位去除空白後有內容，數量大於零，選填日期有效。更新只改名稱、數量、單位與效期，保留 ID 和歸屬。驗證失敗時不寫入，數量歸零則以刪除表示。


## 6. 庫存食材與現場紀錄狀態圖

此圖分別追蹤庫存與現場紀錄。兩種資料獨立存在，記錄商品不會將它加入冰箱。現場紀錄超出查詢半徑時暫時不顯示，換回範圍內的中心且未失效即可再度選取。「已過期」依台北日期和 `expiry` 即時計算。系統不會因跨日自動刪除資料。未填效期表示缺少日期資訊，無法據此判定食材是否仍適合食用。

```mermaid
stateDiagram-v2
    state "冰箱食材" as InventoryFlow {
        state "待確認草稿" as Draft
        state "可供配餐檢核" as Stock
        state "已過期" as Expired
        state "已刪除" as Removed
        [*] --> Draft : 拍照候選或手動輸入
        Draft --> Draft : 修正欄位或驗證失敗
        Draft --> [*] : 取消
        Draft --> Stock : 確認有效且未逾期
        Draft --> Expired : 確認有效但日期已過
        Stock --> Stock : 更新數量或查詢食譜
        Stock --> Expired : 今日已超過效期
        Expired --> Stock : 修正誤填日期並通過驗證
        Stock --> Removed : 確認刪除或用完
        Stock --> Stock : 確認部分用量後更新餘量
        Expired --> Removed : 確認刪除
        Removed --> [*]
    }
    state "個人即期品" as VisitFlow {
        state "現場紀錄草稿" as VisitDraft
        state "時效內" as Active
        state "已失效不可配餐" as Lapsed
        state "已移除紀錄" as Cleared
        [*] --> VisitDraft : 個人模式選擇門市
        VisitDraft --> Active : 確認商品和時間且驗證通過
        VisitDraft --> [*] : 放棄紀錄
        Active --> Lapsed : 停售或觀察逾十分鐘
        Active --> Cleared : 本人移除
        Lapsed --> Cleared : 定期清理或本人移除
        Cleared --> [*]
    }
```

## 7. 活動圖

### A. 建立冰箱庫存（UC01、UC02）

```mermaid
%%{init: {'flowchart': {'rankSpacing': 20, 'nodeSpacing': 20, 'padding': 8}}}%%
flowchart TD
    startA((開始)) --> how{"建檔方式"}
    how -->|拍照| vision["最多四張，逐張辨識"]
    how -->|手動| manual["輸入名稱、數量、單位及選填效期"]
    vision --> got{"有候選嗎"}
    got -->|無或服務失敗| manual
    got -->|有| check["核對名稱並手填實際數量"]
    manual --> check
    check --> confirm{"確認嗎"}
    confirm -->|取消| finishA((結束))
    confirm -->|確認| valid{"欄位有效嗎"}
    valid -->|否| check
    valid -->|是| save["確認冰箱歸屬並以交易寫入"]
    save --> result{"成功嗎"}
    result -->|否| retry["保留草稿並提示重試"]
    retry --> check
    result -->|是| show["重新顯示庫存"]
    show --> finishA
```

### B. 查詢附近即期品（UC03）

```mermaid
%%{init: {'flowchart': {'rankSpacing': 20, 'nodeSpacing': 20, 'padding': 8}}}%%
flowchart TD
    startB((開始)) --> intent{"查詢方式"}
    intent -->|到官方查庫存| brand["開啟品牌說明，在 App 核對門市"]
    brand --> finishB((結束))
    intent -->|站內清單| mode{"查詢模式"}
    mode -->|展示| demo["固定校園中心與明示的範例品項"]
    mode -->|個人| located{"定位或指定淡江中心了嗎"}
    located -->|否| hint["提示開啟定位或只用冰箱配餐"]
    located -->|是| choose{"要新增現場紀錄嗎"}
    choose -->|是| record["選定門市，填寫商品、折後價、件數、看到及停售時間"]
    record --> confirm{"確認且資料有效嗎"}
    confirm -->|是| save["存入本人現場紀錄"]
    confirm -->|否| choose
    save --> live["讀取本人紀錄與選配共享快照"]
    choose -->|否| live
    live --> timeOK["排除販售期限已到、快取過舊或觀測時間無效的品項"]
    timeOK --> sphere["計算球面距離並限於 500 公尺內"]
    demo --> sphere
    sphere --> any{"尚有品項嗎"}
    any -->|是| choices["顯示地圖、門市及可選清單"]
    any -->|否| empty["顯示空清單及來源狀態"]
    choices --> finishB
    empty --> finishB
    hint --> finishB
```

### C. 效期推薦、產生食譜與確認用量（UC04、UC06）

先檢查選取的冰箱食材、歸屬、效期及份數。有選即期品再檢查距離與時間。至少一筆冰箱食材須能對應食材庫，才會產生食譜。

```mermaid
%%{init: {'flowchart': {'rankSpacing': 20, 'nodeSpacing': 20, 'padding': 8}}}%%
flowchart TD
    startC((開始)) --> selectFoods["依效期與飲食條件推薦，允許自行選擇"]
    selectFoods --> chosen{"已選庫存嗎"}
    chosen -->|否| add["提示先建檔或選取庫存"]
    chosen -->|是| valid{"驗證通過嗎"}
    valid -->|否| fix["提示重新確認選擇"]
    valid -->|是| include{"有即期品嗎"}
    include -->|否| match["比對食材並換算可用份量"]
    include -->|是| recheck{"重查有效嗎"}
    recheck -->|否| fix
    recheck -->|是| match
    match --> usable{"可配對嗎"}
    usable -->|否| fix
    usable -->|是| choices["依偏好限制份量與可用烹調方式"]
    choices --> plan["選擇方案，模型未通過時採用本機規則"]
    plan --> serve["回傳材料、步驟、時間、每份營養估算與說明"]
    add --> finishC((結束))
    fix --> finishC
    serve --> verify{"完成料理並確認用量嗎"}
    verify -->|取消| finishC
    verify -->|確認| transaction["鎖定冰箱並核對重送、單位、效期及餘量"]
    transaction --> change{"所有項目有效且尚未執行嗎"}
    change -->|是| applyUse["同一交易內更新餘量和防重送摘要"]
    change -->|否| keep["保留庫存，顯示既有結果或錯誤"]
    keep --> finishC
    applyUse --> finishC
```

## 8. 循序圖

圖中「介面」包含瀏覽器用戶端，「API」負責 HTTP 端點與請求驗證。各圖對應上一版分析的 S1 至 S4，以現有實作重新標記訊息。

### S1. 拍照與確認建檔（UC01、UC02）

```mermaid
sequenceDiagram
    actor User as 使用者
    participant UI as 介面
    participant API as API
    participant Vision as 辨識服務
    participant DB as 資料庫
    loop 選用照片時逐張處理，最多四張
        User->>UI: 拍照或選取圖片
        UI->>API: POST /api/scan
        API->>Vision: 驗證並重新編碼的 JPEG
        Vision-->>API: 候選項目或失敗
        API-->>UI: 顯示候選或提示手動輸入
    end
    User->>UI: 核對候選、填寫數量並確認入庫
    UI->>API: POST /api/items/batch
    alt 全部欄位有效
        API->>DB: 確保匿名冰箱存在並新增食材
        DB-->>API: 同一交易提交
        API-->>UI: 201 與已儲存食材
    else 任一項無效
        API-->>UI: 422 請修正，整批未新增
    end
```

### S2. 惜食雷達（UC03）

```mermaid
sequenceDiagram
    actor User as 使用者
    participant UI as 介面
    participant API as API
    participant Radar as 雷達模組
    participant DB as 資料庫
    participant Brand as 品牌官網
    User->>UI: 進入雷達並選擇模式
    UI-->>User: 提供兩家官方入口
    opt 使用者選擇離站查詢
        User->>Brand: 在新分頁開啟固定網址
        Brand-->>User: 官方說明
        Note over User,Brand: 另於品牌 App 核對門市，庫存不回傳本站
    end
    break 個人模式尚未選擇中心
        UI-->>User: 提示定位或改查淡江門市，保留官方入口
    end
    opt 個人模式管理現場紀錄
        UI->>UI: 篩選查詢中心 500 公尺內門牌點位
        User->>UI: 填寫現場紀錄或確認移除
        UI->>API: POST /api/visits 或 DELETE /api/visits/{id}
        API->>DB: 依匿名冰箱鍵新增或移除
        API-->>UI: 成功或錯誤提示
    end
    UI->>API: GET /api/offers
    API->>Radar: nearby
    break 伺服器收到無效的個人查詢中心
        Radar-->>API: 需提供有效的中心點
        API-->>UI: 422，請選擇位置
    end
    alt 個人模式且有查詢中心
        Radar->>DB: 讀取本人有效紀錄及選配共享快照
        DB-->>Radar: 候選資料
    else 展示模式
        Radar->>Radar: 載入固定中心和範例資料
    end
    loop 每筆候選
        Radar->>Radar: distance_m 與 500 公尺門檻
    end
    Radar-->>API: 結果及來源說明
    API-->>UI: offers 與 source
    UI-->>User: 地圖、清單或空狀態
```

### S3. 同步真實即期品（UC05）

下圖示範 HTTP 來源。改用實地觀察時，前兩步由 `_read_observations` 讀取並解析固定名稱的 CSV，每列都檢查實際觀察時間。快照驗證、交易與失敗處理相同。

```mermaid
sequenceDiagram
    participant Timer as 背景工作
    participant Feed as 唯讀資料源
    participant Radar as 雷達模組
    participant DB as 資料庫
    loop 設定來源後，每輪結束等候 180 秒
        Timer->>Feed: GET 完整快照
        Feed-->>Timer: JSON 或錯誤
        alt 來源失敗或快照驗證失敗
            Timer->>Timer: 記錄錯誤類別，保留舊快取
        else 快照合法
            Timer->>Radar: replace_snapshot
            Radar->>DB: 在同一交易中替換門市與品項
            alt 寫入成功
                DB-->>Radar: 提交新快照
            else 寫入失敗
                DB-->>Radar: 回滾，舊快取仍適用原時限
            end
        end
    end
```

### S4. 食譜、營養估算與核對用量（UC04、UC06）

```mermaid
sequenceDiagram
    actor User as 使用者
    participant UI as 介面
    participant API as API
    participant DB as 資料庫
    participant Radar as 雷達模組
    participant Chef as 料理模組
    participant Roles as 選配規劃角色
    User->>UI: 選取庫存、即期品、偏好及份數
    UI->>API: POST /api/recipe
    API->>DB: 依冰箱鍵和所選 ID 讀取庫存
    DB-->>API: 目前庫存
    alt 找不到所選庫存或已過期
        API-->>UI: 404 或 422，重新確認庫存
    else 庫存有效
        opt 選取了即期品
            API->>Radar: 依模式與位置重查 nearby
            Radar-->>API: 目前可用的商品
        end
        alt 即期品清單已失效
            API-->>UI: 409，請重選或移除
        else 未選即期品或所選仍有效
            API->>Chef: generate_recipe
            Chef->>Chef: 依庫存、份數及偏好建立可行方案
            opt 啟用本機 Qwen 或 Ollama
                Chef->>Roles: 依序選擇主角食材、規劃料理、複核
                Roles-->>Chef: 採用、修正一次再審或退回
            end
            Chef->>Chef: 驗證方案，失敗時用本機食譜庫
            Chef->>Chef: 組合步驟並換算每人營養
            Chef-->>API: 當次食譜或無法配餐原因
            API-->>UI: 回傳食譜與原單位預計量，不扣庫存
            opt 使用者完成料理並確認實際用量
                UI->>API: POST /api/consume
                API->>DB: 開始交易，鎖定冰箱並核對請求識別碼
                alt 相同請求已完成
                    DB-->>API: 讀取餘量，不重扣
                else 內容衝突、無權限或庫存不足
                    API->>DB: 回滾整批
                else 全部項目有效
                    API->>DB: 扣除或移除用完項目，新增摘要並提交
                end
                API-->>UI: 更新結果或錯誤原因
            end
        end
    end
```

## 9. 甘特圖（建議時程）

日期是小組可調整的工作安排。正式文件應依實際分工、版本紀錄及測試日期修訂。先完成可操作系統，再整理簡報和錄製展示。12 月 30 日上午保留給期末考，繳交截止採台北時間。

```mermaid
gantt
    title 剩食鍊金術建議時程
    dateFormat YYYY-MM-DD HH:mm
    axisFormat %m/%d
    todayMarker off
    section 程式與資料
    確認範圍與資料來源       :a1, 2026-12-16 09:00, 2026-12-18 18:00
    庫存與影像辨識           :a2, 2026-12-17 09:00, 2026-12-21 18:00
    雷達與同步               :a3, 2026-12-18 09:00, 2026-12-22 18:00
    配餐與營養估算           :a4, 2026-12-19 09:00, 2026-12-23 18:00
    section 整合與驗收
    手機操作與異常流程       :b1, 2026-12-23 09:00, 2026-12-26 18:00
    部署與跨機驗證           :b2, 2026-12-26 09:00, 2026-12-29 18:00
    section 文件與展示
    整理六章文件及操作截圖    :c1, 2026-12-30 13:00, 2027-01-02 18:00
    整理簡報及展示腳本        :c2, 2027-01-02 18:00, 2027-01-03 18:00
    錄製影片及核對內容        :c3, 2027-01-03 18:00, 2027-01-04 18:00
    權限與上傳複核            :c4, 2027-01-05 09:00, 2027-01-05 18:00
    繳交截止                  :milestone, due, 2027-01-06 12:00, 0h
```

## 10. 需求追蹤與驗收依據

以下為可重現的驗收情境。測試程式可參照 [API 測試](../backend/tests/test_api.py)。正式文件應另外保留當次測試環境、實測輸入、結果及截圖。

| 業務規則 | 案例與圖表 | 對應實作 | 可驗證情境 |
| --- | --- | --- | --- |
| BR01 確認後才建檔 | UC01、UC02，活動 A、S1、食材狀態圖 | `scan`、`insert_items`、`ItemInput` | 拍照後取消，庫存筆數不變。批次含零數量，整批不寫入 |
| BR02 半徑與有效性 | UC03、UC04，活動 B、C、S2、S4 | `nearby`、`cached_data`、`distance_m` | 比對圈內圈外、剛到販售期限、觀測滿 10 分鐘和逾 1 秒的結果 |
| BR03 同步與容錯 | UC05、S3 | `sync_loop`、`Snapshot`、`replace_snapshot` | 模擬來源逾時、重複 ID、交易失敗及合法空清單，核對前次快照與結果 |
| BR04 冰箱為必要輸入 | UC04，活動 C、S4 | `RecipeInput`、`recipe`、`generate_recipe` | 空庫存不配餐。沒有定位仍可只用庫存。過期商品再送出時需重選 |
| BR05 匿名隔離及暫存 | UC01、UC02、UC03、UC04，ER 圖、S1、S2、S4 | `pantry_key`、`owned_item`、`Visit`、`discard_old_visits` | 跨模式或瀏覽器無法讀改對方庫存或私人紀錄。食譜不扣庫存，私人紀錄失效後另行清理 |
| BR06 官方查詢與站內資料分開 | UC03、活動 B、S2 | [官方入口](../frontend/src/OfficialLookup.tsx)、[門市目錄](../frontend/src/Visits.tsx) | [核對五種畫面狀態](official.md)。未定位或沒有商品都能看到入口。門市依品牌連結，網址不帶入查詢中心或門市資料 |
| BR07 效期優先 | UC04、活動 C | [前端推薦](../frontend/src/priority.ts)及[後端飲食條件](../backend/diet.py) | 改豆腐效期、未設期限、已過期或排除黃豆時重排 |
| BR08 確認才扣庫存 | UC06、活動 C、S4、ER 圖 | [庫存交易](../backend/consumption.py) | [取消、超量、單位衝突、跨模式及並行重送](tonight.md) |

**第二階段驗證。** [私人紀錄測試](../backend/tests/test_visits.py)涵蓋模式與跨瀏覽器隔離、時效邊界、移除後配餐、無查詢中心、清理及偏好。[協作測試](../backend/tests/test_agents.py)涵蓋候選限制、退回修正和降級。模擬回應的測試僅能確認程式處理方式，實際模型表現須另行驗證。

**同步時間需分開說明。** 排程等待 180 秒是實作參數。10 分鐘是查詢時的新鮮度上限與原規劃的更新延遲目標。伺服器收到資料的時間為 `fetchedAt`。來源若附 `observedAt`，兩者都要在 10 分鐘內。若無觀測時間，只能知道本機何時下載。新版個人紀錄採用填入的台北觀察時間。舊版依伺服器接收時間減去使用者填寫的分鐘數估算，兩個時間欄位均顯示觀察時間，不能用於推算同步延遲。要證明端到端更新延遲，需比對供應端實際變更時間與使用者首次查到的時間。

**效益量測建議。** 照片辨識可記錄測試照片總數、正確候選數、漏辨食材數及使用者修正次數。操作便利性可記錄從新增食材到取得第一份可用建議的時間與完成率。成本及減廢效益需另有購買、使用或丟棄紀錄。僅顯示折扣價或產生食譜，無法證明實際節省金額或減少浪費。

## 11. 對照期末報告六章

| 固定章節 | 可整理的素材 | 還需要的證據 |
| --- | --- | --- |
| 壹、緒論 | 使用對象、業務需求、目標與系統邊界 | 實際訪談、問卷或可追溯的問題背景 |
| 貳、相關技術應用與重要文獻 | 辨識、地圖、資料同步及營養估算的功能與限制 | 文獻、資料授權、同類產品比較及來源 |
| 參、系統概要設計 | 本檔的架構、使用案例、活動、類別、ER、甘特、狀態、循序及部署圖 | 最終版本和真實時程，依課程指定目錄安排子節 |
| 肆、系統開發工具與使用環境 | 開發與容器配置、真實來源契約 | 實際工具版本、主機及系上指定連接埠 |
| 伍、系統實作及實驗結果 | 庫存、雷達、食譜、啟動及操作手冊、驗收情境 | 實機操作截圖、實測數據、比較及限制 |
| 陸、結論及未來發展 | 依實際成果評估目標達成程度 | 尚未解決的限制、可行的延伸方向 |

### 交付前注意事項

1. 保留課程指定的六章及子目錄。圖表和需求對照可放入對應小節，活動、循序等圖需確認匯出後的字級及箭頭仍清楚。
2. 報告第一頁列出每人的實際工作與貢獻、影片網址、GitHub 網址和可測試入口。正式驗收版應附入口專用測試帳密，說明展示模式及清除 Cookie 的影響。如增加不同角色，應逐一提供測試帳密。
3. 影片最多 12 分鐘，含設計、實機操作、結果與未來展望，配上旁白或字幕。示範資料、個人模式和選配模型應清楚區分。影片連結需供知道連結者檢視。
4. GitHub 保留程式碼、技術文件及不含機密的環境範例，排除個人資料庫、密碼與金鑰。若採私人儲存庫，須確認教授帳號 `cpyoue` 有權限。
5. 驗收網址需從其他裝置直接連線，維持可用至成績公布。上傳檔名採 `組別_專題名稱_期末報告.pdf`，於 2027 年 1 月 6 日中午 12 點前完成 iClass 繳交。
