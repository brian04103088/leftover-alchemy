# 食材照片辨識實測

2026 年 12 月 17 日於本機重播同一批 28 張 Wikimedia Commons 公開實拍 JPEG。新版保留 38 種食材，**食材首候選命中維持 16 / 17，非食材照片被誤認成食材從 6 / 11 降至 1 / 11**。原版在洋蔥與豆腐照片多猜了三個食材，新版消除了這些多餘候選。另有兩個未解決的情況，蘋果特寫沒有候選，水瓶仍被判為牛奶。

| 樣本與指標 | 原版 | 新版 |
| --- | --- | --- |
| 17 張食材照片的首候選符合預期 | 16 / 17 | 16 / 17 |
| 任一候選含預期食材 | 16 / 17 | 16 / 17 |
| 只列出預期食材、沒有多猜 | 14 / 17 | 16 / 17 |
| 11 張非食材照片被誤判為食材 | 6 / 11 | 1 / 11 |
| 上述樣本中獨立保留的 3 張食材，首候選命中 | 3 / 3 | 3 / 3 |
| 上述樣本中獨立保留的 4 張非食材，誤判為食材 | 3 / 4 | 1 / 4 |

**怎麼讀這份結果。** 先依來源說明選圖並指定答案。首輪預選 8 張，馬鈴薯原圖 `Potato.jpg` 遭 HTTP 429，沒有另補照片進該輪，兩版皆為 6 / 7 首候選符合。再加入 14 張診斷照片，其中 `Potatoes.jpg` 是另一張樣本。前兩輪共 21 張用於檢查問題與調整辨識，不能當成獨立測試。最後另選 7 張，待程式與標籤定案後才執行推論，未依該組結果再調整。表格末兩列為這 7 張的獨立成績，已計入前四列，不重複加總。首候選以程式實際回傳順序為準。無食材照片只要回傳任何食材就算誤判。

## 調整依據與取捨

- 以 `Apple.jpg` 為例，原版將原圖居中裁為正方形，甜椒、橘子、蘋果的餘弦相似度分別約 0.3105、0.3084、0.3077，差距不足。四塊局部裁切也未通過原本的門檻。完整照片保留長寬比、補中性邊框後，蘋果提高至 0.3250。新版同時看中心和完整構圖，平均後蘋果約 0.3163，布料約 0.3064，裁切區域沒有支持蘋果，差距未達 0.012，仍保守回傳空清單。這些數值是相似度，無法解讀為正確機率。
- 原版在純紅、純黃畫面分別猜出甜椒與檸檬。新版會在推論前檢查縮圖各色頻的空間變化，排除近乎單色的圖片。局部物件通常需要兩塊區域支持，單一區域則須有較高領先幅度，並在整體構圖取得支持。
- 貓照片多個區塊被判為南瓜，網球表面被判為花椰菜。單靠增加構圖或表決仍可能出錯。新增 26 組非食材文字向量，涵蓋動物、戶外、玩具、衣物等。未改動原 38 組食材及 9 組背景向量，逐元素核對相同。沒有將測試照片加入模型或標籤檔。
- 另外將兩張不同食材照片並排做 4 組合成檢查，兩版皆有 3 組能列出兩種食材，蘋果特寫加草莓仍只辨識到草莓。這些合成畫面沒有計入實拍統計，也不能代表真實冰箱的混合食材辨識率。

## 照片、作者與結果

照片連結指向原始授權說明。雜湊為原圖 SHA-256 前 12 碼。表內的「空」表示沒有食材候選。預期欄括號標示非食材實際主體，依照片內容判定，不用檔名推論。

### 原始診斷樣本

