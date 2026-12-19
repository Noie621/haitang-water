# 副駕導航（iPhone）

這個 App 自己導航，不用 Google Maps，解決三個問題：

| 問題 | 怎麼解決 |
|---|---|
| 轉彎、換匝道看不清楚要走哪裡 | 用 Mapbox 導航畫面：**車道指引**（下匝道前標出要走哪幾線）、**交流道放大圖**、中文轉彎語音 |
| 沒有科技執法提醒 | 用警政署「測速執法設置點」開放資料，在 1 公里、500 公尺、200 公尺前用語音提醒，畫面顯示距離倒數 |
| 沒有超速提醒 | 顯示車速和限速牌（靠近測速點時用測速點限速，否則用 Mapbox 道路限速），超過就整塊變紅並用語音警告 |

另外有一個 **「只開測速提醒（不導航）」** 模式：可以一邊用 Google Maps 導航，一邊讓這個 App 在背景用語音提醒測速和超速。

## 需要準備

1. **一台 Mac**，裝好 **Xcode**（App Store 免費下載）
2. **Apple ID**：免費的就能把 App 裝到自己的 iPhone，但每 7 天要從 Xcode 重新安裝一次。付費開發者帳號（每年 US$99）可以裝一年，也能用 TestFlight
3. **Mapbox 帳號**（https://account.mapbox.com 免費註冊），只要一把**公開金鑰**（`pk.` 開頭，註冊後在 Access tokens 頁面就有一把 Default public token）

## 安裝步驟（在 Mac 的「終端機」執行）

```bash
# 1. 安裝產生 Xcode 專案的工具
brew install xcodegen

# 2. 填入公開金鑰
cd taiwan-nav
cp Secrets.example.xcconfig Secrets.xcconfig
open -e Secrets.xcconfig      # 把 pk.… 貼進去後存檔

# 3. 產生並打開專案（第一次打開時 Xcode 會下載 Mapbox SDK，要等幾分鐘）
xcodegen
open TaiwanNav.xcodeproj
```

在 Xcode 裡：
1. 左邊點 **TaiwanNav** 專案，到 **Signing & Capabilities**，Team 選你的 Apple ID，Bundle Identifier 改成你自己的唯一名稱（例如 `com.你的名字.taiwannav`）
2. 用傳輸線接上 iPhone，上方的裝置選你的 iPhone，按 ▶︎ 執行
3. 第一次安裝時，iPhone 要到「設定 → 一般 → VPN 與裝置管理」信任開發者，並到「設定 → 隱私權與安全性」開啟**開發者模式**
4. 定位權限建議選「**永遠**」，鎖定螢幕或切到 Google Maps 時才能繼續提醒

## 先在家測試（模擬行駛）

設定 → 打開「模擬行駛」→ 把 App 完全關掉再打開 → 搜尋目的地開始導航，車子會自己沿路線開。
可以先選一個你常搞混的交流道當目的地，看看：
- 下匝道前畫面上方有沒有出現**車道箭頭**（該走的車道會亮起）
- 有沒有出現**交流道放大圖**
- 經過測速點時有沒有**語音提醒**

測完記得把「模擬行駛」關掉、重開 App 再上路。

## 檔案說明

| 檔案 | 內容 |
|---|---|
| `NavigationLauncher.swift` | 規劃路線，開啟 Mapbox 導航畫面（車道指引、路口放大圖、限速牌都是內建的），再疊上測速面板 |
| `CameraAlertEngine.swift` | 判斷前方測速點（只算車頭前方、方向相符的點）、語音提醒、超速判斷 |
| `SpeedCamera.swift` | 下載並快取政府開放資料（每 7 天自動更新），CSV 中英文欄位都能解析 |
| `DriveHUDView.swift` | 車速、限速牌、測速距離面板 |
| `FreeDriveView.swift` | 不導航、只開測速提醒的全螢幕模式 |
| `ContentView.swift` | 首頁：搜尋目的地（Apple 地圖搜尋）、設定 |

## 先知道的限制

- **車道資料是否完整**：Mapbox 在台灣的車道與路口放大圖資料各地完整度不同。建議先開一段你常走、常搞混的交流道，確認有沒有顯示車道指引
- **測速資料**：警政署資料主要是固定式測速照相。各縣市的「科技執法」（闖紅燈、違規轉彎等）多半由縣市政府各自公布；如果找到 CSV 網址，可以在設定裡填「自訂 CSV 網址」
- **費用**：Mapbox 導航每個月有免費額度，個人自己用通常不會超過，正式使用前請到 Mapbox 的 Pricing 頁面確認
- **還沒在 Xcode 編譯過**：程式是在沒有 Mac 的環境寫的。Mapbox 相關的寫法已經對照過 Mapbox 官方原始碼和範例，但第一次編譯如果還是有錯誤，把錯誤訊息貼回來就能修
- **Mapbox 內建的測速資料**：Mapbox SDK 有一個實驗中的「道路攝影機」功能（測速、闖紅燈、區間測速），台灣有沒有資料還不知道；之後需要的話可以加進來，和政府資料一起用
- 開車時請勿操作手機，目的地請在出發前設定好
