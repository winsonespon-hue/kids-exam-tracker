# 小朋友學業成績記錄與分類獎勵追蹤 Web App（Kids Exam Tracker）

手機優先（Mobile-first）嘅家庭學業成績與積分獎勵管理應用，直接沿用「同事食飯分賬記賬 App (`lunch-split`)」同一套 AI Vision 設定，並以獨立嘅 Google Sheets + Google Drive 作為免費雲端後端，同時預留標準 SQL 資料層介面。

## 專案目錄結構

```text
kids-exam-tracker/
├── index.html                    # 手機優先單頁應用入口（支援家長管理模式 + 小朋友唯讀模式）
├── config.js                     # 預設設定檔（與 lunch-split 相同嘅 AI Vision 設定欄位）
├── styles.css                    # 溫暖明亮、手機優先設計系統（Vanilla CSS）
├── src/
│   ├── main.js                   # 主控制器（多子女切換、分頁導覽、小朋友唯讀安全隔離）
│   ├── services/
│   │   ├── dataService.js        # 獨立資料層模組（集中封裝 GAS doGet/doPost 與圖片上傳，方便日後遷移 SQL）
│   │   └── aiVisionService.js    # 沿用 lunch-split 同一套 AI Vision 引擎（OpenRouter / Gemini / Custom）
│   └── utils/
│       ├── rewardEngine.js       # 分類獎勵計劃與「唔合格扣減」規則引擎
│       └── chartRenderer.js      # 零依賴原生 SVG 成績趨勢折線圖
└── backend/
    └── Code.gs                   # Google Apps Script 後端（4+1 張 snake_case 工作表 + Exam_Papers 資料夾）
```

## 一步步設定與部署教學

### 第一步：建立獨立嘅 Google Sheet 同 Apps Script（切勿與食飯分賬共用）
1. 前往 [Google Sheets](https://sheets.google.com)，建立一個全新試算表，改名為 **`Kids_Exam_Tracker`**。
2. 於上方選單點選 **「擴充功能」→「Apps Script」**。
3. 刪除編輯器入面預設嘅 `myFunction()`，將本專案 `backend/Code.gs` 嘅完整程式碼複製貼上。
4. 修改第 22 行嘅 `DEFAULT_PASSCODE` 為你自訂嘅家長管理通行碼（例如 `'MYFAMILY2026'`）。
5. 按 `Ctrl+S`（或 `Cmd+S`）儲存，將 Apps Script 專案命名為 `Kids_Exam_Tracker_API`。

### 第二步：部署為 Web App
1. 點選右上角 **「部署」→「新增部署作業」**。
2. 左側齒輪選擇類型：**「網頁應用程式 (Web app)」**。
3. 設定如下：
   - **執行身分**：`我 (Me)`
   - **誰可以存取**：`所有人 (Anyone)`
4. 點選 **「部署」**，按提示授權存取 Google Sheets 與 Google Drive（程式會自動建立 `children`、`exam_records`、`reward_rules`、`redeem_logs`、`reward_catalog` 工作表，並喺 Drive 建立獨立資料夾 `Exam_Papers` 存放試卷原圖）。
5. 複製產生嘅 **網頁應用程式網址（以 `/exec` 結尾）**。

### 第三步：部署前端網頁（GitHub Pages / Netlify / 本機測試）
- **GitHub Pages（免費長期使用推薦）**：將整個 `kids-exam-tracker/` 資料夾推送到一個新嘅 GitHub Repository，於 Settings → Pages 開啟 `main` 分支即可獲得手機 HTTPS 網址。
- **提醒**：部署至公開 Repository 時，請保持 `config.js` 內嘅 `AI_API_KEY` 與 `PASSCODE` 留空，改於網頁「⚙️ 設定」分頁輸入（只儲存於你手機瀏覽器本機）。

### 第四步：於網頁內連線雲端與沿用 AI Vision 設定
1. 用手機打開網頁，點選底部 **「⚙️ 設定」**：
   - **☁️ 雲端同步**：貼上第二步嘅 Web App URL 與你設定嘅家長通行碼，按 **「儲存並測試連線」**。
   - **🤖 AI 試卷識別設定**：直接貼上你「食飯分賬 App」原本用緊嘅 **OpenRouter API Key**（或 Gemini Key），保留預設免費模型 `nvidia/nemotron-3.5-super-vl:free`（繁忙時會自動切換至 Gemma 4 免費備援模型），按 **「儲存 AI 設定」** 同 **「驗證 Key」**。

### 第五步：分享小朋友免密碼唯讀查看連結
1. 於 **「⚙️ 設定」→「子女檔案與唯讀連結」**，點選大仔或細仔旁邊嘅 **「🔗 複製唯讀連結」**。
2. 透過 WhatsApp / iMessage 傳給小朋友（網址格式：`https://你的網址/?mode=kid&child_id=child_elder&gas=...`）。
3. 小朋友點開後無需密碼即可查看自己嘅積分進度條、各科成績趨勢圖、試卷原圖及獎品願望清單；所有編輯按鈕均會隱藏，且後端 `doPost` 會對任何無效通行碼回傳 `403 FORBIDDEN`。

## 日後遷移至 SQL 資料庫（PostgreSQL / Cloud SQL / MS SQL Server）
- 所有表名與欄位均已採用標準 `snake_case`（主鍵為第一欄 `*_id`）。
- 前端所有讀寫均集中於 `src/services/dataService.js`，將來轉用 REST API / SQL 後端時，只需修改 `dataService.js` 內嘅請求方法，所有 UI 元件與規則引擎皆無需改動。
