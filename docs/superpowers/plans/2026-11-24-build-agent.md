# Build Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sau khi sinh gói (Validator 0 lỗi), worker tự chạy Claude Code không tương tác trong một bản sao của gói. Agent code xong web (song song backend-dev ∥ frontend-dev), sau đó worker chấm điểm, bật web local, trả link và đẩy chỉ số lên Dashboard.

**Architecture:**
- Hàng đợi BullMQ mới `aipso-build` (concurrency 1) do chính tiến trình worker xử lý.
- Logic build nằm trong `apps/worker/src/build/`, gồm 2 loại hàm:
  - hàm thuần, có unit test: dựng lệnh, đọc stream-json, đếm task;
  - tiện ích tiến trình: spawn, kill cây, chờ HTTP, kiểm cổng.
- Bộ điều phối `runBuild()` nhận các phụ thuộc qua tham số (inject) để test được bằng Agent giả (`BUILD_AGENT_CMD`).
- API chỉ ghi yêu cầu (Build lại / Hủy / Dừng web). Worker là nơi sở hữu tiến trình.

**Tech Stack:** Node 22 · TypeScript · BullMQ 5.81 · Drizzle · NestJS 11 · React 19 · vitest 5 · Claude Code CLI 2.1.330.

**Spec:** `docs/superpowers/specs/2026-11-24-build-agent-design.md`

## Global Constraints
- Không dùng `--dangerously-skip-permissions` / `bypassPermissions`. Dùng `--permission-mode acceptEdits` và `--permission-prompts none`.
- `--setting-sources project,local`. Không nạp cấu hình user.
- Thư mục build nằm **ngoài repo AIPSO**, đường dẫn **không dấu** (regex `^[\x20-\x7E]+$`). Mặc định `BUILDS_DIR=../aipso-builds` (tính từ gốc repo).
- Mỗi lúc 1 build (`concurrency: 1`). Web sinh ra dùng cổng FE 3000, BE 4000, DB 5432.
- `BUILD_TIMEOUT_MIN` mặc định 120. Quá hạn thì kill cây tiến trình.
- Gói có `report.ok === false` thì không tự build.
- Không thêm dependency npm mới.
- Không sửa nội dung gói sinh ra (stack-packs, renderer), nên golden không đổi byte nào.
- Repo AIPSO hiện **không phải git repo**, nên các bước "Commit" thay bằng chạy kiểm tra và ghi `HISTORY.md`.
- Sau mỗi task chạy `npm run build:packages && npm test && npm run typecheck`. Task 7 chạy thêm `npm run golden` (Validator 0 lỗi 0 cảnh báo).

## Review Focus
1. **Claude chưa đăng nhập / hết quota.** CLI thoát ≠ 0 với thông báo xác thực. Kỳ vọng: run `FAILED`, bước `code`, lỗi ghi nguyên văn 1 dòng đầu (Task 5 test `agent exits non-zero → FAILED at step code`).
2. **Docker tắt hoặc cổng 3000/4000/5432 đang bận** (do app khác của người dùng). Kỳ vọng: `FAILED` ở bước `preflight`, thông báo nói rõ cổng nào hoặc "Docker chưa chạy". Không kill tiến trình không phải của AIPSO (Task 5 test `port busy by foreign process → FAILED preflight, foreign process alive`).
3. **Worker bị tắt/khởi động lại giữa build.** Kỳ vọng: lúc khởi động, mọi run `build` còn `RUNNING` chuyển `FAILED` với lỗi "Worker khởi động lại giữa chừng", không chạy lại ngầm (Task 6 test `recoverStaleBuilds`).
4. **Dòng stream-json rất dài hoặc hỏng JSON.** Kỳ vọng: bỏ qua dòng hỏng, không crash, log ≤ 300 ký tự (Task 2 test `ignores malformed line`, `truncates long text`).
5. **Hủy build trên Windows.** Kỳ vọng: không còn `node.exe`/`claude.exe` con nào của build (Task 3 test `killTree kills grandchildren`).