| 照片來源 | 作者 | 授權 | 預期 | 原版 | 新版 | 雜湊開頭 |
| --- | --- | --- | --- | --- | --- | --- |
| [Tomato_(1).jpg](https://commons.wikimedia.org/wiki/File:Tomato_%281%29.jpg) | Renee Comet | 公有領域 | 番茄 | 番茄 | 番茄 | `c56a23d005d0` |
| [Gfp-bananas.jpg](https://commons.wikimedia.org/wiki/File:Gfp-bananas.jpg) | Yinan Chen | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | 香蕉 | 香蕉 | 香蕉 | `5f284624df88` |
| [Strawberries.jpg](https://commons.wikimedia.org/wiki/File:Strawberries.jpg) | Brian Prechtel，USDA | 公有領域 | 草莓 | 草莓 | 草莓 | `a6d3accf49c0` |
| [Carrots_with_stems.jpg](https://commons.wikimedia.org/wiki/File:Carrots_with_stems.jpg) | Bill Tarpenning，USDA | 公有領域 | 紅蘿蔔 | 紅蘿蔔 | 紅蘿蔔 | `000e56983389` |
| [Apple.jpg](https://commons.wikimedia.org/wiki/File:Apple.jpg) | Kirankumar.gosu | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | 蘋果 | 空 | 空 | `17e76aef1563` |
| [Eggplant.jpg](https://commons.wikimedia.org/wiki/File:Eggplant.jpg) | rdesai | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 茄子 | 茄子 | 茄子 | `2be4afd35767` |
| [Potato.jpg](https://commons.wikimedia.org/wiki/File:Potato.jpg) | Andy Roberts | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 馬鈴薯 | 未取得 | 未取得 | `—` |
| [Lemon.jpg](https://commons.wikimedia.org/wiki/File:Lemon.jpg) | André Karwath，Aka | [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) | 檸檬 | 檸檬 | 檸檬 | `054179585d98` |

### 新增診斷樣本

| 照片來源 | 作者 | 授權 | 預期 | 原版 | 新版 | 雜湊開頭 |
| --- | --- | --- | --- | --- | --- | --- |
| [Onion.jpg](https://commons.wikimedia.org/wiki/File:Onion.jpg) | Donovan Govan | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | 洋蔥 | 洋蔥、青椒、小黃瓜 | 洋蔥 | `b31123a9e97c` |
| [Spoon.jpg](https://commons.wikimedia.org/wiki/File:Spoon.jpg) | DIVYALAKSHWIN | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | 空（湯匙） | 空 | 空 | `5c369c369c49` |
| [Red_Apple.jpg](https://commons.wikimedia.org/wiki/File:Red_Apple.jpg) | Abhijit Tembhekar | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 蘋果 | 蘋果 | 蘋果 | `bfbaf6828607` |
| [Pencil.jpg](https://commons.wikimedia.org/wiki/File:Pencil.jpg) | per | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | 空（鉛筆） | 紅蘿蔔 | 空 | `f53d738cdec7` |
| [Cabbage.jpg](https://commons.wikimedia.org/wiki/File:Cabbage.jpg) | Bill Tarpenning，USDA | 公有領域 | 高麗菜 | 高麗菜 | 高麗菜 | `61ee0684c640` |
| [Keyboard.jpg](https://commons.wikimedia.org/wiki/File:Keyboard.jpg) | Juntas | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | 空（鍵盤） | 空 | 空 | `7007f0bb5546` |
| [Potatoes.jpg](https://commons.wikimedia.org/wiki/File:Potatoes.jpg) | USDA，攝影者未註明 | 公有領域 | 馬鈴薯 | 馬鈴薯 | 馬鈴薯 | `b29d9d14cbc9` |
| [Ginger.jpg](https://commons.wikimedia.org/wiki/File:Ginger.jpg) | Patrick Spieseke | [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) | 空（貓） | 南瓜 | 空 | `2e5e10775172` |
| [Tofu.jpg](https://commons.wikimedia.org/wiki/File:Tofu.jpg) | 3steph14 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | 豆腐 | 豆腐、地瓜 | 豆腐 | `5fb640479aa5` |
| [Tennis_ball.jpg](https://commons.wikimedia.org/wiki/File:Tennis_ball.jpg) | Dinesh.dhankhar | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 空（網球表面） | 花椰菜 | 空 | `d72c5e8528dc` |
| [Spaghetti.jpg](https://commons.wikimedia.org/wiki/File:Spaghetti.jpg) | Tim Bartel | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) | 麵條 | 麵條 | 麵條 | `3571fa62e0fd` |
| [Sponge.jpg](https://commons.wikimedia.org/wiki/File:Sponge.jpg) | Priy.Kaushik | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | 空（海綿） | 空 | 空 | `2ba0966383b5` |
| [Cucumber.jpg](https://commons.wikimedia.org/wiki/File:Cucumber.jpg) | Καλλιόπη Αλεξοπούλου | 作者授權署名使用 | 小黃瓜 | 小黃瓜 | 小黃瓜 | `4f76422de7cc` |
| [Bowl.jpg](https://commons.wikimedia.org/wiki/File:Bowl.jpg) | Visitor7 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | 空（橋梁景觀） | 空 | 空 | `a6847886b2ad` |

### 獨立檢查樣本

| 照片來源 | 作者 | 授權 | 預期 | 原版 | 新版 | 雜湊開頭 |
| --- | --- | --- | --- | --- | --- | --- |
| [Chicken_eggs.jpg](https://commons.wikimedia.org/wiki/File:Chicken_eggs.jpg) | Fir0002 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | 雞蛋 | 雞蛋 | 雞蛋 | `66edef52dab8` |
| [Chopsticks.jpg](https://commons.wikimedia.org/wiki/File:Chopsticks.jpg) | Gisling | [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/) | 空（筷子） | 草莓 | 空 | `6a037ad5eaa1` |
| [Ginger_root.jpg](https://commons.wikimedia.org/wiki/File:Ginger_root.jpg) | BogTar201213 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | 生薑 | 生薑 | 生薑 | `23a2b211bfb9` |
| [Towel.jpg](https://commons.wikimedia.org/wiki/File:Towel.jpg) | More paper（依來源頁推定） | 公有領域 | 空（毛巾） | 空 | 空 | `a9480220dfef` |
| [Cabbages.jpg](https://commons.wikimedia.org/wiki/File:Cabbages.jpg) | Fauza Gila | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | 高麗菜 | 高麗菜 | 高麗菜 | `679dc2c8f87c` |
| [Stapler.jpg](https://commons.wikimedia.org/wiki/File:Stapler.jpg) | Enoch Lau | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | 空（訂書機） | 茄子 | 空 | `453289f94f88` |
| [Water_bottle.jpg](https://commons.wikimedia.org/wiki/File:Water_bottle.jpg) | Tawker（依來源頁推定） | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | 空（水瓶） | 牛奶 | 牛奶 | `597f32db9d7b` |

## 如何重現

使用 macOS arm64、Python 3.12.16、Pillow 13.0.0、ONNX Runtime 1.32.0 CPU。量化影像模型 SHA-256 前 12 碼為 `583fd1110a51`。原版標籤檔為 `c88f13493702`，本次新版為 `f356eeac0ed6`。原始照片僅在本機臨時目錄處理，未放入專案或上傳外部 AI 服務。

1. 按來源頁的原圖連結取得授權 JPEG，放到專案以外的本機資料夾。若來源有流量限制或檔案內容變更，請保留缺測紀錄。
2. 從專案根目錄執行以下指令。第一行確保已安裝相同的本機辨識模型，第二行不使用網路或相片。最後一行請替換成本機測試照片的實際路徑，會逐張輸出檔名、雜湊開頭、原版結果與新版結果。

```sh
.venv/bin/python scripts/setup_vision.py
.venv/bin/python -m pytest -q backend/tests/test_vision_quality.py
.venv/bin/python -m backend.tests.test_vision_quality /path/to/photos/*.jpg
```

[重播程式](../backend/tests/test_vision_quality.py)使用[後端 JPEG 處理](../backend/main.py)，將長邊限制在 1600 像素、校正方向、轉 RGB 並重新編碼。原版比較函式取原有 47 組向量，重現原 5 個視角與門檻，結果已逐張與原程式核對一致。新版直接呼叫 [vision.predict](../backend/vision.py)。一般使用者不用下載文字模型。維護者若要依[標籤文字](../scripts/setup_vision.py)重建向量，才需要另裝 `tokenizers==1.0.0` 並執行 `.venv/bin/python scripts/setup_vision.py --labels`。

樣本量小，正例以單一蔬果為主，未測試手機相機、瀏覽器重編碼、實際遮擋、件數與期限。以上數據限於這批照片。建議以組員自攝、新背景與光線的實際冰箱照片再驗收。使用時需由使用者確認或修正名稱與數量後入庫。
