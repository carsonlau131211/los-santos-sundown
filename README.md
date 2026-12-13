# LOS SANTOS: SUNDOWN ｜ 洛聖都全境風雲

[進入遊戲](https://carsonlau131211.github.io/los-santos-sundown/) · [下載單檔 HTML](https://raw.githubusercontent.com/carsonlau131211/los-santos-sundown/main/index.html)

這是一款繁體中文的非官方《GTA 5》同人網頁遊戲。1.3 版的聖安地列斯寬 50 公里、長 50 公里。從原來的銀行街區出發，可沿州際公路駛往西部海島、東部峽谷或南方港口。原六區、任務入口和機場泊位沿用舊座標。

`index.html` 就是整款遊戲。Three.js、向量封面、人物肖像、字體、音效合成器和場景程式都嵌在檔內；沒有 CDN、遠端素材或後端帳號。下載後可直接在支援 **WebGL 2** 的桌面瀏覽器開啟。手機建議使用系統瀏覽器橫向遊玩。若 App 預覽不執行 JavaScript，請使用線上版。

**1.3.9 城市路網：** 六區新增 84 條道路路線，合計約 45 公里。市中心補上北側與東側大道、東環接駁和南端支線；山莊及沙漠小鎮增加外圍大道、社區接路與小巷。海灘新路留在乾地，機場公共及貨運路避開跑道、航廈與機庫，乞力耶德新路位於山腳村落。原本移除的東北斜路不會復活，出生街 COVE 高架及唯一匝道、跨海大橋與原盤山道保留。

雙向四線大道有車道虛線與導向箭頭，真實十字／T 字路口安排斑馬線、停止線與號誌；路旁補上人行道和可撞斷路燈。轉彎箭頭只放在確有側向道路的接近路口位置。新路全部進入同一份三維路網，GPS 與警車追逐共同使用；號誌依南北／東西方向循環顯示，這次沒有新增車流遵守紅燈的停車規則。

新增路面按單一所有權裁切：同層舊路優先，新路坡面在真實共用接點局部避讓；不同高度的橋、隧道不會被當作平面交叉口剪掉。標線使用抬高的獨立幾何，坡面採精確平面基底。原有商店街和固定建物的保護區不改動。按 **V** 或暫停選單的視角按鈕，可切換第一／第三人稱；`cameraView` 為選填存檔欄位，`ls-sundown:v1` 和存檔版本不變。

道路細節進入每區塊原有的合併模型，路燈與號誌用 InstancedMesh。每個詳細區塊的號誌最多增加七個材質批次；世界最多仍保留 121 個常駐區塊。每個詳細區塊的標線部件上限為 800，人行道／路緣部件上限為 1,200；預算按類別與路段公平分配，不讓前幾條中心線吃光箭頭和斑馬線。新路資料在啟動時預備並共用快取，不在駕駛影格重新規劃整份路網。

本次 [驗收與保留模組紀錄](tests/evidence/1.3.9/checks.json)保存同一份 HTML 的雜湊、六區導航與追逐、前後鳥瞰、第一／第三人稱貼地視角及既有玩法回歸。Chromium 使用 SwiftShader；實體學校 iPad／Safari 尚未實測，iPad 建議從低畫質開始。鳥瞰使用普通存檔中的直升機懸停位置，不宣稱它是飛行操作驗收；1.3.8 尚無第一人稱，前後配對使用第三人稱，更新後另驗證真正的 V 鍵切換。

視覺工具的 **543 項檢查**通過，涵蓋 20 組相同普通存檔的前後拍攝點。六區各有鳥瞰，14 個地面點另拍新版第一／第三人稱。已親自檢查 [市中心鳥瞰更新前](tests/evidence/1.3.9/visual/before-city-bird-bird-third.png)／[更新後](tests/evidence/1.3.9/visual/after-city-bird-bird-third.png)、[新路口第一人稱](tests/evidence/1.3.9/visual/after-city-junction-ground-first.png)、[山腳路口箭頭](tests/evidence/1.3.9/visual/after-chiliad-junction-ground-third.png)、[機場環線接駁](tests/evidence/1.3.9/visual/after-airport-ring-mouth-ground-first.png)與 [COVE 橋下道路](tests/evidence/1.3.9/visual/after-cove-underpass-ground-first.png)。

東環與山腳的初次停車拍攝被正常車流撞擊／推移，改到路肩重拍；便利店與 FIB 的初次近鏡被既有門面／底座遮擋，改到街道接近點。前後版本使用相同的新點，沒有改碰撞、免傷或時鐘。[視覺摘要](tests/evidence/1.3.9/visual/summary.json)保留原始失敗檢查、報告雜湊與重拍來源。每次截圖均先等待實際區塊串流完成；實際模擬時間差另行記錄，不偽造相同時鐘。

新路行車／GPS／追逐的 **155 項檢查**通過。六區都觀察同 ID 健康追兵至少五秒的實際模擬時間，原生逐幀監測維持兩輛追兵與兩名警員上限；GPS 光帶與真實地圖路線均有記錄。[市中心追逐](tests/evidence/1.3.9/accept/after-city-pursuit-chase-end.png)與[山腳路口追逐](tests/evidence/1.3.9/accept/after-chiliad-pursuit-chase-end.png)來自實際 Chromium。機場初次拍攝被正常警員擊倒，補測採用原 schema 的兩輛健康還原追兵，不放入警員記錄；其他五區使用正常新生成車隊。這項機場補測驗證新路追逐與舊追逐存檔，正常六區出生另由純物理測試驗證。

實際 **W** 油門行駛約 96 公尺，生命值與車況維持 100%。外部低頻取樣曾把一次正常的大步進誤判為重生；[獨立逐幀稽核](tests/audit-urban-drive.py)核對原本已記錄的 39 個連續原生影格，最大位移為每幀 5.25 公尺，沒有重生、改位置或免傷。原取樣失敗保留在[行車與追逐摘要](tests/evidence/1.3.9/accept/summary.json)的 `supersededChecks`，並附原生影格。重跑後先將工具原始報告另存為 `/tmp/ls139/accept-first-attempt.json`，再用 `python3 tests/audit-urban-drive.py --report /tmp/ls139/accept-first-attempt.json --output /tmp/ls139/accept-native-audited-new.json` 產生獨立報告。輸出必須是尚不存在的新檔；已合併／已稽核的摘要不能當作原始輸入。

同一份最終 HTML 的完整 `NAV_BROWSER=1 LAP_CHECK=1 npm test` **281／281** 通過，沒有跳過。四指觸控 **222 項**與既有通緝 **94 項**全數通過。商店室內 **180 項**和五個碰撞／畫質案例通過；v1.0／v1.1 真實舊存檔及完全離線 GPS 也通過。17 份原玩法模組與插畫已逐檔核對，與 v1.3.8 雜湊相同。

[實際效能計數](tests/evidence/1.3.9/performance-measurements.json)採低畫質與半徑 1，記錄 20 個配對點的 Draw Calls／三角形與串流資料。新路快取於啟動預備約半秒，不在駕駛影格重跑。配對案例最高觀測為 490 Draw Calls；原 COVE 同點為 480。這包含原場景車流與行人，拍攝時刻不同，屬於實測紀錄而非隔離效能基準。

重跑路網視覺驗收：將 `git show v1.3.8:index.html` 保存為 `/tmp/ls139/freeze/before.html`，建置後把 `index.html` 保存為同目錄的 `game.html`，並寫入 `/tmp/ls139/CANDIDATE_READY` 的版本與 SHA256。另開終端執行 `python3 -m http.server 8211 --bind 127.0.0.1 --directory /tmp/ls139/freeze`，再執行 `python3 tests/browser-urban-roads.py --cases tests/evidence/1.3.9/visual-cases.json --phase both --out /tmp/ls139/visual`。行車、GPS 與追逐使用同工具及 `accept-cases.json`，加上 `--phase after --out /tmp/ls139/accept`。案例只在 HOME 寫入普通存檔，再正常重讀與啟動；沒有運行中改位置、場景、亂數或時鐘。

**1.3.8 觸控與視口：** 全頁設定 `touch-action: none`，關閉瀏覽器雙擊縮放、長按選字與觸控呼叫選單。搖桿及「加速、攻擊、互動 F（上車／下車）」的透明感應熱區，寬高各為原本的 120%；圖示尺寸及搖桿的轉向半徑不變。搖桿原為 88×88 px（短橫屏 75×75 px），熱區為 105.6×105.6 px（90×90 px）；45×32 px 按鈕的熱區為 54×38.4 px。右側按鈕間距略增，避免擴大的熱區互相搶觸控，空隙仍可拖曳視角。

每根手指分開持有輸入，可以同時操作搖桿、加速、攻擊與視角。後來落在搖桿／街景的另一指不會搶走首指；放開某一指不會取消其他仍按著的同鍵或攻擊。鍵盤與觸控也能共存。互動 F 在觸控按下時執行一次，鬆手不重複上下車。加速仍沿用原本 Shift 的奔跑／已改裝載具氮氣規則。取消觸控、失去捕捉、暫停、背景切換與旋轉畫面會清除輸入；地圖的自訂雙指縮放、拖曳、設定滑桿與選單垂直捲動保留。

手機橫向 844×390、平板 1024×768、手機直向 390×844 的 [222 項觸控檢查](tests/evidence/1.3.8/touch-summary.json)全部通過，包括熱區四邊及外圈真實按壓、四指駕駛／攻擊／視角、個別鬆手、同鍵多指、鍵盤共存、雙擊／長按／捏合不縮放網頁，以及地圖和設定操作。[手機畫面](tests/evidence/1.3.8/phone-multi.png)與[平板畫面](tests/evidence/1.3.8/tablet-multi.png)來自實際候選 HTML。測試使用 Chromium SwiftShader 與 trusted CDP 輸入，並非實體 iPad／Safari；失去捕捉另以明確標記的故障注入驗證。未修改道路、世界、物理、通緝、任務、角色或存檔格式，`ls-sundown:v1` 沿用。

同一份最終 HTML 的完整 `NAV_BROWSER=1 LAP_CHECK=1 npm test` **248／248** 通過，無跳過；既有通緝 **94 項**、商店 **180 項**、五個碰撞／畫質案例、v1.0／v1.1 真實存檔及完全離線 GPS 導航全數通過。其餘 `src/` 玩法模組已逐檔核對，與 v1.3.7 雜湊相同。

重跑觸控：先 `npm run build`，把 `index.html` 複製成 `/tmp/ls138/freeze/game.html`，另開終端執行 `python3 -m http.server 8210 --bind 127.0.0.1 --directory /tmp/ls138/freeze`，再執行 `python3 tests/browser-touch.py --url 'http://127.0.0.1:8210/game.html?telemetry=1' --out /tmp/ls138/evidence`。本次 [完整回歸與檔案一致性記錄](tests/evidence/1.3.8/checks.json)另列 Node、碰撞／畫質、舊存檔、離線、通緝及商店的結果。

**1.3.7 通緝與警察 AI：** 搶劫與玩家造成的高速撞擊會累積 1–5 星通緝。收銀機第一次有效搶劫仍至少兩星；再次成功搶劫會繼續升星。車輛／設施撞擊以至少 12 m/s 的有效撞擊速度計算，每增加 12 m/s 提高一級，最高五星；同一連串撞擊有 1.5 秒遊戲時間的去重保護。低速擦撞、AI 自己的事故或 AI 撞上靜止的玩家車輛不會新增這項高速犯罪。

出生街與環城公路的追兵會在安全車道生成，沿相通道路追逐；所有追逐警車與 FIB 車合計同時最多兩輛，舊存檔的大車隊也會套用此上限。不再新增停著不動的路障車；原 FIB、五星空中搜捕、車輛物理、三主角、商店、道路與 `ls-sundown:v1` 保留。連續避開警察視線 15 秒後一次解除全部通緝。一般事件按該次最高警星發給 $500／星（$500–$2,500），每次脫逃只領一次；死亡或重讀已完成的存檔不會重領。銀行劫案保留原本一次 $500,000，不另加一般脫逃獎金。

最終同一份 HTML 的完整 `NAV_BROWSER=1 LAP_CHECK=1 npm test` **233／233** 通過，無跳過；通緝 Playwright **94 項**、商店室內 **180 項**、既有五個碰撞／畫質案例、v1.0／v1.1 真實存檔和離線導航全數通過。實際畫面：[出生街追逐](tests/evidence/1.3.7/street-chase.png)、[環城公路追逐](tests/evidence/1.3.7/ring-chase.png)、[15 秒解除與 $1,500 獎勵](tests/evidence/1.3.7/escape-clear.png)。[1.3.7 驗證紀錄](tests/evidence/1.3.7/checks.json)包含候選雜湊、同 ID 車輛位移與測試範圍；瀏覽器使用 Chromium SwiftShader，未宣稱實體 iPad、RTX 硬體 FPS 或有車流環城全圈實測。

**1.3.6 道路移除：** 已移除從市區斜向東北的道路，以及附帶的示範高架、下層支路和連接匝道。銀行前的斜向瀝青不再覆蓋建築。出生地後方原有的 COVE 橋和已修好的單一匝道保留；沙漠仍可經好麥塢山路與外環抵達。剛好停在被移除路面上的舊存檔角色和汽車，讀檔時會在原本 X/Z 位置回到現存地形；飛行與降落傘狀態不會被強制落地，存檔鍵仍是 `ls-sundown:v1`。

實際 Chromium 對照：桌面地圖[移除前](tests/evidence/1.3.6/map-before.png)／[移除後](tests/evidence/1.3.6/map-after.png)，銀行街景[移除前](tests/evidence/1.3.6/street-before.png)／[移除後](tests/evidence/1.3.6/street-after.png)，手機觸控地圖[移除前](tests/evidence/1.3.6/mobile-map-before.png)／[移除後](tests/evidence/1.3.6/mobile-map-after.png)。完整回歸 **170／170** 通過、無跳過；商店室內 **180 項** 與既有五個碰撞／畫質案例通過。v1.0、v1.1 真實舊存檔、出生街實際行車和完全離線地圖導航也通過。[1.3.6 驗證紀錄](tests/evidence/1.3.6/checks.json)保存同一受測 HTML 的雜湊與測試條件。

**1.3.5 商店室內：** 徒步走到 LARK 麵包店或 COVE MART 便利店門口，按 **F** 進入。室內使用第一人稱鏡頭，以 WASD 走動；靠近收銀臺按 **F** 可取得 $2,000–$5,000，並觸發兩星通緝。原本已有更高星數時不會降星。每間收銀機各有 10 分鐘遊戲時間的補款冷卻，重讀存檔或換主角都不會清除。回到 EXIT 門口按 **F** 返回街頭；便利店左側也保留彈藥補給。地圖可選「出生區商店街」或「海灣便利店入口」導航。

實機畫面：麵包店[室內](tests/evidence/1.3.5/bakery-indoor.png)／[收銀機搶劫](tests/evidence/1.3.5/bakery-robbery.png)，便利店[室內](tests/evidence/1.3.5/convenience-indoor.png)／[收銀機搶劫](tests/evidence/1.3.5/convenience-robbery.png)。室內 Playwright 的 180 項檢查通過；完整 `NAV_BROWSER=1 LAP_CHECK=1 npm test` 為 165／165 通過、沒有跳過。v1.0、v1.1 真實舊存檔遷移與離線地圖導航亦通過。

現有 Playwright 的 graphics、controls、fixture、person、vehicle 五個案例全數通過。畫質案例從預設 Ultra 啟動，再用實際設定介面切換四檔；使用 Chromium SwiftShader 軟體渲染與 120 秒影格等待，不調低畫質或改動斷言。候選檔雜湊、檢查項目與測試條件收錄於 [1.3.5 驗證紀錄](tests/evidence/1.3.5/checks.json)。

重跑本次道路對照時，將 `git show v1.3.5:index.html` 保存為測試目錄的 `freeze/before.html`，將本次建置保存為 `freeze/game.html`。用另一個終端機執行 `python3 -m http.server 8206 --bind 127.0.0.1 --directory 測試目錄/freeze`，再執行 `python3 tests/browser-retired-roads.py --work 測試目錄`。測試只在主畫面安排普通存檔，使用真實按鈕與滑動，唯讀量測 WebGL 矩陣及地圖像素；不修改場景、時鐘、亂數或遊戲中的玩家位置。

**1.3.4 沿路街景：** 按 **M → 出生區商店街**，就能導航到麥可出生地旁的麵包店。市中心添了唱片行和公寓，也翻新了餐館、書店和裁縫店的門面。城外道路可看到海濱旅館、好麥塢山區住宅、沙漠公路的維修棚，以及機場外圍的物流廠房。新建物有碰撞，沿用現有的存檔；本次新增的是建築外觀，未加入店內空間。

同位置實機對照：商店街[更新前](tests/evidence/1.3.4/city-before.png)／[更新後](tests/evidence/1.3.4/city-after.png)，海濱公路[更新前](tests/evidence/1.3.4/coast-before.png)／[更新後](tests/evidence/1.3.4/coast-after.png)。跑車[沿出生街前進約 67 公尺](tests/evidence/1.3.4/street-drive.png)，車況維持 100%。[測試紀錄](tests/evidence/1.3.4/checks.json)也包含上橋、走橋下及斷網開圖導航的結果。

**1.3.3 出生區高架：** 按 **M → 出生區高架匝道**，跟著 GPS 開到改車王旁的[藍色路牌](tests/evidence/1.3.3/entrance.png)。直行上坡，到平臺後向左或向右轉入橋面。對照麥可出生街[修補前](tests/evidence/1.3.3/street-before.png)與[修補後](tests/evidence/1.3.3/street-after.png)的同一段路，原本遮住整輛車的柏油已移除。

**1.3.2 跨海大橋：** 按 **M**，在「目的地／快速選取」選 **跨海大橋上橋匝道**。沿 GPS 抵達南岸公路的綠色路牌後，駛入匝道，順著車道就會接上跨海大橋，不需要跳車或傳送。[實駕到達橋面的畫面](tests/evidence/1.3.2/deck-end.png)。

1.3.1 修正了山路被地形遮住、市區高架讀檔掉到橋下，以及路緣穿過交叉路口的問題。[查看修補前後的遊戲畫面與實測紀錄](tests/ROAD-CLIPPING-1.3.1.md)。

## 第一次進城

麥可穿藍西裝，起始資金 $50,000，子彈時間能放慢周遭的車流與敵人。富蘭克林穿綠衛衣，起始資金 $15,000，在汽車上可發動駕駛專注。崔佛穿白背心，起始資金 $5,000，狂暴期間攻擊傷害加倍，受到的傷害降低 80%。技能持續 8 秒，啟動後 24 秒可再次使用。

- **WASD** 移動或駕駛。點擊街景鎖定滑鼠，移動滑鼠轉動鏡頭，左鍵攻擊。**Esc** 解除鎖定或暫停。
- **Tab** 切換主角；**E** 發動技能。**F** 進出載具、使用商店或操作金庫。
- **按住 Q** 打開武器輪盤，移動滑鼠或按 **1–6** 選擇，放開 Q 確認。槍店提供彈藥補給。
- **Shift** 徒步奔跑；已安裝氮氣的汽車可加速。**Space** 跳躍或升高，**C** 降低飛行高度；高處離機會自動開傘。
- **R** 切換車內合成電台。**M** 打開全圖，點一下即可設定導航點。點左下角雷達也可開圖。
- 手機以左下搖桿移動，拖曳街景轉向，右側按鈕提供同樣的切角、武器、互動、升降與攻擊操作。

## 全境地圖與 GPS

按 **M** 或點左下角雷達開圖。全圖分成 50 × 50 格，每格 1 公里；原點為 Chunk [25, 25]，兩軸由 0 編至 49。拖曳平移，滾輪、雙指或 **＋／－** 改變比例。點一條街，或從清單選地標，再關閉地圖：車前的紫色光帶會沿相通的路面轉彎、上橋或進隧道。目的地不在可行駛的道路上時，末段另有提示。若只想先看遠方地標，在平時選「計程車前往」；通緝與劫案期間不能叫車。

## 六區的第一站

- **市中心**：從太平洋銀行的 H 光圈出發，穿過霓虹街，沿立交橋或隧道接上外環。花園銀行塔與發光的 FIB 總部是返回市中心時的辨識點。
- **好麥塢山莊**：沿山路穿過豪宅區。在 VINEWOOD 立體字牌附近轉往格里菲斯天文台，可從露台回望市區。
- **威斯普奇海灘**：沿金色沙灘旁的步道走到摩天輪碼頭。想開快艇，請選「碼頭遊艇登船點」，靠近船側按 **F**。若要橫越海灣，選地圖上的跨海大橋入口，沿 12 公里的橋面駛往西部離島。
- **洛聖都國際機場**：主跑道長 2,500 公尺，旁邊另有 2,200 公尺的跑道。機場停有兩架客機及兩架特技飛機；可在登機點按 **F**，用 **W** 加速、**Space** 爬升。
- **布萊恩郡沙漠**：由拖車小鎮開往桑庫多基地。重裝坦克與直升機各有自己的登車點；直升機用 **Space／C** 升降。
- **乞力耶德山**：越野山道通往海拔 1,200 公尺的跳傘台。走到平台盡頭往外跳，達到開傘落差後會展開降落傘。

外環全長約 34.24 公里。以原版跑車從靜止起步，使用遊戲本身的轉向、碰撞步進與路面模型，在無車流條件下跑完一圈為 **6 分 41 秒**。有車流或遇到事故時，旅程會更久。原外環仍在舊都會區；新州際公路另向外延伸。

## 市中心任務

市中心 **H** 是太平洋銀行大劫案。徒步踏入光圈，應付守衛後走到金庫，根據 HUD 的目前符號與目標符號按 F，完成四次同步。拾取現金袋後會觸發五星通緝。連續躲開警察視線 15 秒即可一次清除通緝；成功脫身後，當前角色領取一次 $500,000。住院會中止尚未完成的任務。

原街區的 35 名路人仍會遊走、聽到槍聲逃跑。開到其他區域，附近道路會載入當地行人、巡航車輛與可撞斷的街燈。追逐車隊最高兩輛，FIB 裝甲車也計入此上限；高星通緝仍保留警用直升機。把汽車開進改車王的光圈按 F，可買車漆和氮氣。

## 1.1：街頭碰撞

車輛在每秒 60 次的固定物理步進中檢查接觸。側面擦撞、追撞與迎頭對撞會產生不同方向的衝量；停車、一般車流和通緝警車都參與碰撞。車內 HUD 會顯示剩餘車況與引擎起火警告。看到引擎起火提示時，按 **F** 離開並遠離車輛，不必等倒數結束。

可以慢速抵住路燈或消防栓，也可加速撞斷它們。斷裂的設施依撞擊方向翻滾，至少 30 秒後才會在鏡頭外重置。碰撞行人會觸發帶關節的倒地物理效果、紅色地面提示與 $50–$250 的現金。玩家撞擊或射擊警員，通緝至少升至三星；路上其他駕駛造成的事故不算在玩家身上。

[查看 1.1 版瀏覽器實測數據與畫面](tests/VALIDATION.md)，包括撞斷路燈、行人落地掉錢、計程車回彈及 F 鍵跳車逃生。

## 存檔與畫質

遊戲每五秒及重要事件後把進度寫進 `localStorage`，包含角色狀態、載具改裝、任務階段與資金。沒有跨裝置同步。不同瀏覽器、網站來源及下載檔案通常各有獨立存檔；清除網站資料、使用無痕模式或禁止本機儲存會影響保留時間。

保留原版的儲存鍵 `ls-sundown:v1`。1.0、1.1 和 1.2 的玩家可在原網址直接繼續，不必清檔。沒有車損欄位的舊車輛視為完好。

在 M 地圖選「FIB」可沿街走進總部門廳。選東側跨海橋入口後，沿橋面向西行駛便能到離島；橋面高出海平面 65 公尺。想從高處看橋，可到乞力耶德山頂，選半徑 5 格，朝西南方海灣看。山頂北側的跳台可以疾跑跳出並自動開傘。

有路的遠景區塊會以低細節模型顯示巡邏車、行人和路燈；接近玩家時才使用可搶車、可撞飛和可撞斷的實體。山徑與開放水域按地貌生成，不會在海上生成路人。

### 圖形與區塊載入設定

在主畫面或遊戲右上角按齒輪，也可按 **Esc → 圖形與區塊載入設定**。先選低、中、高或 RTX 5070 電影級，再微調。變更直接儲存在本機，不必回主畫面。手機建議從低檔開始；若在意清晰度，可以只調抗鋸齒或解析度，不必把所有設定一起拉高。

- **載入半徑**：1 到 5 格。以玩家所在格為中心，半徑 1 會保留中央及周圍共 9 格；半徑 5 的中央區最多 121 格。最外側兩格的中心相距 10 公里。到了世界邊緣只載入界內區塊。縮小半徑會釋放外圈，放大時先補鄰近區塊；遠景霧度隨半徑與高度改變。
- **陰影和泛光**：陰影可關閉，也可選 512、1024、2048 或 4096 的軟陰影圖。泛光可單獨關閉或改強度。4096 是軟陰影解析度，不是硬體光線追蹤。
- **解析度和邊緣**：選 0.75×、原生 1.0× 或 1.5× 超採樣，並獨立選擇關閉、FXAA 或 SMAA。瀏覽器或裝置上限可能降低實際繪圖緩衝區尺寸。
- **反射和水面**：環境反射與水面細節可分別開關。Ultra 的光照會由黃昏轉入夜色，雨夜路面的反光也會改變。WebGL 使用程式化材質和環境反射，不需要 RTX 或 DLSS。
- **效能監控**：打開後，HUD 顯示實際渲染 FPS、已載入區塊數與玩家網格座標。進入暫停選單時停止模擬和 FPS 取樣，但區塊佇列仍可完成新的載入範圍。

## 從原始碼建置

需要 Node.js 20 或更新版本。開發用模組在 `src/`，原創 SVG 在 `art/`，提交的 `index.html` 是可直接發佈的產物。

```sh
npm ci
npm run build
npm test
# 如需用 HTTP 在本機測試：
python3 -m http.server 8174
```

若已安裝 Python Playwright 和 Chromium，可在另一個終端執行瀏覽器測試。測試以普通存檔安排起始位置，再送出鍵盤油門輸入；診斷模式只提供唯讀快照，不提供觸發碰撞或傷害的指令。

```sh
python tests/browser-impacts.py --executable /usr/bin/chromium --output /tmp/impact-results.json
python tests/browser-save-upgrade.py
python tests/browser-v11-save.py
# 關閉網路，從 file:// 開啟單檔，測試啟動與地圖
python tests/browser-offline.py
GAME_URL=http://localhost:8174/index.html?telemetry=1 python tests/browser-expedition.py
python tests/browser-highway.py --candidate-ready --url http://localhost:8174/index.html?telemetry=1
# 用正式車輛模型與鍵盤轉向邏輯跑完整外環（無背景車流）
LAP_CHECK=1 node tests/expedition-lap.mjs
```

要重跑 1.3 的設定、行車與存檔測試，先在另一個終端機用 `python -m http.server 8174` 提供專案根目錄，再執行：

```sh
export GAME_URL='http://127.0.0.1:8174/index.html?telemetry=1'
export LS_QA_WORK="$(mktemp -d)"
mkdir -p "$LS_QA_WORK/evidence"
printf 'BUILD 1.3.x SHA256 %s\n' "$(sha256sum index.html | cut -d' ' -f1)" > "$LS_QA_WORK/CANDIDATE_READY"
python tests/browser-state50.py --wait-seconds 0
python tests/browser-bridge50.py --reuse-fixture --wait-ready 0
NAV_BROWSER=1 LAP_CHECK=1 npm test
```

室內由 `src/shop-layout.js` 定義門口與房間座標，`src/shop-interior-models.js` 建立批次幾何和碰撞。`src/shop-interiors.js` 處理 F 鍵進出、收銀機距離、HUD 與室內讀檔；`src/action.js` 沿用原通緝和錢包系統，獨立保存 `shopRobberies`，不改動銀行劫案進度。

1.3.7 的通緝常數與撞擊嚴重度位於 `src/wanted-policy.js`。`action` 新增的脫逃計數、最高警星與最後獎勵都是選填欄位，不改存檔版本或儲存鍵。交通與設施求解器只新增玩家撞擊通知，不改動 Hitbox、衝量、破壞動畫、血量或引擎倒數。

追逐存檔會保留最後目擊點；藏匿中重讀不會讓警車或直升機重新得知玩家的位置。舊版離路警車只會沿無建築、無水域的同高度短路徑回到路面，不會傳送。正式迴圈在原有碰撞步進之後結算通緝：若同一步剛好發生新犯罪或死亡，便不發脫逃獎勵。

新版通緝瀏覽器測試只在主畫面安排普通 v1 存檔，之後使用真正的 W／F／Esc 輸入及唯讀診斷。街道和環城案例驗證短程駕駛與同 ID 警車移動；兩輛舊損毀車的案例獨立驗證完整 15 秒藏匿、一次獎勵、暫停及重讀，不宣稱這個計時案例是駕車甩尾逃脫。凍結並提供同一建置後執行：

```sh
python3 tests/browser-wanted.py --url "$GAME_URL" --out /tmp/ls137-wanted
```

存檔仍使用 `ls-sundown:v1` 與 `version: 1`。新的 `shopInteriors.location` 是選填欄位，舊存檔不需要遷移。室內存檔的 `motion.pos` 和當前主角位置會保存為真實店門口；新版再由選填欄位恢復室內位置，舊版讀取時則安全留在街上。三主角錢包、武器與載具資料沿用原格式。

下列測試使用同一個建置檔，以普通存檔安排門口起點，再透過 Playwright 實際按 F、W、S 驗證兩店進出、收銀機搶劫及重讀存檔。先用上面的 8174 伺服器提供遊戲，再執行：

```sh
SHOP_QA_WORK="$(mktemp -d)"
sha256sum index.html | cut -d' ' -f1 > "$SHOP_QA_WORK/CANDIDATE_READY"
python tests/browser-shop-interiors.py --url "$GAME_URL" --work "$SHOP_QA_WORK"
```

若在軟體渲染主機重跑原有撞擊／畫質測試，可設定 `PLAYWRIGHT_FRAME_TIMEOUT_MS=120000`，並以 `--executable /usr/bin/chromium` 指定已安裝的瀏覽器。省略該環境變數時，仍使用原來的 25 秒影格等待。

GitHub Pages 從 `gh-pages` 分支的根目錄發佈。修改原始碼後，在 `main` 重新建置、提交並推送，然後執行 `git push origin main:gh-pages` 更新正式站。不需資料庫或環境變數。

[1.3 世界／圖形實測](tests/STATE-VALIDATION.md) · [1.2 全境版本的測試條件與結果](tests/EXPEDITION-VALIDATION.md)

## 授權

專案原創程式與圖像以 [MIT](LICENSE) 釋出。Three.js r170 採 MIT，Barlow Condensed 與 Space Grotesk 字體採 SIL Open Font License；來源與完整授權收錄於 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)，並隨 HTML 一併提供。遊戲不包含原作的模型、地圖、錄音或商標圖檔。既有作品、商標及角色名稱的權利屬各自權利人，本授權不涵蓋這些權利；本專案與 Rockstar Games 或 Take-Two 無關。
