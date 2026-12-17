# Cubby

**部署在你自己 Cloudflare 帳號上的短網址、檔案分享和貼文工具，免費方案就能跑。**

貼上網址就產生短網址；丟進檔案就產生下載連結；貼一段文字就產生有語法高亮、可以分享的頁面。整個服務是一個 Cloudflare Worker，檔案存在 R2，資料存在 D1，使用你自己的網域。

[English](./README.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/spencerkuku/cubby)

## 功能

- **一個輸入框搞定**：貼網址、打文字或拖檔案進來都可以，它會判斷你要做什麼。
- **短網址**：可以自訂短碼（中英文都可以，例如 `/我的連結`），建立後還能改目標網址，並記錄點擊統計。
- **檔案分享**：預設每個檔案最大 5 GiB。大檔案會切成 50 MiB 的分段平行上傳，有進度條，失敗會自動重試。下載支援續傳（`Range`）和快取（`ETag`）；圖片、影片、音訊和 PDF 可以直接在瀏覽器預覽。放錯檔案時可以直接更換，連結不變。
- **文件線上預覽**：Word（`.docx`）、Excel（`.xlsx`、`.xls`、`.ods`、`.csv`）、PowerPoint（`.pptx`，簡化版）和文字／程式碼檔案，會在預覽頁直接顯示，旁邊有下載按鈕；PDF 使用瀏覽器內建的檢視器。轉換在訪客的瀏覽器內完成，檔案不會送到第三方服務。`curl` 等腳本仍會拿到原始檔，加上 `?raw` 也可以強制下載原始檔。
- **文字貼文**：有語法高亮，也有純文字版本。
- **每個項目都能加保護**：密碼、觀看次數上限、閱後即焚、到期時間、私人模式。
- **收件連結**：把連結傳給別人，對方不用註冊就能上傳檔案給你。你可以限制檔案數、單檔大小和到期時間。
- **點擊分析**：每個項目都有每日次數、國家、來源網站和裝置的統計。
- **訪問紀錄**：每一次訪問和下載都會記下對方的 IP 位址、國家、網路業者和裝置；可以看單一連結的，也可以看全部並用 IP 搜尋。
- **防 bot**：自稱是爬蟲的程式（搜尋引擎、AI 爬蟲、SEO 爬蟲、整站下載工具、無頭瀏覽器）一律拒絕，所有頁面都標成 `noindex`，一直亂猜連結的 IP 會被鎖住。
- **Passkey 登入**：用 Face ID、指紋或裝置的螢幕鎖進後台，不必輸入管理員權杖；還能一鍵登出其他所有瀏覽器。
- **API key**：分成「只能上傳」和「完整權限」兩種，每台裝置可以各自撤銷。
- **現成的工具整合**：ShareX（匯出 `.sxcu` 設定檔）、iOS 捷徑和 `curl`。
- **QR code**：每個連結都能產生。
- **備份與還原**：匯出成一個 JSON 檔。
- **每小時自動清理**：刪除過期項目和中斷的上傳。
- **中英雙語**：後台可以切換英文／繁體中文；訪客看到的頁面（密碼頁、文字分享頁、錯誤頁）會跟著瀏覽器語言。

## 部署

需要一個 Cloudflare 帳號和 Node.js 20 以上。帳號第一次使用時，要先在 Dashboard → R2 啟用 R2（免費方案就夠）。

### 方法 A：一鍵部署

