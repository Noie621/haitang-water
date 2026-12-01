# LINE 訂單小幫手設定步驟

先完成 `安裝說明.md` 的網頁版，再做這份。約 20 分鐘。

## 用法（給同事看）

在 LINE 群組裡：

| 輸入 | 結果 |
|---|---|
| `#訂單` + 客人的訊息 | AI 整理成訂單，寫進訂單表，並回覆整理結果 |
| `@小幫手` + 客人的訊息 | 同上 |
| `#今天`、`#明天` | 列出當天的待完成訂單 |
| `#說明` | 使用說明 |

例：`#訂單 王小明 12/6 早上9點 SUP 大人2小孩1 0912345678`

- 沒有 `#訂單` 或 @ 的一般聊天，機器人不會理
- 缺日期或姓名時不會建立，會回覆請你補上
- 整理錯了：到網頁把那筆勾掉，再重傳一次正確的
- LINE 建立的訂單一樣會出現在網頁，也會寄提醒信

---

## 步驟 1　申請 LINE 官方帳號
1. 到 [LINE Official Account Manager](https://manager.line.biz/) 用你的 LINE 登入 →「建立 LINE 官方帳號」，名稱例如「海棠島訂單小幫手」
2. 進入帳號 → 右上「設定」→ 左邊「Messaging API」→「啟用 Messaging API」→ 建立或選擇一個「服務提供者」
3. 左邊「回應設定」：
   - 「聊天」關閉
   - 「自動回應訊息」關閉
   - 「Webhook」開啟

## 步驟 2　拿到 LINE 的 Channel access token，並開放加入群組
1. 到 [LINE Developers](https://developers.line.biz/console/) → 選剛才的服務提供者 → 點那個 channel
2. 「Messaging API」分頁最下面「Channel access token (long-lived)」→「Issue」→ 複製（等一下要用）
3. 同一頁「Allow bot to join group chats」→「Edit」→ 改成「Enabled」

## 步驟 3　申請 Claude API 金鑰
1. 到 [Claude Console](https://console.anthropic.com/) 註冊登入
2. 「Billing」先儲值（例如 US$10，一個月 300 筆訂單大約 US$3～5）
3. 「API Keys」→「Create Key」→ 複製（只會顯示一次）
4. 建議在「Limits」設定每月花費上限，避免意外

> 金鑰只放在 Apps Script 的指令碼屬性，**不要**貼在 LINE、Email 或程式碼裡。

## 步驟 4　貼上程式
1. Apps Script 專案：「檔案」旁的 ＋ →「指令碼」→ 命名 `LINE機器人`，貼上 `LINE機器人.gs`
2. `程式碼.gs` 也換成最新版（有小幅修改）
3. 儲存

## 步驟 5　設定指令碼屬性
專案設定 → 指令碼屬性，新增：

| 屬性 | 值 |
|---|---|
| `LINE_CHANNEL_TOKEN` | 步驟 2 的 Channel access token |
| `ANTHROPIC_API_KEY` | 步驟 3 的 Claude API 金鑰 |
| `LINE_WEBHOOK_KEY` | 自己打一串 20 個字以上的英文數字亂碼，例如 `hT8kQ2mZ9vLw4xPr7nBc` |
| `LINE_ALLOWED_IDS` | 先留空，步驟 8 再填 |

## 步驟 6　授權並部署
1. 編輯器函式選單選 `setupReminders` →「執行」→ 允許授權（這次會多要求「連線到外部服務」）
2. 部署 → 管理部署作業 → 鉛筆 → 新版本 → 部署

## 步驟 7　設定 Webhook 網址
回到 LINE Developers →「Messaging API」分頁 →「Webhook URL」→「Edit」，貼上：

```
https://script.google.com/macros/s/AKfycbwPM7IcunBLElmLqzC-1Jhhs0j1VmdeV48XOIT1xPaJYFKAii2EVXC41AfSLtXqx9-g/exec?key=你的LINE_WEBHOOK_KEY
```

按「Update」，再打開下面的「Use webhook」。

> 按「Verify」可能顯示錯誤（Google 的網址會轉址），這是正常的，用步驟 8 實際測試就好。

## 步驟 8　加入群組並開通
1. 用手機把官方帳號加為好友，再邀請它進同事群組
2. 在群組輸入 `#ID`，機器人會回一串 `C` 開頭的 ID
3. 把這串 ID 貼到指令碼屬性 `LINE_ALLOWED_IDS`，儲存（不用重新部署）
4. 在群組輸入 `#說明`，有回覆就成功了
5. 試一筆：`#訂單 測試 明天下午3點 SUP 2人`，再到網頁把這筆勾掉

---

## 常見問題
| 狀況 | 解決 |
|---|---|
| 輸入 `#ID` 沒反應 | 檢查步驟 1 的「Webhook」有開、步驟 7 網址的 key 和 `LINE_WEBHOOK_KEY` 完全一樣、步驟 6 有部署新版本 |
| 回覆「還沒開放使用」 | 步驟 8 的 ID 沒填對 |
| 回覆「Claude API 金鑰錯誤」 | 重新複製 `ANTHROPIC_API_KEY`，前後不要有空白 |
| 回覆「AI 整理失敗」 | Claude Console 的 Billing 是否還有餘額 |
| 機器人沒辦法加進群組 | 步驟 2 的「Allow bot to join group chats」要開 |
| 想看錯誤紀錄 | Apps Script 左側「執行作業」 |

## 安全說明
- 網頁網址是公開的，所以 Webhook 網址多加了 `?key=`，沒有正確 key 的請求一律不處理。這個網址不要外流
- 只有 `LINE_ALLOWED_IDS` 裡的群組能建立訂單、查詢訂單
- Apps Script 讀不到 LINE 的簽章，無法做官方建議的簽章驗證，所以靠上面兩層保護
