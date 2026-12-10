# v1.3.1 道路穿模修補與實際駕駛紀錄

[進入遊戲](https://carsonlau131211.github.io/los-santos-sundown/) · [逐點高度與鍵盤紀錄](evidence/1.3.1/measurements.json)

好麥塢幹道和乞力耶德山道的問題不在車輛座標：車輪原本就貼著柏油，但繪出的山體穿到路上。這次按柏油三角面裁出路床，並在載入近景時移除占用同一塊空間的遠景地形。市區西海岸高架則是另一個錯誤：原來有橋面模型，讀檔時卻沒有對應的承重面。

### 好麥塢山莊幹道

舊版山體橫在車前；新版可以沿中央虛線看見前路，高處橫越的是另一層道路。

| v1.3.0 | v1.3.1 |
|---|---|
| ![修補前：hills-arterial](evidence/1.3.1/road-qa-baseline-hills-arterial-stationary.png) | ![修補後：hills-arterial](evidence/1.3.1/road-qa-candidate-hills-arterial-stationary.png) |

### 乞力耶德山道入口

舊版右側山坡懸空，路肩下露出粉色天空；新版右側山壁接到路緣。

| v1.3.0 | v1.3.1 |
|---|---|
| ![修補前：chiliad-ascent](evidence/1.3.1/road-qa-baseline-chiliad-ascent-stationary.png) | ![修補後：chiliad-ascent](evidence/1.3.1/road-qa-candidate-chiliad-ascent-stationary.png) |

### 西海岸公路高架

同一份存檔，舊版落到橋下，新版留在橋面。兩張圖的高度不同正是這個錯誤的結果。

| v1.3.0 | v1.3.1 |
|---|---|
| ![修補前：cove-flyover](evidence/1.3.1/road-qa-baseline-cove-flyover-stationary.png) | ![修補後：cove-flyover](evidence/1.3.1/road-qa-candidate-cove-flyover-stationary.png) |

## 橋上和橋下都能通行

跑車在 `(65, 204.7)` 的同一份橋上存檔，舊版落到 0.18 公尺，新版在 12.775 公尺的橋面按 W 行駛了 86.6 公尺。同樣開車從地面穿過橋下，車仍停留在 0.18 公尺，沒有被吸上高架。[橋上行駛畫面](evidence/1.3.1/road-qa-candidate-cove-flyover-drive-end.png) · [橋下行駛畫面](evidence/1.3.1/road-qa-candidate-lower-street-control-drive-end.png)。舊城 42 個平面路口的路緣也不再橫過行車線。

## 從舊城往北開

第一輪修補已經能開過日冠山丘，但我在實際出城後看見路肩仍露出粉色天空。原因是串流載入器略過了整格地形，而手工鋪的舊城陸地其實先在 360 公尺處就結束了。最終版沿陸地和海面各自的邊界接合；北向實駕 206.8 公尺，經過原本被裝飾山丘與遠景樓房擋住的路段。

| 第一輪修補，路肩仍有缺口 | 最終版，同一路線按 W 駛出舊城 |
|---|---|
| ![路肩缺口](evidence/1.3.1/intermediate-exit-end.png) | ![最終出城道路](evidence/1.3.1/exit-end.png) |

## 驗證範圍

兩版用相同的跑車存檔、座標及朝向，在 Chromium 的 WebGL 2（ANGLE SwiftShader）以真實 W 鍵駕駛。兩個山路定點的相機位置、方向與已載入區塊一致；行人和車流照常運作。好麥塢幹道實駕 54.4 公尺，山道入口實駕 61.1 公尺。四個前後對照案例共通過 53 項瀏覽器檢查，沒有遊戲主控台錯誤。

原先量測的 162 個中心線及車道邊緣採樣點中，近景有 83 點被地形穿過，遠景有 46 點；最深分別為 34.35 和 28.40 公尺。修補後同點重測，兩者均為 0。這些數字來自實際繪製的三角面，不是只比較車輛與地面的數值。沒有逐條人工開遍 50 公里世界，也沒有以實體 RTX 顯示卡跑效能測試。

最終單檔通過 121 項程式回歸；斷網開啟同一個 HTML 後，可進入市區並按 M 打開六區地圖。既有存檔鍵 `ls-sundown:v1` 不變。最終單檔 SHA-256：`fb1afbce2de983f52027e1ad13bac5409267115c9ccfe668b642077d88f21b1e`。

重跑：`NAV_BROWSER=1 LAP_CHECK=1 npm test`。瀏覽器對照可使用 [`browser-road-clipping.py`](browser-road-clipping.py)、[案例座標](evidence/1.3.1/cases.json) 及[測試用正常存檔](evidence/1.3.1/seed.json)；北向獨立行車使用 [`browser-city-exit.py`](browser-city-exit.py)。