點上面的 **Deploy to Cloudflare**。Cloudflare 會把這個 repo **複製一份到你 GitHub 帳號下的新 repo**（是複製，不是 fork），依照 `wrangler.jsonc` 裡的名稱建立 R2 bucket 和 D1 資料庫，請你設定 `ADMIN_TOKEN`，然後執行 `npm run deploy`（會一併套用 D1 migration）。之後每次 push 到你的 repo 都會自動重新部署。你的複製**不會**自動收到 Cubby 的新版本，請參考[更新到新版本](#更新到新版本)。如果你的帳號自動建立資源失敗，請改用方法 B。

### 方法 B：在自己電腦上部署

```bash
git clone https://github.com/spencerkuku/cubby.git
cd cubby
npm install
npx wrangler login

# 建立儲存空間（名稱要跟 wrangler.jsonc 一致）
npx wrangler r2 bucket create cubby-files
npx wrangler d1 create cubby-db      # 把印出來的 database_id 貼進 wrangler.jsonc

# 設定管理密碼（請用夠長的隨機字串）
openssl rand -hex 32 | npx wrangler secret put ADMIN_TOKEN

npm run deploy
```

打開 `https://<你的-worker>.workers.dev/admin`，用剛才設定的 token 登入。之後不想再輸入 token 的話，可以[新增 passkey](#用-passkey-登入)。

### 使用自己的網域

在 Cloudflare Dashboard 打開這個 Worker，進入 **Settings → Domains & Routes → Add → Custom domain**，加上例如 `go.example.com`。之後短網址就會是 `https://go.example.com/abc123`。

## 用 passkey 登入

管理員權杖刻意設得很長，所以在手機上、或在不是自己的電腦上很難輸入。只要新增一次 passkey，之後就能用 Face ID、指紋或裝置的螢幕鎖登入。不需要任何設定：每個部署都能用，`workers.dev` 和自訂網域都可以。

1. 到 `/admin` 用管理員權杖登入。
2. 打開 **設定 → Passkey**，取個名稱後按 **新增 passkey**，瀏覽器會問你要存在哪裡。
3. 之後登入頁就會出現 **使用 passkey 登入**。

補充說明：

- **其他裝置**：存在 iCloud 鑰匙圈、Google 密碼管理員或其他會同步的密碼管理員裡的 passkey，在登入同一個帳號的所有裝置上都能用（清單上會標示「已同步」）。不會同步的話，就每台裝置各新增一個，最多 20 個。
- **沒有 passkey 的電腦**：大部分瀏覽器可以改用手機驗證。選擇「使用手機或其他裝置」，再用手機掃描瀏覽器顯示的 QR code 即可。兩台裝置都要開啟藍牙。那台電腦上不會留下任何東西。
- **Passkey 只屬於一個網址**：在 `your-worker.workers.dev` 新增的 passkey，在 `go.example.com` 不能用。打算用自訂網域的話，請先設定好網域再新增；之後才換網域的話，要在新網址重新新增。
- **管理員權杖仍然有效**：所有 passkey 都遺失時要靠它登入，請把它存在安全的地方，例如密碼管理員。
- **裝置遺失時**：在另一台裝置登入，到 **設定** 按 **登出其他所有瀏覽器**，並把那台裝置的 passkey 從清單移除。已同步的 passkey 在每台裝置上仍受該裝置的螢幕鎖保護。

已經在使用 Cubby？[更新到新版本](#更新到新版本)後，設定頁就會出現 Passkey。它需要的資料庫變更會在部署時自動套用。

## 更新到新版本

Cubby 的新版本不會自動套用到你的部署。更新時，你在 Cloudflare 後台的設定（見[設定](#設定)）和所有資料都會保留。

### 如果你是用一鍵部署

Cloudflare 複製出來的 repo 不包含 `.github/workflows`，也跟這個 repo 沒有共同的 git 歷史，所以要先手動加一次更新用的 workflow：

1. 到你在 GitHub 上的 repo，選 **Add file → Create new file**，檔名填 `.github/workflows/sync-upstream.yml`，貼上 [sync-upstream.yml](https://github.com/spencerkuku/cubby/blob/main/.github/workflows/sync-upstream.yml) 的內容後 commit。
2. 之後想更新時，打開 **Actions → Sync with upstream → Run workflow**。它會把最新版 Cubby 合併進你的 repo 並 push，Workers Builds 就會自動重新部署。

它會保留一鍵部署寫進你 `wrangler.jsonc` 的內容（Worker 名稱、bucket 和資料庫名稱、`database_id`、網域路由），同時帶入 Cubby 的新設定。它不會改動你 `.github/workflows` 裡的檔案（GitHub 不允許 Actions 的 token 修改這些檔案）；如果新版本有改到這些檔案，執行結果會提示你，可以自己手動複製。如果無法自動合併，這次執行會直接失敗、不改動任何東西。想每週自動更新、不用手動按的話，把 workflow 裡的 `schedule` 區塊取消註解。

### 手動更新（或你是用 git clone 安裝）

```bash
git remote add upstream https://github.com/spencerkuku/cubby.git   # 只需要第一次
git pull upstream main             # 一鍵部署的 repo：第一次要加上 --allow-unrelated-histories
npm install
git push                 # 一鍵部署的 repo：Workers Builds 會自動重新部署
npm run deploy           # 本機安裝：部署並套用新的 D1 migration
```

如果 `git pull` 回報 `wrangler.jsonc` 衝突，保留你自己的名稱和 ID（`name`、`bucket_name`、`database_name`、`database_id`），其他變更都採用上游的版本；其他檔案的衝突也一律採用上游的版本。

## 設定

不做任何設定也能正常使用。要調整的話，在 Cloudflare 後台打開你的 Worker → **Settings → Variables and Secrets → Add**（類型選 *Text*）。這些變數刻意**不寫在** `wrangler.jsonc` 裡，所以你的設定不會進到 repo；而且 `keep_vars` 會讓你更新到新版本時保留這些設定。

| 變數 | 預設值 | 用途 |
| --- | --- | --- |
| `HOME_URL` | 空白 | 首頁 `/` 要跳轉到哪裡，例如你的個人網站。空白的話會顯示簡單的介紹頁。 |
| `FILES_HOST` | 空白 | 讓上傳的檔案從另一個網域提供，例如 `f.example.com`。需要有託管在 Cloudflare 的自有網域。詳見[檔案獨立網域](#檔案獨立網域)。 |
| `MAX_FILE_SIZE` | `5368709120` | 單一檔案大小上限（bytes，預設 5 GiB）。 |
| `SLUG_LENGTH` | `6` | 隨機短碼的長度（62⁶ 約 560 億種組合）。 |

### 檔案獨立網域

有自己的網域的話建議設定。上傳的檔案會改從跟後台不同的網域提供，檔案裡的任何內容（例如在瀏覽器裡開啟的 PDF）都碰不到你的登入狀態。

1. 在 Worker 加上兩個自訂網域（**Settings → Domains & Routes**），例如 `go.example.com` 給短網址和後台，`f.example.com` 給檔案。
2. 把 `FILES_HOST` 設成 `f.example.com`。

之後檔案連結會變成 `https://f.example.com/abc123`，主網域上的舊連結會自動轉過去。檔案網域只提供檔案，打不開後台和 API。

自訂網域是在後台設定，不寫在 `wrangler.jsonc` 裡。第一次更新版本後，請確認 **Domains & Routes** 裡的網域都還在。

Secret：用 `wrangler secret put ADMIN_TOKEN` 設定 `ADMIN_TOKEN`。更換它之後，所有瀏覽器都會被登出，已經輸入過的項目密碼也要重新輸入。Passkey 不受影響，所以如果是因為懷疑有人闖入才更換，請一併檢查 **設定 → Passkey**，把不認得的移除。

## API

用 `Authorization: Bearer <ADMIN_TOKEN 或 API key>` 驗證。所有回應都是 JSON，錯誤格式是 `{ "error": "..." }`。

建立任何項目都可以帶這些選項：

| 選項 | 型別 | 說明 |
| --- | --- | --- |
| `slug` | string | 自訂短碼：1–64 個字元，可用任何語言的文字、數字、`-` 或 `_`。回傳的網址會經過百分比編碼。已被使用時回傳 `409`。 |
| `expiresIn` / `expiresAt` | 秒 / Unix 毫秒 | 什麼時候失效。 |
| `maxViews` | number | 設成 `1` 就是閱後即焚。 |
| `password` | string | 訪客要先輸入密碼。上傳檔案時改放在 `X-Password` header。 |
| `private` | boolean | 只有你能從後台打開。 |
| `note` | string | 只有你看得到的備註。 |

### 短網址

```bash
curl -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"url":"https://example.com/long/path","slug":"promo","expiresIn":604800}' \
  https://go.example.com/api/links
```

### 檔案

```bash
# 單一請求上傳，最大約 90 MB
curl -T report.pdf -H "Authorization: Bearer $KEY" https://go.example.com/api/files/report.pdf

# 選項放在網址參數
curl -T secret.zip -H "Authorization: Bearer $KEY" -H "X-Password: hunter2" \
  "https://go.example.com/api/files/secret.zip?maxViews=1&expiresIn=86400"
```

更大的檔案用分段上傳，後台會自動處理：

1. `POST /api/uploads`，body 帶 `{ filename, size, contentType }`，會回傳 `{ slug, uploadId, partSize, partCount }`。
2. 每一段呼叫 `PUT /api/uploads/:slug/:partNumber?uploadId=…`。除了最後一段，每段都必須剛好是 `partSize` bytes。每次會回傳 `{ partNumber, etag }`。
3. `POST /api/uploads/:slug/complete`，body 帶 `{ uploadId, parts }`。
4. 要取消就呼叫 `DELETE /api/uploads/:slug?uploadId=…`。

多個檔案共用一個連結（後台一次上傳多個檔案時就是這樣做）：

1. `POST /api/bundles`，body 帶一般的選項（`slug`、`password`、`maxViews`、`expiresIn`⋯），會回傳這個集合。
2. 每個檔案上傳時帶 `bundle=<slug>`：`PUT /api/files/:name` 放在 query，`POST /api/uploads` 放在 body。檔案本身的選項會被忽略。
3. `POST /api/bundles/:slug/complete` 完成後就會公開。`/<slug>` 會列出所有檔案，每個檔案在 `/<slug>/<file>`。

集合的密碼、到期時間和私人設定會套用到裡面所有檔案。設了觀看次數上限時，每開啟一次頁面算一次，該訪客在一小時內都能下載裡面的檔案。

更換已上傳的檔案（放錯檔案時用，需要 full 權限）。連結、密碼、觀看次數、到期時間和統計都不變，只有內容、檔名和類型換成新的；集合裡的檔案也可以換。新檔案完整上傳之前，連結仍然提供舊檔案；上傳失敗或取消，舊檔案不受影響。

```bash
# 單一請求，最大約 90 MB。路徑不帶檔名的話會沿用原本的檔名
curl -T fixed.pdf -H "Authorization: Bearer $KEY" https://go.example.com/api/items/<slug>/file/fixed.pdf
```

更大的檔案用分段，流程和上傳相同，只是路徑換成 `/api/items/:slug/file/uploads`：`POST` 開始、`PUT …/uploads/:partNumber?uploadId=…` 傳每一段、`POST …/uploads/complete` 完成、`DELETE …/uploads?uploadId=…` 取消。

沒有密碼、到期時間和觀看次數上限的檔案，瀏覽器最多會快取一小時，所以已經開過舊檔案的訪客可能要過一陣子才會看到新的。

### 文字

```bash
curl -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
  -d '{"content":"console.log(1)","language":"javascript","title":"demo.js"}' \
  https://go.example.com/api/pastes
```

### 其他 API

| Method | 路徑 | 需要的權限 |
| --- | --- | --- |
| `GET` | `/api/items?kind=&q=&before=` | full |
| `GET` / `PATCH` / `DELETE` | `/api/items/:slug` | full |
| `GET` | `/api/items/:slug/stats?days=30` | full |
| `GET` | `/api/visits?slug=&q=&before=&limit=`（訪問紀錄；`q` 比對 IP、短碼或檔名的開頭） | full |
| `GET` | `/api/items/:slug/content`（擁有者下載，不計觀看次數） | full |
| `PUT` | `/api/items/:slug/file/:name`（更換檔案內容） | full |
| `GET` / `POST` / `DELETE` | `/api/inboxes`、`/api/inboxes/:id` | full |
| `GET` / `POST` / `DELETE` | `/api/keys`、`/api/keys/:id` | 僅 admin |
| `GET` / `POST` | `/api/export`、`/api/import` | 僅 admin |

公開網址：

| 路徑 | 用途 |
| --- | --- |
| `/:slug` | 跳轉、檔案或貼文頁面 |
| `/:slug/<任意名稱>` | 同一個檔案，網址比較好讀，例如 `/abc123/report.pdf` |
| `/:slug/raw` | 貼文的純文字版本 |
| `/:slug?download` | 強制下載，不在瀏覽器預覽 |
| `/u/:id` | 收件連結的公開上傳頁 |

## 安全性

這是給單一擁有者用的工具：你自己部署，只有你（和你發的 API key）能建立內容。訪客只能打開你分享出去的東西。

- **盡可能擋掉 bot 和爬蟲**：`User-Agent` 自稱是已知爬蟲的請求（Googlebot、GPTBot、ClaudeBot、AhrefsBot、Scrapy、無頭 Chrome 等）會收到 403，並在訪問紀錄裡標成「已擋下」。`robots.txt` 禁止所有爬取，每個回應都帶 `X-Robots-Tag: noindex`。同一個 IP（IPv6 以 /64 計）一分鐘內請求超過 30 個不存在的連結，就會被鎖 10 分鐘、任何連結都打不開。這是盡力而為的防護：鎖定狀態是各個 Cloudflare 機房各自記錄的，用自己的網域時最可靠。隨機短碼預設 6 個字元，把 `SLUG_LENGTH` 調大可以讓亂猜更不可行。聊天軟體的連結預覽、`curl` 和 ShareX 不受影響。偽裝成一般瀏覽器的 bot，程式本身分辨不出來，所以敏感的內容請加上密碼、到期時間、觀看次數上限或設成私人；用自己的網域時，也可以在 Cloudflare 後台替該網域開啟內建的 bot 防護。
- **訪問紀錄會儲存 IP 位址**：每一次計入的訪問和下載（不含密碼頁、`HEAD` 請求和續傳的區段）會連同 IP 位址、國家、網路業者、裝置和 `User-Agent` 保留 180 天，只有你看得到（後台「訪問紀錄」，或各連結的詳細資料）。IP 位址在許多地區屬於個人資料，有需要的話請在你自己的隱私說明裡提到。
- **上傳的檔案無法在你的網域上執行程式碼**：只有圖片、音訊、影片、PDF 和純文字會在瀏覽器顯示，其他類型（HTML、SVG、JavaScript…）一律強制下載。每個檔案回應都會帶 `X-Content-Type-Options: nosniff` 和沙箱化的 `Content-Security-Policy`。如果要完全隔離，可以把 `FILES_HOST` 設成另一個子網域，並把它也加成這個 Worker 的 custom domain，檔案就只會從那個網域提供。
- **登入**：使用 `HttpOnly`、`SameSite=Strict` 的 session cookie，網頁上的 JS 讀不到。會改變資料的請求還要帶自訂 header 來防 CSRF。Token 比對採用固定時間比較，避免時間差攻擊。Session 有效 30 天，持續使用時會自動延長。登出只會清掉該瀏覽器的 cookie；**設定 → 登出其他所有瀏覽器** 可以一次結束其他所有 session，更換 `ADMIN_TOKEN` 也有同樣效果。
- **Passkey**：依照 WebAuthn 標準實作，伺服器只儲存公鑰。每次登入都必須在裝置上用生物辨識或螢幕鎖確認，而且綁定你後台的確切網址（仿冒的釣魚網站拿不到任何可用的東西），並回應一個 5 分鐘內有效、只能用一次的挑戰值。只有管理員能新增或移除 passkey（API key 不行），備份檔也不會包含 passkey。管理員權杖仍然有效並作為備援，所以請維持夠長的隨機字串。
- **管理後台**：回應帶有嚴格的 `Content-Security-Policy`（不允許行內腳本）、`X-Frame-Options: DENY` 和 `nosniff`。
- **項目密碼**：用 PBKDF2-SHA256（十萬次迭代）雜湊後儲存。輸入密碼、登入、透過收件連結上傳，以及用 `Bearer` 標頭帶管理員權杖的請求，都有依 IP 的速率限制。腳本請改用 API key，不要用管理員權杖。
- **短網址**：目標只接受 `http(s)`，也不能指回短網址服務本身。
- **觀看次數上限**：計數是原子操作，兩個人不會同時拿到最後一次觀看。連結預覽機器人（Slack、Discord、iMessage…）不會消耗次數。
- **收件連結**：使用 22 字元的隨機 ID。透過它上傳的檔案一律是私人的，上傳者也不能自訂短碼。新建立的收件連結預設最多 10 個檔案、每個 100 MB、7 天後到期。限制可以清空，但不設限的連結在到期前，任何拿到連結的人都能上傳最大 `MAX_FILE_SIZE` 的檔案。
- **文件預覽頁**：用 CSP 限制只能執行本站自己打包的程式，文件裡的巨集或 HTML 都無法執行；試算表儲存格和文字一律當成純文字插入。開啟預覽頁不會消耗觀看次數，真正載入檔案時才會計算。
- **匯入備份時會重新驗證**：套用跟建立項目相同的規則，被竄改的備份檔無法塞進不安全的連結。
- `robots.txt` 禁止所有爬蟲，頁面也都標記為 `noindex`。

想替後台再加一道鎖？可以把 `/admin*` 和 `/api/*` 放到 [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/) 後面（50 人以內免費）。如果有用 API key 從腳本上傳，記得把 `/api/upload`、`/api/files/*`、`/api/uploads/*` 和 `/api/items/*/file*` 排除在 Access 之外。

## 費用

個人使用通常落在 Cloudflare 的免費額度內：

- **Workers**：每天 10 萬次請求。
- **R2**：10 GB 儲存空間，下載流量免費。
- **D1**：5 GB 儲存空間，每天 10 萬列寫入。每次造訪大約寫入 5 列統計資料。

使用前請到 Cloudflare 的價格頁面確認最新額度。

## 開發

```bash
npm install
cp .dev.vars.example .dev.vars   # 設定本機用的 ADMIN_TOKEN
npm run dev                      # 後台在 http://localhost:5173/admin
npm run check                    # 型別檢查 + 測試（在 Workers runtime 裡跑 Vitest）
```

專案結構：

```
src/worker/    Cloudflare Worker（Hono）：路由、驗證、儲存、清理
src/client/    後台與上傳頁（Preact + Vite）
src/shared/    前後端共用型別
migrations/    D1 資料表結構
test/          在真實 runtime（Miniflare）跑的整合測試
```

修改 `wrangler.jsonc` 的 binding 後，要執行 `npm run types`。資料表變更請在 `migrations/` 新增檔案，`npm run deploy` 會在新程式上線前先套用。

## 授權

[MIT](./LICENSE)
