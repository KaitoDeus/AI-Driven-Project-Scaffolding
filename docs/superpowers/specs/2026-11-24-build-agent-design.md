# Thiết kế: Build Agent (AIPSO giai đoạn 2)

> Ngày: 24/11/2026 · Trạng thái: CHỜ DUYỆT · Phạm vi: giai đoạn 2, việc #6–#7 trong `PROCESS.md`

## 1. Mục đích

Hiện luồng AIPSO dừng ở "gói ngữ cảnh". Người dùng phải tải ZIP, tự mở Claude Code và tự chạy. Build Agent nối nốt khúc cuối. Sau khi sinh gói, AIPSO **tự động**:
- cho Claude Code code xong web theo `PROMPT.md`;
- kiểm tra kết quả;
- chạy web local;
- trả link trên trang dự án;
- gửi thời gian, token, chi phí lên Dashboard.

Đây là điều kiện để demo "bấm **Tạo** là ra website chạy được" cho mentor và hội đồng, đúng như mô tả đề tài (Build Agent trong đội 1 Agent tổng + 5 Agent).

## 2. Mục tiêu / Không làm / Thất bại nếu

**Mục tiêu**
- Gói sinh xong và Validator 0 lỗi thì job build **tự vào hàng đợi**. Trang dự án có thêm nút **Build lại**.
- Build chạy **không tương tác** từ đầu đến cuối. Bên trong 1 dự án vẫn chạy **song song 2 làn** (`backend-dev` ∥ `frontend-dev`) như `PROMPT.md` đã quy định.
- Trang dự án hiện tiến độ theo thời gian thực: đang chuẩn bị, đang code, subagent nào đang chạy, task x/y, nghiệm thu x/y, link web.
- Build xong thì web **đang chạy** tại `http://localhost:3000`, có nút **Dừng web**.
- Chỉ số build vào bảng `build_reports` qua `scripts/aipso-report.mjs` có sẵn trong gói, nên Dashboard hiện ngay.

**Không làm (lần này)**
- Nhiều dự án build cùng lúc. Mỗi lúc chỉ 1 build; job sau xếp hàng.
- Chạy trong Docker, deploy cloud, push GitHub, Agent tổng.
- Sửa nội dung gói (stack pack, PROMPT). Build Agent dùng gói **nguyên trạng**.

**Coi là thất bại dù chạy được nếu**
- Agent sửa `acceptance/` hoặc test bị bỏ qua mà vẫn báo đạt.
- Build Agent nạp cấu hình, hook, plugin cá nhân của người dùng, hoặc đọc `CLAUDE.md` của repo AIPSO.
- Process Claude, Node, Vite treo lại sau khi build lỗi hoặc bị hủy.
- Dùng `--dangerously-skip-permissions` hoặc `bypassPermissions`.

## 3. Ràng buộc

- Máy Windows. Thư mục người dùng có dấu, nên **đường dẫn build phải không dấu**. Lệnh phải chạy được trên PowerShell 5.1.
- Claude Code CLI 2.1.330 có sẵn ở `C:\tools\claude-bin\claude.exe`. Dùng đăng nhập Claude có sẵn trên máy, hoặc `ANTHROPIC_API_KEY` nếu có trong env của worker. AIPSO **không lưu** thông tin đăng nhập.
- Web sinh ra dùng cổng cố định FE 3000, BE 4000, DB 5432 (R-CFG).
- Gói cần Docker Desktop đang chạy (Postgres) và git (PROMPT bắt commit sau mỗi task).
- Một lần build khoảng 30–90 phút, tính vào gói Claude hoặc API của người dùng.

## 4. Các cách đã cân nhắc

| Cách | Mô tả | Đánh đổi |
|---|---|---|
| **A. Worker gọi Claude Code CLI** ✅ chọn | Job `build` trong BullMQ, worker `spawn` `claude -p` trong thư mục build, đọc `stream-json` | Không thêm thư viện. Dùng hàng đợi, SSE, Dashboard có sẵn. Phụ thuộc định dạng output của CLI |
| B. Claude Agent SDK trong worker | Gọi Agent bằng TypeScript | Thêm dependency mới, auth riêng, kết quả như A |
| C. Tiến trình runner riêng | Chương trình độc lập nhận lệnh build | Thêm một thứ phải vận hành; chỉ cần khi nhiều máy |

Người dùng chọn: **chạy trên máy (không Docker)** · **cách A** · **song song chỉ trong 1 dự án**.

