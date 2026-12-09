# 1.1 版實測：撞擊、逃生與畫質

2026-12-09，Chromium 開啟建置後的單檔 HTML，以 Playwright 送出鍵盤輸入。撞擊場景用一般 v1 存檔安排車輛起點，行人保留遊戲本身的人流。測試讀取唯讀診斷，不呼叫撞擊或傷害函式。發佈檔的 SHA-256 為 `cf2497b6970afc91cd0f0501d26bfdb536916dd600a28b10e06d1f69e8e70eae`。

## 撞擊後實際發生了什麼

- **路燈：** 按住 W 駛向市中心燈柱。碰撞速度為 39.1 km/h；同一根燈柱脫離底座，在後續畫格中移動 3.51 公尺。[撞斷後的遊戲畫面](evidence/streetlight.webp)
- **行人：** 車輛撞上一名正在走動的平民。撞點、布娃娃與現金記錄均指向行人 8 號。落地後，$105 現金變成可拾取狀態，通緝升至一星。[碰撞後的一星通緝畫面](evidence/pedestrian.webp) 另以物理回歸測試確認，玩家碰到錢後只入帳一次。
- **車輛回彈：** 跑車撞上靜止的計程車時，兩車沿接觸方向的相對速度由 −15.40 m/s 變為 +2.77 m/s，從互相接近變成互相遠離。計程車被推至 8.11 m/s，隨後離開原位。
- **跳車逃生：** 從靜止加速正面撞上另一輛車。警告出現時，車況約 48%，爆炸倒數約 6 秒。按 F 下車並跑離；車輛爆炸時，角色距殘骸約 39 公尺，生命值約 88，未住院。[引擎起火警告](evidence/fire-warning.webp)

## 三檔畫質

新設定預設進入「5070 極致光影」。在暫停選單依次切換「流暢（手機）」「高畫質」「5070 極致光影」，每次都恢復遊戲並等候重新繪製。流暢檔直接渲染，不使用動態陰影、泛光或 FXAA；高畫質與極致檔分別使用 1024 和 2048 像素方形軟陰影，並啟用泛光及 FXAA。各檔使用 ACES 色調映射。[極致檔遊戲畫面](evidence/ultra.webp)

桌面瀏覽器回報 WebGL 2，渲染器為 ANGLE / Vulkan / SwiftShader。操作與切換過程沒有 JavaScript、控制台或網路錯誤。這次驗證的是網站渲染功能；沒有使用實體 RTX 5070 測量幀率，遊戲也未啟用硬體光線追蹤或 DLSS。

## 舊進度與原有玩法

1.0 穩定版由瀏覽器實際生成的富蘭克林存檔，可直接在 1.1 繼續遊玩。角色、$15,000、任務階段、電台與導航座標不變；未記錄過車損的載具以 100% 車況載入。四張原創 SVG 與 1.0 逐檔核對，SHA-256 全數一致。

五個 Node 測試檔通過，涵蓋銀行任務與分紅不得重複、海陸空載具與改裝、行人與警員受擊、車禍與設施重置。Chromium 另以手機觸控模擬在離線單檔測過技能、武器輪盤、地圖、暫停及橫直畫面操作。

## 重跑測試

依 [README 的本機建置步驟](../README.md#從原始碼建置) 執行 `npm test` 並啟動靜態伺服器，再開另一個終端：

```sh
python3 tests/browser-impacts.py --executable /usr/bin/chromium --screenshots /tmp/sundown-evidence --output /tmp/sundown-impact.json
python3 tests/browser-fire-escape.py --executable /usr/bin/chromium
python3 tests/browser-save-upgrade.py
```