---

### Task 0: Spike – xác nhận cờ CLI và mẫu stream-json (thủ công, tốn ít token) — ✅ XONG 24/11, xem `docs/superpowers/specs/2026-11-24-build-agent-spike.md`

**Files:**
- Create: `apps/worker/src/build/__fixtures__/stream-sample.jsonl` (mẫu thật, đã xóa nội dung nhạy cảm)
- Create: `docs/superpowers/specs/2026-11-24-build-agent-spike.md` (kết quả)

- [ ] **Step 1:** Chép `.golden/ecommerce` sang `D:\projects\spike-build`, chạy `git init` và commit baseline.
- [ ] **Step 2:** Chạy trong thư mục đó:
  `claude -p "Đọc CLAUDE.md. Gọi subagent backend-dev và frontend-dev cùng lượt, mỗi subagent chỉ trả lời 'OK' rồi dừng. Không sửa file." --output-format stream-json --verbose --setting-sources project,local --permission-mode acceptEdits --permission-prompts none --max-turns 6 > stream.jsonl`
- [ ] **Step 3:** Xác nhận và ghi vào file spike:
  - (a) có sự kiện `system` init, các `assistant` có `tool_use` tên `Task` hoặc `Agent` với `subagent_type`, và `result` có `total_cost_usd`, `num_turns`, `is_error`, `session_id`;
  - (b) `.aipso/metrics/events.jsonl` của gói có SessionStart, SubagentStart, Stop, tức hook gói chạy;
  - (c) không thấy dấu vết hook hoặc plugin user (ví dụ không có chuỗi "superpowers" trong stream);
  - (d) có/không nạp `~/.claude/CLAUDE.md`, kiểm bằng cách hỏi thêm "Bạn có thấy chỉ dẫn nào về ui-ux-pro-max không?";
  - (e) lệnh không có trong allow list bị từ chối, không treo.
- [ ] **Step 4:** Nếu (c) hoặc (d) thất bại thì ghi quyết định dùng `CLAUDE_CONFIG_DIR=<BUILDS_DIR>/.claude-config`. Thư mục này chỉ chép `.credentials.json` nếu có. Cập nhật `buildClaudeArgs` env ở Task 1 tương ứng.
- [ ] **Step 5:** Cắt `stream.jsonl` thành mẫu khoảng 20 dòng, đủ loại sự kiện, rồi lưu fixture.

### Task 1: Cấu hình build + dựng lệnh Claude

**Files:**
- Create: `apps/worker/src/build/config.ts`, `apps/worker/src/build/command.ts`
- Test: `apps/worker/src/build/command.test.ts`
- Modify: `apps/worker/package.json` (thêm `"test": "vitest run"`), `.env.example` (8 biến ở spec 5.6 kèm chú thích)

**Interfaces – Produces:**
- `BuildEnv` (zod) với các khóa: `BUILD_ENABLED: boolean=true`, `BUILDS_DIR: string='../aipso-builds'`, `CLAUDE_BIN: string='claude'`, `BUILD_AGENT_CMD?: string`, `BUILD_MODEL?: string`, `BUILD_TIMEOUT_MIN: number=120`, `BUILD_BUDGET_USD?: number`, `API_PUBLIC_URL: string='http://localhost:4100'`.
- `buildAgentCommand(env: BuildEnvT, opts: { usingApiKey: boolean; permissions: { allow: string[]; deny: string[] } }): { cmd: string; args: string[]; env: Record<string,string> }`. Theo kết quả spike, args phải có thêm `--strict-mcp-config`, `--allowedTools <allow.join(',')>`, `--disallowedTools <deny.join(',')>`.
- `readPackPermissions(dir: string): { allow: string[]; deny: string[] }`. Đọc `<dir>/.claude/settings.json`; nếu file thiếu thì trả mảng rỗng.