## 5. Thiết kế

### 5.1 Luồng

```
generate DONE (Validator ok) ──► enqueue build (queue "aipso-build", concurrency 1)
build job:
 1. Chuẩn bị   copy gói  RUNS_DIR/<runId>/<slug>  →  BUILDS_DIR/<slug>-<runId8>
               git init + commit baseline (giống scripts/setup.ps1)
 2. Kiểm tra   Docker chạy? cổng 3000/4000/5432 trống? (dừng web AIPSO đang chạy trước đó nếu là của nó)
               `npm run doctor -- --fix` (tạo .env, npm install, Chromium, db:up)
 3. Code       claude -p "Đọc PROMPT.md và thực hiện" (xem 5.3) – đọc stream-json → run_events
 4. Kiểm       npm run aipso:report -- --checks --upload <API_URL> --project <id>
               (aipso-report tự chạy lint/typecheck/build/test + đọc acceptance)
 5. Chạy web   db:up + `npm run dev:all` tách riêng, chờ /api/health và :3000 trả 200 (tối đa 3 phút)
               → runs.report.appUrl = http://localhost:3000
 6. Kết thúc   DONE (kèm kết quả nghiệm thu) | FAILED (bước nào, lý do) | CANCELLED
```

### 5.2 Dữ liệu (không cần migration)
- `runs.kind` có thêm giá trị `build`. Các cột sẵn có: `status`, `outDir` (= thư mục build), `durationMs`, `error`, `report` (jsonb).
- `runs.report` của build lưu: `{ step, appUrl, pid, acceptance: {passed,total}, tasks: {done,total}, claude: {sessionId, costUsd?, numTurns}, exitCode }`.
- `runs.status` có thêm `CANCELLED`.
- `projects.status` có thêm `BUILDING`, `BUILT`, `BUILD_FAILED`.
- Chỉ số chi tiết đi vào `build_reports` qua aipso-report như hiện nay.

### 5.3 Gọi Claude Code
```
claude -p "Đọc PROMPT.md và thực hiện"
  --output-format stream-json --verbose
  --setting-sources project,local      # không nạp settings/hook/plugin của user
  --permission-mode acceptEdits        # quyền lệnh theo allow/deny trong .claude/settings.json của gói
  --permission-prompts none            # lệnh ngoài danh sách bị từ chối tự động, không treo chờ
  --strict-mcp-config                  # không nạp MCP connector của tài khoản (spike)
  --allowedTools <allow của gói> --disallowedTools <deny của gói>
                                       # BẮT BUỘC: thư mục mới chưa "trusted" nên allow list trong settings bị bỏ qua (spike)
  [--model <BUILD_MODEL>] [--max-budget-usd <BUILD_BUDGET_USD> khi dùng API key]
cwd = BUILDS_DIR/<slug>-<runId8>, env: kế thừa worker + CI=1, không có biến của AIPSO (DATABASE_URL…)
```
- Hook đo chỉ số của gói (project settings) **vẫn chạy**, nên aipso-report có dữ liệu.
- Việc 3 lệnh trên thật sự loại được `~/.claude/CLAUDE.md` và plugin của user cần kiểm chứng bằng spike (mục 7). Nếu không loại được thì thêm `CLAUDE_CONFIG_DIR` trỏ tới một thư mục cấu hình riêng cho build (chỉ chứa thông tin đăng nhập).

### 5.4 Theo dõi tiến độ
Bộ đọc `stream-json` (hàm thuần, có unit test) chuyển dòng JSON thành sự kiện `run_events`:
- `build-step` (chuẩn bị / kiểm tra / code / kiểm / chạy web);
- `agent-start`/`agent-done` khi Claude gọi subagent `backend-dev`/`frontend-dev` (Task tool);
- `task-done` khi `docs/TASKS.md` có thêm ô tick (đọc file sau mỗi lần Edit vào nó);
- `log` rút gọn cho lời của Agent (≤ 300 ký tự, không ghi nội dung file);
- `result` cuối: số turn, chi phí (nếu có), lỗi.

Trang dự án dùng SSE sẵn có (`/runs/:id/events`) để hiện các sự kiện này.

