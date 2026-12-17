# G.I. No.025 風險骰子模擬器 (HxH Risky Dice Simulator)

以一番賞《HUNTER×HUNTER》GREED ISLAND 指定口袋卡片 **No.025 風險骰子（Risky Dice）** 為主題的 3D 翻倍生存模擬器，完整保留「臺灣擲筊模擬器」的登入、排行榜、個人戰績、管理後台、SSE 跑馬燈與 Canvas 認證卡功能，並採用**方案 A（共用 `users` 帳號表 + 遊戲表加 `risky_dice_*` 前綴）**與擲筊專案共用同一個資料庫。

## 遊戲規則
- **20 面正二十面體（d20）**：19 面「大吉」（95%）、1 面「大凶」（5%）。
- **翻倍機制**：起手 **$1**，每次擲出「大吉」獎金 **×2**（$1 → $2 → $4 → $8 → ... → $2^n$）。
- **即死結算**：一旦擲出「大凶」，角色死亡並停止計算，將該輪最高連勝次數寫入紀錄，下一輪重新從 $1 起手。
- **無限精度**：資料庫僅儲存連勝次數 `streak_count`，金額由後端 Python 整數與前端 `BigInt` 即時計算，永遠不會溢位。

## 共用資料庫架構（方案 A）
將本專案 `backend/.env` 的 `DATABASE_URL` 與 `JWT_SECRET` 設為與 `Taiwan_Moon_Blocks_Simulator` **完全相同**即可：
- **共用資料表**：`users`（Google / GitHub / Discord / 帳密登入完全互通）。
- **獨立資料表**：`risky_dice_states`、`risky_dice_records`、`risky_dice_logs`（完全不更動擲筊的 `users.current_streak`、`streak_records`、`throw_logs`）。

## 本地啟動

### 1. 後端 (`backend/`)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload --port 8000
```

### 2. 前端 (`frontend/`)
```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```