- [ ] **Step 1: Test**
  - `buildAgentCommand(defaults)` → `cmd==='claude'`, `args` bắt đầu bằng `['-p','Đọc PROMPT.md và thực hiện']`, chứa theo cặp `--output-format stream-json`, `--setting-sources project,local`, `--permission-mode acceptEdits`, `--permission-prompts none` và `--verbose`; **không** chứa chuỗi nào có `dangerously` hoặc `bypassPermissions`.
  - `BUILD_MODEL='claude-sonnet-5-5'` thì có `--model claude-sonnet-5-5`.
  - `BUILD_BUDGET_USD=5`: với `usingApiKey:true` thì có `--max-budget-usd 5`; với `false` thì không có.
  - `BUILD_AGENT_CMD='node fake.mjs --x'` thì `cmd==='node'`, `args==['fake.mjs','--x']`.
  - env trả về có `CI='1'` và **không** có `DATABASE_URL`, `REDIS_URL`, `ANTHROPIC_API_KEY` (trừ khi `usingApiKey`).
- [ ] **Step 2:** Chạy `npm test -w @aipso/worker`. Kỳ vọng FAIL (module không tồn tại).
- [ ] **Step 3:** Cài đặt. env lấy từ `process.env`, bỏ các khóa AIPSO (`DATABASE_URL`, `REDIS_URL`, `LLM_*`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` khi không dùng), thêm `CI=1` và `CLAUDE_CONFIG_DIR` nếu có `configDir`.
- [ ] **Step 4:** Chạy test. Kỳ vọng PASS.

### Task 2: Đọc stream-json + đếm task

**Files:**
- Create: `apps/worker/src/build/stream.ts`, `apps/worker/src/build/tasks.ts`
- Test: `apps/worker/src/build/stream.test.ts`, `apps/worker/src/build/tasks.test.ts`

**Interfaces – Produces:**
- `type BuildEvent = { type: 'agent-start'; agent: string } | { type: 'agent-done'; agent: string } | { type: 'log'; message: string } | { type: 'edit'; path: string } | { type: 'result'; ok: boolean; costUsd: number | null; numTurns: number; sessionId: string; error?: string }`
- `createStreamParser(): { push(chunk: string): BuildEvent[]; end(): BuildEvent[] }`. Ghép chunk theo dòng và nhớ `tool_use_id` của Task/Agent để phát `agent-done` khi có `tool_result` tương ứng.
- `countTasks(tasksMd: string): { done: number; total: number }`. Đếm dòng `- [x]`/`- [ ]` có mã `T\d+`.

- [ ] **Step 1: Test**
  - Fixture Task 0: phát đúng 2 `agent-start` (`backend-dev`, `frontend-dev`), 2 `agent-done` và 1 `result` với `numTurns>0`.
  - `ignores malformed line`: `push('{bad\n')` trả `[]` và không ném lỗi.
  - Chunk cắt giữa dòng vẫn ra đủ sự kiện.
  - `truncates long text`: text assistant 5 000 ký tự → `log.message.length <= 300`.
  - `tool_use` Edit/Write với `file_path` → `edit` có path tương đối.
  - `countTasks('- [x] T01 a\n- [ ] T02 b\n- [x] T03 c\nkhác')` → `{done:2,total:3}`.
- [ ] **Step 2:** Chạy test. Kỳ vọng FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy test. Kỳ vọng PASS.

### Task 3: Tiện ích tiến trình

**Files:**
- Create: `apps/worker/src/build/proc.ts`
- Test: `apps/worker/src/build/proc.test.ts`

**Interfaces – Produces:**
- `spawnTracked(cmd: string, args: string[], o: { cwd: string; env: Record<string,string>; onStdout?: (s: string) => void; onStderr?: (s: string) => void; detached?: boolean }): { pid: number; done: Promise<number> }`. Trên Windows dùng `shell: false`. Lệnh `.cmd` (npm) gọi qua `cmd.exe /d /s /c`.
- `killTree(pid: number): Promise<void>`. win32 dùng `taskkill /PID <pid> /T /F`, nơi khác dùng `process.kill(-pid,'SIGKILL')` (spawn `detached:true`).
- `waitForHttp(url: string, timeoutMs: number): Promise<boolean>`. Poll 1 s, chấp nhận status 200–399.
- `isPortFree(port: number): Promise<boolean>`. Thử `net.createServer().listen(port,'127.0.0.1')`.

- [ ] **Step 1: Test**
  - `killTree kills grandchildren`: spawn `node -e "spawn(node,[-e,'setInterval(()=>{},1e3)'])..."` ghi pid cháu ra stdout; sau `killTree` thì `process.kill(cháu,0)` ném lỗi.
  - `isPortFree` trả false khi một server test đang listen cổng ngẫu nhiên, true sau khi close.
  - `waitForHttp` trả true khi server trả 200 sau 1.5 s, false khi timeout 1 s với cổng đóng.
  - `spawnTracked` của `node -e "process.exit(3)"` thì `done` resolve 3.
- [ ] **Step 2:** FAIL. **Step 3:** Cài đặt. **Step 4:** PASS.

### Task 4: Chuẩn bị thư mục build

**Files:**
- Create: `apps/worker/src/build/workspace.ts`
- Test: `apps/worker/src/build/workspace.test.ts`

**Interfaces – Produces:**
- `prepareWorkspace(o: { srcDir: string; buildsDir: string; slug: string; runId: string; repoRoot: string }): string`. Trả đường dẫn `buildsDir/<slug>-<runId[0..8]>`.
- Ném `Error('BUILDS_DIR phải là đường dẫn không dấu …')` nếu đường dẫn có ký tự ngoài ASCII in được.
- Ném `Error('BUILDS_DIR phải nằm ngoài repo AIPSO')` nếu đường dẫn nằm trong `repoRoot`.
- Chép đệ quy (`fs.cpSync`), sau đó `git init`, `git add -A`, `git -c user.name=AIPSO -c user.email=aipso@local commit -q -m "chore: baseline gói AIPSO"`.

- [ ] **Step 1: Test** (dùng tmp dir):
  - chép đủ file và có `.git`, `git log --oneline` có 1 commit;
  - `buildsDir` có "Tài" thì ném lỗi không dấu;
  - `buildsDir` nằm trong `repoRoot` thì ném lỗi;
  - thư mục đích đã tồn tại thì bị xóa và tạo lại.
- [ ] **Step 2:** FAIL. **Step 3:** Cài đặt. **Step 4:** PASS.

### Task 5: Bộ điều phối `runBuild`

**Files:**
- Create: `apps/worker/src/build/run-build.ts`
- Create: `apps/worker/src/build/__fixtures__/fake-agent.mjs`. Agent giả đọc `docs/TASKS.md`, tick mọi ô, in vài dòng stream-json từ fixture và thoát với mã `FAKE_EXIT ?? 0`.
- Create: `apps/worker/src/build/__fixtures__/mini-pack/`. Gói tối thiểu gồm `docs/TASKS.md` (3 task), `PROMPT.md`, và `package.json` với các script `doctor`, `aipso:report`, `db:up`, `dev:all`. Mỗi script trỏ tới `node scripts/*.mjs` giả: `dev:all` mở HTTP 3000 và 4000 (`/api/health`), `aipso:report` ghi `.aipso/build-report.json` với `acceptance {passed:5,total:5}`.
- Test: `apps/worker/src/build/run-build.test.ts`

**Interfaces – Consumes:** Task 1–4. **Produces:**
- `type BuildStep = 'prepare' | 'preflight' | 'code' | 'verify' | 'start'`
- `interface BuildDeps { emit(type: string, data: Record<string, unknown>): Promise<void>; isCancelled(): Promise<boolean>; checkDocker(): Promise<boolean>; ports: number[] }`
- `interface BuildOutcome { status: 'DONE' | 'FAILED' | 'CANCELLED'; step: BuildStep; error?: string; appUrl?: string; appPid?: number; acceptance?: { passed: number; total: number }; tasks: { done: number; total: number }; claude?: { costUsd: number | null; numTurns: number; sessionId: string }; exitCode?: number }`
- `runBuild(o: { env: BuildEnvT; srcDir: string; slug: string; runId: string; projectId: string; repoRoot: string; usingApiKey: boolean }, deps: BuildDeps): Promise<BuildOutcome>`

Các bước theo spec 5.1:
- Mỗi bước phát `build-step {step}` qua `emit`. Sự kiện từ parser emit nguyên kiểu.
- Mỗi `edit` vào `docs/TASKS.md` thì đọc lại file và emit `tasks {done,total}`.
- Bước `preflight` gồm: `checkDocker()`, rồi mọi `ports` phải trống, rồi `npm run doctor -- --fix`.
- Kiểm `isCancelled()` mỗi 5 s trong bước `code`; khi hủy thì `killTree` và trả `CANCELLED`.
- Hết `BUILD_TIMEOUT_MIN` thì `killTree` và trả `FAILED` với lỗi `"Quá thời gian build (N phút)"`.
- Bước `verify` chạy `npm run aipso:report -- --checks --upload <API_PUBLIC_URL> --project <projectId>` rồi đọc `.aipso/build-report.json` để lấy acceptance.
- Bước `start` chạy `npm run db:up`, sau đó spawn `npm run dev:all` với `detached` và chờ `http://localhost:4000/api/health` và `http://localhost:3000` (180 s).
- Luật trạng thái theo spec mục 7: agent thoát 0 và web lên thì `DONE` (acceptance < 100% vẫn `DONE`).

- [ ] **Step 1: Test** (dùng `BUILD_AGENT_CMD="node <fixtures>/fake-agent.mjs"`, cổng test truyền qua `deps.ports`, và URL lấy từ biến `BUILD_APP_URL`/`BUILD_HEALTH_URL` để test dùng cổng ngẫu nhiên):
  - `happy path` → `DONE`, `tasks {3,3}`, `acceptance {5,5}`, `appUrl` có giá trị, `emit` đã nhận lần lượt `build-step` prepare → preflight → code → verify → start. Sau test thì `killTree(appPid)`.
  - `agent exits non-zero → FAILED at step code` (`FAKE_EXIT=1`), `error` chứa dòng stderr đầu.
  - `docker down → FAILED preflight` với `error` chứa "Docker chưa chạy".
  - `port busy by foreign process → FAILED preflight, foreign process alive`: lỗi chứa số cổng, server ngoại vẫn sống.
  - `cancel during code → CANCELLED` và tiến trình Agent giả đã chết.
  - Sau khi kill (không commit trước), thư mục build có commit `wip: dừng giữa chừng` chứa file Agent giả đã sửa. `git status --porcelain` trả rỗng.
- `resume reuses workspace`: `runBuild({..., resumeDir})` → không chép lại gói, file và commit cũ còn nguyên, và Agent chạy trong `resumeDir`.
  - `timeout` (`BUILD_TIMEOUT_MIN=0.02`, Agent giả ngủ 10 s) → `FAILED` "Quá thời gian build".
- [ ] **Step 2:** FAIL. **Step 3:** Cài đặt (thêm `BUILD_APP_URL` mặc định `http://localhost:3000`, `BUILD_HEALTH_URL` mặc định `http://localhost:4000/api/health` vào `BuildEnv`). **Step 4:** PASS.

### Task 6: Nối vào worker + DB/contract

**Files:**
- Modify: `apps/worker/src/main.ts`:
  - Queue + Worker `aipso-build` (concurrency 1, `lockDuration` 10 phút, gia hạn lock qua `job.extendLock` mỗi 2 phút).
  - Sau `generate` DONE, nếu `report.ok && BUILD_ENABLED` thì tạo run `kind:'build'`, `status:'QUEUED'` và add job `build`.
  - Job `app-stop` trên queue `aipso` (killTree pid web + `docker compose stop` trong thư mục build).
  - `recoverStaleBuilds()` lúc khởi động.
  - `appRegistry: Map<projectId, pid>`, dừng hết khi shutdown.
  - `projects.status`: BUILDING → BUILT / BUILD_FAILED.
- Create: `apps/worker/src/build/recover.ts`, `apps/worker/src/build/recover.test.ts`
- Modify: `packages/db/src/schema.ts` (chỉ cập nhật comment giá trị `kind`/`status`, **không migration**)
- Modify: `packages/contracts/src/index.ts`:
  - `ProjectStatus` thêm `BUILDING`, `BUILT`, `BUILD_FAILED`;
  - `RunStatus` thêm `CANCELLING`, `CANCELLED`;
  - `RunDto.kind` thêm `build`;
  - `RunDto` thêm `build: BuildInfoDto.nullable()` với `BuildInfoDto = z.object({ step, appUrl: z.string().nullable(), acceptance: {passed,total}.nullable(), tasks: {done,total}, costUsd: z.number().nullable(), numTurns: z.number().nullable() })`.
- Modify: `apps/api/src/common/mappers.ts`. Run `build` thì `report` = null và `build` lấy từ `runs.report`; run khác thì `build` = null.
- Modify: `apps/api/src/runs/runs.service.ts`. `TERMINAL` thêm `CANCELLED`.

**Interfaces – Produces:**
- `recoverStaleBuilds(db): Promise<number>`. Đặt `FAILED` + `error='Worker khởi động lại giữa chừng'` cho run `build` đang `RUNNING`/`CANCELLING`, và trả số run đã sửa.
- Job data `{ projectId, runId }` cho `build`; `{ projectId }` cho `app-stop`.

- [ ] **Step 1: Test** `recoverStaleBuilds`: dùng db giả có interface `update().set().where().returning()` (inject hàm `markFailed(ids)`). Hai run RUNNING → trả 2 và gọi `markFailed` với đúng 2 id.
- [ ] **Step 2:** FAIL. **Step 3:** Cài đặt + nối main.ts. **Step 4:** `npm run build:packages && npm test && npm run typecheck` đều PASS.
- [ ] **Step 5:** Kiểm tích hợp thủ công:
  - `.env` đặt `BUILD_AGENT_CMD=node apps/worker/src/build/__fixtures__/fake-agent.mjs`, chạy `npm run start`;
  - tạo dự án mẫu (mock) và xác nhận;
  - trong DB thấy run `build` lần lượt QUEUED, RUNNING, rồi DONE hoặc FAILED ở bước `preflight`/`start` (gói golden thật cần Docker). Ghi kết quả.

### Task 7: API Build lại / Hủy / Dừng web

**Files:**
- Modify: `apps/api/src/projects/projects.controller.ts`, `projects.service.ts`:
  - `POST projects/:id/build` (200), body `{ resume?: boolean }`. Khi `resume: true` và run build gần nhất là CANCELLED/FAILED có `outDir`, job nhận `resumeDir = outDir` để tiếp tục trong thư mục cũ. 409 `'Dự án chưa có gói hợp lệ'` nếu chưa có run generate DONE và ok; 409 `'Đang build'` nếu có run build QUEUED/RUNNING. Ngược lại tạo run build và add job vào `aipso-build`.
  - `POST projects/:id/app/stop` (202). Add job `app-stop` vào queue `aipso`.
- Modify: `apps/api/src/runs/runs.controller.ts`, `runs.service.ts`. `POST runs/:id/cancel` (202): run build RUNNING/QUEUED thì set `CANCELLING`; trạng thái khác thì 409 `'Không thể hủy'`.
- Modify: `apps/api/src/app.module.ts` (provider `BUILD_QUEUE` cho `aipso-build`), `apps/api/src/config.ts`.
- Test: `apps/api/src/projects/build-guard.test.ts`. Tách hàm thuần `canStartBuild(runs: {kind,status,report}[]): { ok: true } | { ok: false; message: string }` và test 3 trường hợp: chưa có gói, đang build, hợp lệ.

- [ ] **Step 1: Test** `canStartBuild`. **Step 2:** FAIL. **Step 3:** Cài đặt. **Step 4:** PASS + typecheck + `npm run golden` (0 lỗi 0 cảnh báo, chứng minh gói không đổi).

### Task 8: Giao diện thẻ Build

**Files:**
- Create: `apps/web/src/components/BuildCard.tsx`
- Modify: `apps/web/src/pages/ProjectPage.tsx`, `apps/web/src/lib/api.ts`

Nội dung thẻ:
- 5 bước (Chuẩn bị · Kiểm tra · Code · Chấm điểm · Chạy web) có trạng thái;
- chip subagent đang chạy (`backend-dev` / `frontend-dev`);
- `Task x/y` và `Nghiệm thu x/y` (cảnh báo màu vàng khi < 100%);
- `Mở web ↗` khi DONE;
- các nút `Build lại` / `Dừng build` / `Dừng web`;
- khi FAILED: hiện bước và lỗi, nếu là preflight thì gợi ý "Mở Docker Desktop" hoặc "Tắt ứng dụng đang dùng cổng …".

Dữ liệu lấy qua SSE `/runs/:id/events` có sẵn (sự kiện `build-step`, `agent-start/done`, `tasks`, `log`). Dùng token và component trong `components/ui.tsx`.

- [ ] **Step 1:** Cài đặt.
- [ ] **Step 2:** Chạy skill `ui-implementation-and-screenshot-review`. Chụp trang dự án ở 3 viewport cho các trạng thái QUEUED, RUNNING (Agent giả), DONE, FAILED preflight; sửa đến khi đạt.
- [ ] **Step 3:** `npm run typecheck` PASS.

### Task 9: Chạy thật + tài liệu

- [ ] **Step 1:** Hỏi người dùng có chạy build thật không, vì tốn token và mất khoảng 30–90 phút. Mock chỉ có đề 41 chức năng, nên đề xuất 2 cách: dùng gói 9 chức năng đã build trước đây nếu còn, hoặc chạy đề nhỏ bằng LLM thật. Chỉ chạy khi người dùng đồng ý.
- [ ] **Step 2:** Cập nhật `CLAUDE.md` (mục 2 luồng ⑥, mục 3 biến `BUILD_*`, mục 8), `PROCESS.md` (#6, #7 thành DONE kèm bằng chứng), `HISTORY.md`, `.env.example`.
- [ ] **Step 3:** Chạy `npm run build:packages && npm test && npm run typecheck && npm run golden` và ghi kết quả vào `PROCESS.md`.

---

## Các kế hoạch tiếp theo (viết khi làm tới, theo thứ tự người dùng đã duyệt)
1. **Agent tổng (Orchestrator):** thay chuỗi gọi cố định bằng bộ điều phối có kiểm duyệt, làm lại, ngân sách; gọi Scaffold Agent và Build Agent. Cần brainstorm ngắn: kiểm duyệt bằng luật tất định hay bằng LLM.
2. **Tùy chọn test Cơ bản/E2E:** form → `ProjectInput.testLevel` → Test Agent + Test Compiler.
3. **Rút 1 stack + sửa 3 lỗi rà soát.**
4. **Đẩy GitHub:** hỏi token và xin xác nhận trước lần đẩy đầu tiên.