### 5.5 Hủy, timeout, dọn dẹp
- `BUILD_TIMEOUT_MIN` (mặc định 120). Quá giờ hoặc người dùng bấm **Dừng build** thì kill cả cây tiến trình (`taskkill /T /F /PID` trên Windows, process group trên Linux/mac) và đặt trạng thái `CANCELLED`/`FAILED`.
- **Không mất việc dở:** khi hủy hoặc hết giờ, kill cây tiến trình trước, sau đó `git add -A && git commit -m "wip: dừng giữa chừng"`. Nút **Tiếp tục build** chạy lại Agent trong **cùng thư mục**, và PROMPT.md đã quy định làm tiếp từ task chưa tick đầu tiên.
- Web đang chạy do AIPSO quản lý (lưu pid). **Dừng web** kill cây tiến trình đó và `docker compose stop` theo project name của gói. Worker tắt thì dừng web của nó.
- Job build dùng `lockDuration` dài + gia hạn lock định kỳ, để BullMQ không coi là bị treo trong lúc build 30–90 phút.

### 5.6 Cấu hình mới (`.env` của AIPSO)
| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `BUILD_ENABLED` | `true` | Tự build sau khi sinh gói |
| `BUILDS_DIR` | `../aipso-builds` (cạnh repo, ngoài repo) | Thư mục build, phải không dấu |
| `CLAUDE_BIN` | `claude` | Đường dẫn CLI |
| `BUILD_AGENT_CMD` | *(trống)* | Ghi đè lệnh Agent, dùng để test bằng Agent giả |
| `BUILD_MODEL` | *(trống = mặc định CLI)* | Model cho Build Agent |
| `BUILD_TIMEOUT_MIN` | `120` | Giới hạn thời gian |
| `BUILD_BUDGET_USD` | *(trống)* | Trần chi phí khi dùng API key |
| `API_PUBLIC_URL` | `http://localhost:4100` | Để aipso-report upload |

### 5.7 API & giao diện
- `POST /projects/:id/build` (Build lại) · `POST /runs/:id/cancel` · `POST /projects/:id/app/stop`. Contract ở `packages/contracts`.
- Trang dự án: thẻ **Build** với các bước, subagent đang chạy, task x/y, nghiệm thu x/y, link **Mở web** và các nút Build lại / Dừng build / Dừng web. Hai trạng thái lỗi:
  - Docker chưa chạy hoặc cổng bận: hiện lệnh sửa.
  - Agent lỗi: hiện bước và lý do.
- Dashboard: không cần sửa vì đã đọc `build_reports`.

### 5.8 Kiểm thử
- Unit: bộ đọc stream-json (dòng mẫu thật từ spike), tính task tick, dựng lệnh `claude`, kill cây tiến trình (mock), kiểm cổng.
- Tích hợp: `BUILD_AGENT_CMD` trỏ tới Agent giả (script node). Script tick task, in stream-json mẫu và thoát 0. Bài test chạy đủ luồng build trên gói golden, không tốn tiền.
- Chạy thật 1 lần (thủ công, có chi phí): đề nhỏ (≈ 5–9 chức năng), ghi số liệu vào `HISTORY.md`.

## 6. Người dùng đã quyết
Chạy trên máy · cách A (CLI) · song song chỉ trong 1 dự án, mỗi lúc 1 build · build tự chạy sau khi sinh gói.

## 7. Để lại cho người làm (quyết định của Claude, có thể sửa)
- **Spike trước khi code chính (≈ 15 phút, tốn ít token):**
  - chạy `claude -p` với các cờ ở 5.3 trên gói nhỏ;
  - lưu mẫu stream-json;
  - xác nhận hook của gói chạy còn hook/plugin của user không chạy;
  - xác nhận `--permission-prompts none` không làm treo;
  - xác nhận subagent song song xuất hiện trong luồng sự kiện.
- `BUILDS_DIR` mặc định đặt ngoài repo để Claude không đọc `CLAUDE.md` của AIPSO. Trên máy tác giả có thể đặt `D:\projects`.
- Kết luận trạng thái:
  - Claude thoát 0 và web chạy được: `DONE`. Nghiệm thu < 100% thì vẫn `DONE` nhưng hiện cảnh báo "nghiệm thu x/y" (số liệu trung thực cho luận văn).
  - Claude lỗi, hết giờ, hoặc web không lên: `FAILED`, ghi rõ bước lỗi.
- Gói có lỗi Validator thì không tự build (sửa luôn lỗi lệch #1 của rà soát ở phía build).
- Chưa đổi tên `aipso` trong mã (theo quyết định đổi tên chỉ ở tài liệu).
