# Build Agent (B3 lần lượt + song song worktree) – Kế hoạch thực hiện

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bấm "Build đủ chức năng" (M4) hoặc bật "Xong khung thì build luôn" (M1) thì AIPSO tự build khung thành web đủ chức năng theo module: nền tảng → từng module (G4 + commit) → tích hợp + HDSD; chạy tiếp được; tùy chọn chạy song song bằng git worktree mà không xung đột.

**Architecture:** Mỗi phần build là một việc của Agent tổng (`build-preflight`, `build-foundation`, `build-module:<id>`, `build-integration`, bước `build`), lấy danh sách module từ `blueprint.json` của khung bằng đúng hàm sinh `docs/TASKS.md` (một nguồn cho cả chạy tay và chạy tự động). Thân mỗi việc là một "phiên build" dùng `CodeAgent` (Claude Code có công cụ), kiểm diff theo vùng sở hữu bằng git, G4 bằng `Shell`, sửa bằng `--resume` tối đa 2 vòng, rồi Agent tổng tự commit + tick TASKS.md + ghi DECISIONS.md. Chế độ song song: mỗi module một worktree, một hàng ghép duy nhất (mutex) ghép `--no-ff` vào nhánh chính, G4 sau mỗi lần ghép, trượt thì `reset --hard` về trước khi ghép.

**Tech Stack:** TypeScript, vitest, zod 4, git CLI (thật trong test, thư mục tạm), `Shell`/`fakeShell`, `CodeAgent` giả.

**Spec:** `docs/superpowers/specs/2026-12-06-g3-that-va-build-agent-design.md` mục 6, 7, 8 (đã duyệt). Bộ nhớ: `g3-build-progress`.

## Global Constraints

- Nhánh mới `feat/S2-17-build-agent` tách từ `origin/develop` (PR #40 đã merge vào develop). Commit không ghi Claude (bộ nhớ `no-claude-attribution`); PR theo `git-push-safety`.
- Windows 10/11, PowerShell 5.1, thư mục người dùng có dấu; cổng cố định FE 3000, BE 4000, DB 5432.
- Agent tổng là đồ thị không vòng; vòng sửa nằm trong một việc; mọi lệnh dài chạy trong tiến trình con của runner.
- Không Agent nào sửa `docs/**` (trừ `docs/HDSD.md` ở việc tích hợp), `acceptance/**`, `CONSTITUTION.md`, `PROMPT.md`, `backend/prisma/schema.prisma`, `.aipso/**`, `playwright.config.ts`; không đổi `dependencies`/`scripts`/`jest` trong `package.json` (dùng lại `fixViolations` phần package.json).
- Không `npm install <gói>`, `--force`, `db:reset`. Quyền truyền tường minh `--allowedTools`/`--disallowedTools`, không bao giờ bỏ kiểm quyền.
- Build nạp settings của khung (`--setting-sources project,local`, hook metrics chặng 2); Agent sửa khung vẫn `local`.
- Sinh khung tất định từng byte (R-GEN): golden sinh 2 lần giống nhau; Validator 0 lỗi, 0 cảnh báo.
- G4 = lint, typecheck, build, test; tích hợp thêm health (có DB) + `docs/HDSD.md` đủ 4 mục: "Cài đặt", "Tài khoản dùng thử", "Chức năng", "Câu hỏi thường gặp".
- Tối đa 2 vòng sửa mỗi việc; "Agent tự quyết" thêm 1 vòng model mạnh hơn (FR-43) như G3; hết vòng thì `AwaitUserError('M3', …)`.
- Mọi ca song song có test giả lập trước khi chạy thật trên đề Cà Phê Mộc.

## Review Focus

1. **Xóa worktree xóa luôn `node_modules` của nhánh chính qua junction**: phải gỡ junction trước `git worktree remove`; test thật trên ổ đĩa (Task 4).
2. **Tạm dừng / tắt VS Code giữa lúc ghép** (MERGE_HEAD còn, hoặc đã ghép mà chưa ghi kết quả): chạy tiếp phải tự `merge --abort` hoặc nhận ra commit ghép đã có và chạy lại G4, không ghép hai lần (Task 7).
3. **Đổi Lần lượt → Song song khi một module đang dở trên nhánh chính** (cây làm việc bẩn): cất bằng `git stash push -u` có tên, không mất code, ghi vào log (Task 7).
4. **Hai module cùng sửa một dòng TASKS.md/DECISIONS.md gây xung đột ghép**: Agent không được tick/ghi hai file này; Agent tổng ghi sau khi ghép, trên nhánh chính (Task 6, test ghép 2 module không xung đột).
5. **Người dùng tự `git reset` làm mất commit của module đã "done"**: chạy tiếp phải build lại module đó (hook `stillValid`, Task 5).

---

## File Structure

| File | Trách nhiệm |
|---|---|
| `packages/contracts/src/extension/artifacts.ts` | `BuildRequest`, `G4Report`, `BuildPartResult`, `BuildPreflight`, đường dẫn artifact build |
| `packages/contracts/src/extension/store.ts` | bỏ `ModuleFile` (không ai dùng), thêm `STORE_PATHS.buildRequest`, `buildProgress(id)` |
| `packages/contracts/src/extension/team.ts` | sự kiện `task.progress`, `TaskView.note` |
| `packages/core/src/assemble/modules.ts` (mới) | `buildPlan(bp)`: chia nền tảng / module / tích hợp + vùng sở hữu (một nguồn cho TASKS.md và Build Agent) |
| `packages/core/src/assemble/tasks.ts`, `prompt.ts` | TASKS.md / PROMPT.md bố cục theo module |
| `stack-packs/core/files/.claude/agents/module-dev.md` (mới), xóa `backend-dev.md`, `frontend-dev.md`; `PROCESS.md.eta` | subagent một module; bỏ mốc backend/frontend |
| `packages/core/src/team/runtime/code-agent.ts` | `settingSources`, `onSession`, `onProgress`, `limitKind` |
| `packages/core/src/team/runtime/git.ts` (mới) | thao tác git (execFile thật), dùng chung cả hai chế độ |
| `packages/core/src/team/runtime/zones.ts` (mới) | vùng sở hữu → lỗi vùng, tick TASKS.md, ghi DECISIONS.md, đọc dòng JSON kết thúc |
| `packages/core/src/team/runtime/g4.ts` (mới) | G4 (dùng `runG3Checks` với `only`) + kiểm HDSD |
| `packages/core/src/team/runtime/build-session.ts` (mới) | một phần build trên một thư mục: chạy, kiểm vùng, G4, sửa, commit |
| `packages/core/src/team/runtime/worktree.ts` (mới) | worktree + junction + hàng ghép (mutex) |
| `packages/core/src/team/agents/build-agent.ts` (mới) | các `TeamTask` bước build, preflight |
| `packages/core/src/team/engine.ts`, `types.ts` | `stillValid`, `ctx.progress` |
| `packages/core/src/team/agents/build.ts` | chặn dựng khung lại khi đã build |
| `apps/extension/src/runner/child.ts`, `team-input.ts` | kế hoạch hai pha, `buildRuntimeFor` |
| `apps/extension/src/extension.ts`, `webview/result-view.ts`, `team-view.ts`, `main.ts` | M4 nút + chọn chế độ + G4 từng module + "Mở website"; M3 dòng worker |
| `packages/core/src/team/profiles.ts`, `docs/agents/build.md` | hồ sơ Build Agent |
| `CLAUDE.md`, `docs/NHAT-KY-SUA-LOI.md` | R-SPEED mới, trạng thái |

---

### Task 1: Contracts cho bước build

**Files:**
- Modify: `packages/contracts/src/extension/artifacts.ts`, `store.ts`, `team.ts`
- Test: `packages/contracts/src/extension/extension.test.ts`, `team.test.ts`

**Interfaces:**
- Produces:
  - `BuildRequest = z.object({ mode: z.enum(['sequential','parallel']), workers: z.number().int().min(1).max(6), requestedAt: z.iso.datetime(), rescaffoldOk: z.boolean().default(false) })` ở `STORE_PATHS.buildRequest = 'input/build.json'`.
  - `G4Report = z.object({ passed: z.boolean(), steps: z.array(G3Step), hdsdMissing: z.array(z.string()) })`.
  - `BuildPartResult = z.object({ part: z.string() /* 'foundation' | module id | 'integration' */, tasks: z.array(z.string()) /* ['T04'] */, commit: z.string(), rounds: z.number().int().nonnegative(), g4: G4Report, mode: z.enum(['sequential','parallel']), branch: z.string().nullable(), reverted: z.array(z.string()), assumptions: z.array(z.string()), tokensIn: Int, tokensOut: Int })`.
  - `BuildPreflight = z.object({ ok: z.literal(true), gitInitialized: z.boolean(), freeDiskGb: z.number(), freeRamGb: z.number() })`.
  - `ARTIFACT_PATHS.buildPreflight = 'design/build-preflight.json'`; `buildPartPath(part: string) => \`modules/${part}/module.json\`` (`_foundation`, `_integration` cho hai phần chung).
  - `STORE_PATHS.buildProgress = (part: string) => \`modules/${part}/progress.json\``; `BuildProgress = z.object({ sessionId: z.string().nullable(), base: z.string(), round: Int, worktree: z.string().nullable(), branch: z.string().nullable(), stash: z.string().nullable() })`.
  - Sự kiện `ev('task.progress', { taskId: z.string(), note: z.string() })`; `TaskView.note: z.string().default('')`; `reduceTeam` gán `note` mới nhất.
- Bỏ `ModuleFile` (không chỗ nào dùng; đường dẫn `modules/<id>/module.json` nay chứa `BuildPartResult` trong vỏ artifact của Agent tổng).

- [ ] **Step 1: Viết test hỏng**: `BuildRequest.parse({mode:'parallel',workers:3,requestedAt:'2026-12-06T00:00:00.000Z'}).rescaffoldOk === false`; `workers: 7` lỗi; `reduceTeam` với `task.progress {taskId:'build-module:orders', note:'mod/orders · vòng 1'}` cho `tasks['build-module:orders'].note === 'mod/orders · vòng 1'`; `buildPartPath('_foundation') === 'modules/_foundation/module.json'`.
- [ ] **Step 2: Chạy** `npm test -w @aipso/contracts` → FAIL (chưa có export).
- [ ] **Step 3: Thêm schema/đường dẫn/sự kiện như trên**, sửa `reduceTeam`.
- [ ] **Step 4: Chạy** `npm run build -w @aipso/contracts && npm test -w @aipso/contracts` → PASS; `npm run typecheck` toàn repo PASS (ModuleFile không còn ai dùng).
- [ ] **Step 5: Commit** `feat(contracts): kiểu dữ liệu bước build, sự kiện task.progress [S2-17]`.

### Task 2: Kế hoạch build theo module + TASKS.md / PROMPT.md mới (cả golden)

**Files:**
- Create: `packages/core/src/assemble/modules.ts`, `stack-packs/core/files/.claude/agents/module-dev.md`
- Modify: `packages/core/src/assemble/tasks.ts`, `prompt.ts`, `packages/core/src/generate.ts`, `stack-packs/core/files/PROCESS.md.eta`, `CLAUDE.md` (R-SPEED, mục 2 bước ⑥, mục 5 "Chạy song song")
- Delete: `stack-packs/core/files/.claude/agents/backend-dev.md`, `frontend-dev.md`
- Test: `packages/core/src/assemble/modules.test.ts`, `packages/core/src/generate.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface BuildPart { key: 'foundation' | 'integration' | `mod:${string}`; moduleId: string | null; taskIds: string[]; dependsOn: string[] /* module id */; zone: string[] /* glob kiểu 'backend/src/modules/orders/**' */ }
  export function buildPlan(bp: Blueprint): { foundation: BuildPart; modules: BuildPart[]; integration: BuildPart } // modules theo thứ tự topo
  ```
  `Task` bỏ `lane`, `milestone`; thêm `zone: string[]`; `phase: 'Nền tảng' | 'Module' | 'Tích hợp'`.
- Quy tắc chia (quyết định ở đây, test chốt):
  - Nền tảng: T01 cài + kiểm khung; T02 migration đầu tiên + seed (gộp `schema` và `seed` cũ); T03 module đăng nhập (module chứa `bp.auth.loginEndpoint`) cả BE + FE + khung frontend (`fe:shell` cũ: layout, Guard, component chung, trang nhóm `core`).
  - Module: mỗi module công khai còn lại (không `internal`, có endpoint), theo `topoModules`; module nội bộ gắn vào module chủ như hiện nay. Một task làm BE + FE; "Đạt khi" gộp phần endpoint của `be:<m>` cũ và phần trang của các nhóm trang nó sở hữu.
  - Nhóm trang (khác `core`) thuộc module có nhiều endpoint nhất trong `apis` của các trang nhóm đó; hòa thì module đứng trước theo thứ tự topo; nhóm không gọi API thì thuộc T03.
  - Vùng sở hữu module m: `backend/src/modules/<m>/**` (+ module nội bộ gắn vào), `frontend/src/features/<nhóm>/**` cho các nhóm sở hữu. Nền tảng và Tích hợp: không giới hạn thư mục (chỉ danh sách cấm chung).
  - Tích hợp (task cuối): chạy web, kiểm luồng chính theo FRONTEND.md, e2e nếu có test, cập nhật PROCESS.md, HISTORY.md, DECISIONS.md, viết `docs/HDSD.md` đủ 4 mục; "Kiểm tra" = lệnh nghiệm thu cuối cũ.
  - `verify` của task module giữ lệnh `beModule` (+ grep test API theo scope nếu có test); ghi thêm dòng "Vùng sở hữu: …" trong TASKS.md.
- PROMPT.md mục 2 "Thực hiện (lần lượt theo module)": làm lần lượt theo `docs/TASKS.md`, mỗi task xong chạy "Kiểm tra", tick, commit `feat(<module>): …`; chỉ sửa trong vùng sở hữu; muốn chạy song song thủ công thì gọi subagent `module-dev` cho các module đã đủ phụ thuộc, mỗi subagent một module, agent chính commit. Bỏ mọi chữ "làn".
- `module-dev.md`: làm đúng một task module trong vùng sở hữu ghi ở TASKS.md; không commit, không tick, không ghi DECISIONS.md, không `npm install`, không `db:reset`; báo cáo theo mẫu (ĐẠT/CHƯA ĐẠT/GIẢ ĐỊNH/CẦN FILE CHUNG).
- `PROCESS.md.eta`: bỏ hai dòng mốc backend/frontend; `generate.ts` bỏ `milestones`, `it.pageGroups` giữ nếu còn dùng.

- [ ] **Step 1: Viết test hỏng** trong `modules.test.ts` với fixture ShopVN (`packages/blueprint/src/fixtures/ecommerce`): `foundation.taskIds` = `['T01','T02','T03']`; mỗi nhóm trang khác `core` thuộc đúng một module (không trùng vùng: giao của mọi cặp `zone` module rỗng); `modules` theo thứ tự topo (mọi `dependsOn` đứng trước); `integration.taskIds` = [task cuối]; số task = 3 + số module (trừ auth) + 1. Trong `generate.test.ts`: thay test `milestone` bằng "TASKS.md không còn chữ `Làn`, có `Vùng sở hữu`"; PROMPT.md không có `backend-dev`/`frontend-dev`; gói có `.claude/agents/module-dev.md`; `generatePackage` hai lần cho Map file giống hệt.
- [ ] **Step 2: Chạy** `npm run build:packages && npm test -w @aipso/core -- assemble generate` → FAIL.
- [ ] **Step 3: Viết `buildPlan`, sửa `buildTasks` dựa trên `buildPlan`, `renderTasks`, `renderPrompt`, `renderTesting` (ma trận truy vết không đổi cách tính), stack pack, `CLAUDE.md`** (R-SPEED: "code khung tất định; theo module: nền tảng → từng module (BE + FE, vùng sở hữu riêng) → tích hợp; song song chỉ giữa các module đã đủ phụ thuộc").
- [ ] **Step 4: Chạy** `npm run build:packages && npm test && npm run golden` → PASS, Validator 0 lỗi 0 cảnh báo; chạy `npm run golden` lần 2 và `git diff --stat .golden` rỗng giữa hai lần. Sinh golden rồi trong `.golden/ecommerce`: `npm install && npm run lint && npm run typecheck && npm run build && npm run test` PASS (khung không đổi code, chỉ đổi tài liệu, nhưng kiểm theo CLAUDE.md mục 9).
- [ ] **Step 5: Commit** `feat(core): TASKS.md và PROMPT.md theo module, subagent module-dev, sửa R-SPEED [S2-17]`.

### Task 3: CodeAgent cho Build: nạp settings khung, tiến độ, phân loại hạn mức

**Files:**
- Modify: `packages/core/src/team/runtime/code-agent.ts`
- Test: `packages/core/src/team/runtime/code-agent.test.ts`

**Interfaces:**
- Produces (thêm vào `CodeAgentRun`): `settingSources?: 'local' | 'project,local'` (mặc định `'local'`), `onSession?(id: string): void` (gọi ngay khi dòng `system`/`init` có `session_id`), `onProgress?(p: { tokensIn: number; tokensOut: number; tool: string | null }): void` (mỗi dòng `assistant` có `usage` hoặc `tool_use`).
- `CodeAgentResult.limitKind: 'rate' | 'plan' | null` (`PLAN_LIMIT` → `'plan'`, `LIMIT` → `'rate'`), `resumeAt: string | null` (dùng `parseResetAt` của `@aipso/llm`, cần export). Giữ `limited` = `limitKind !== null`.
- `AgentProcess` thêm tham số tùy chọn `onStdoutLine?(line: string)`; `spawnProcess` tách dòng khi nhận dữ liệu.

- [ ] **Step 1: Test hỏng**: process giả in `{"type":"system","subtype":"init","session_id":"s1"}` rồi `{"type":"assistant","message":{"usage":{"input_tokens":5,"output_tokens":2},"content":[{"type":"tool_use","name":"Edit"}]}}` rồi `result` → `onSession('s1')` gọi một lần, `onProgress` nhận `{tokensIn:5,tokensOut:2,tool:'Edit'}`; `settingSources:'project,local'` → args chứa `--setting-sources project,local`; result lỗi với chữ "Claude AI usage limit reached|1765000000" → `limitKind:'plan'`, `resumeAt` khác null; "rate_limit_error 429" → `limitKind:'rate'`.
- [ ] **Step 2: Chạy** `npx vitest run packages/core/src/team/runtime/code-agent.test.ts` → FAIL.
- [ ] **Step 3: Cài đặt** (G3 không đổi hành vi: vẫn `local`).
- [ ] **Step 4: Chạy lại** → PASS; `npx vitest run packages/core/src/team/agents/g3.test.ts` vẫn PASS.
- [ ] **Step 5: Commit** `feat(team): CodeAgent nạp settings khung, báo tiến độ, phân loại hạn mức [S2-17]`.

### Task 4: Git, vùng sở hữu, G4

**Files:**
- Create: `packages/core/src/team/runtime/git.ts`, `zones.ts`, `g4.ts`
- Modify: `packages/core/src/team/runtime/g3-checks.ts` (thêm `only?: G3StepId[]`; không có `health` trong `only` thì bỏ kiểm Docker và cổng)
- Test: `git.test.ts`, `zones.test.ts`, `g4.test.ts` cùng thư mục

**Interfaces:**
- Produces:
  ```ts
  // git.ts: execFile('git', …) thật; ném GitError(message, stderr) khi mã ≠ 0 (trừ hàm trả boolean)
  export interface Git {
    isRepo(): Promise<boolean>; init(): Promise<void>; head(): Promise<string>;
    isAncestor(sha: string): Promise<boolean>;            // sha còn trong lịch sử HEAD
    changed(base: string): Promise<string[]>;             // so với base, gồm file chưa track, dấu '/'
    revertPaths(base: string, paths: string[]): Promise<void>; // về nội dung base, file mới thì xóa
    commitAll(msg: string): Promise<string | null>;       // null khi không có gì để commit
    dirty(): Promise<boolean>; stash(msg: string): Promise<string | null>;
    mergeInProgress(): Promise<boolean>; abortMerge(): Promise<void>;
    merge(branch: string, msg: string): Promise<{ ok: boolean; conflicts: string[] }>; // --no-ff; xung đột thì tự --abort
    resetHard(sha: string): Promise<void>;
    worktreeAdd(path: string, branch: string, base: string): Promise<void>; worktreeRemove(path: string): Promise<void>;
    branchDelete(branch: string): Promise<void>; mergedBranch(branch: string): Promise<boolean>; // có commit ghép của branch trong HEAD
  }
  export function gitAt(cwd: string): Git;
  // zones.ts
  export const BUILD_FORBIDDEN: RegExp[]; // docs/** trừ docs/HDSD.md (chỉ khi allowHdsd), acceptance/**, CONSTITUTION.md, PROMPT.md, backend/prisma/schema.prisma, .aipso/**, playwright.config.ts, docs/TASKS.md, DECISIONS.md
  export function zoneViolations(changed: string[], zone: string[] /* [] = mọi nơi */, o?: { allowHdsd?: boolean; allowNotes?: boolean /* PROCESS.md, HISTORY.md */ }): string[]; // đường dẫn vi phạm
  export function tickTasks(md: string, ids: string[]): string;          // '- [ ] **T05 –' → '- [x] **T05 –'
  export function appendDecisions(md: string, part: string, lines: string[]): string;
  export function parseBuildVerdict(text: string): { done: boolean; assumptions: string[]; needShared: { path: string; why: string }[] };
  // g4.ts
  export const HDSD_SECTIONS = ['Cài đặt', 'Tài khoản dùng thử', 'Chức năng', 'Câu hỏi thường gặp'] as const;
  export async function runG4(dir: string, shell: Shell, o: { integration: boolean; logDir: string; signal?: AbortSignal }): Promise<G4Report>;
  ```
- `package.json` đổi deps/scripts kiểm bằng `fixViolations` (đọc nội dung base qua `git show base:path`) và gộp vào `zoneViolations` ở `build-session` (Task 6).

- [ ] **Step 1: Test hỏng (git thật trong `mkdtemp`)**: repo có commit A; sửa 1 file + tạo 1 file → `changed(A)` có cả hai; `revertPaths(A, [cả hai])` → file sửa về cũ, file mới mất; nhánh `mod/x` sửa `a.txt` dòng 1, nhánh chính sửa `a.txt` dòng 1 khác → `merge` trả `ok:false, conflicts:['a.txt']` và `mergeInProgress()` false sau đó; ghép sạch → `ok:true`, `mergedBranch('mod/x')` true; `worktreeAdd` rồi tạo junction `node_modules` trong worktree trỏ sang `node_modules` của repo chính (có file `keep.txt`), `worktreeRemove` → `keep.txt` vẫn còn (Review Focus 1).
- [ ] **Step 2: Test hỏng zones/g4**: `zoneViolations(['backend/src/modules/orders/a.ts','frontend/src/router.tsx'], ['backend/src/modules/orders/**'])` → `['frontend/src/router.tsx']`; `docs/HDSD.md` chỉ hợp lệ khi `allowHdsd`; `docs/TASKS.md` luôn vi phạm; `tickTasks` chỉ đổi đúng id, chạy 2 lần ra như nhau; `parseBuildVerdict` lấy dòng JSON cuối; `runG4` với `fakeShell` lint lỗi → `passed:false`, không gọi `docker info`; `integration:true` thiếu mục "Câu hỏi thường gặp" → `hdsdMissing:['Câu hỏi thường gặp']`, `passed:false`.
- [ ] **Step 3: Chạy** `npx vitest run packages/core/src/team/runtime` → FAIL.
- [ ] **Step 4: Cài đặt**; `worktreeRemove` gỡ mọi junction (`lstat().isSymbolicLink()` → `unlinkSync`) trong worktree trước `git worktree remove --force`.
- [ ] **Step 5: Chạy lại** → PASS (cả `g3-checks.test.ts` cũ).
- [ ] **Step 6: Commit** `feat(team): git, vùng sở hữu và G4 cho Build Agent [S2-17]`.

### Task 5: Agent tổng: `stillValid` và `ctx.progress`

**Files:**
- Modify: `packages/core/src/team/types.ts`, `engine.ts`
- Test: `packages/core/src/team/engine.test.ts`

**Interfaces:**
- Produces: `TeamTask.stillValid?: (data: T) => Promise<boolean>` (checkpoint khớp nhưng trả false → chạy lại việc và phần phía sau); `AgentContext.progress(note: string): void` (phát `task.progress`).

- [ ] **Step 1: Test hỏng**: việc có artifact cũ khớp mã băm, `stillValid` trả false → có `task.start` (không `task.skip`); trả true → `task.skip`; `ctx.progress('x')` → sự kiện `{kind:'task.progress', taskId, note:'x'}`.
- [ ] **Step 2: Chạy** `npx vitest run packages/core/src/team/engine.test.ts` → FAIL.
- [ ] **Step 3: Cài đặt** trong nhánh checkpoint của `runOne`.
- [ ] **Step 4: Chạy lại** → PASS toàn bộ engine test.
- [ ] **Step 5: Commit** `feat(team): Agent tổng kiểm lại checkpoint bằng stillValid, báo tiến độ việc [S2-17]`.

### Task 6: Phiên build lần lượt (B3)

**Files:**
- Create: `packages/core/src/team/runtime/build-session.ts`
- Test: `packages/core/src/team/runtime/build-session.test.ts` (git thật trong thư mục tạm + `fakeShell` cho npm + CodeAgent giả ghi file)

**Interfaces:**
- Consumes: Task 3 (`CodeAgent`), Task 4 (`Git`, `zoneViolations`, `runG4`, `tickTasks`, `appendDecisions`, `parseBuildVerdict`), `fixViolations`.
- Produces:
  ```ts
  export interface BuildSessionInput {
    dir: string;                     // thư mục làm (khung hoặc worktree)
    part: BuildPart; mode: 'sequential' | 'parallel';
    agent: CodeAgent; shell: Shell; git: Git;
    permissions: { allow: string[]; deny: string[] };   // từ .claude/settings.json của khung + cấm của build
    progress: { load(): Promise<BuildProgress | null>; save(p: BuildProgress): Promise<void>; clear(): Promise<void> };
    model?: string; strongerModel?: string; runMode: 'auto' | 'review';
    logDir: string; signal?: AbortSignal; note(s: string): void;
    /** Song song: không chạy G4 tại worktree mà trả về để hàng ghép chạy G4 trên nhánh chính. */
    g4: (dir: string) => Promise<G4Report>;
  }
  export async function runBuildSession(i: BuildSessionInput): Promise<BuildPartResult>;
  export function buildPrompt(part: BuildPart, mode: 'sequential' | 'parallel'): string; // "Làm task T05 trong docs/TASKS.md theo PROCESS.md…", vùng sở hữu, cấm commit/tick/DECISIONS, song song thì cấm chạy server/playwright/db, dòng JSON cuối
  export function fixPromptFor(g4: G4Report, outOfZone: string[]): string;
  ```
- Luồng: đọc `progress` (có và `base` còn trong lịch sử → `resume: sessionId`, prompt "Tiếp tục task … đang dở") → chạy CodeAgent (`settingSources:'project,local'`, `onSession` lưu progress ngay) → `changed(base)` → vi phạm vùng hoặc `fixViolations` → `revertPaths` các file đó, ghi `reverted`, vòng sau gửi lại kèm danh sách → G4 → trượt thì `--resume` kèm `fixPromptFor`, tối đa 2 vòng (+1 model mạnh hơn khi `auto`) → đạt: tuần tự thì `tickTasks` + `appendDecisions` rồi `commitAll('feat(<module>): T05 <tiêu đề>')`; song song thì chỉ `commitAll` trên nhánh worktree (tick/DECISIONS do hàng ghép làm trên nhánh chính) → `progress.clear()`.
- Lỗi: `limitKind:'rate'` → `RateLimitError`; `'plan'` → `AiUnavailableError(msg, resumeAt)`; `unavailable` → `AiUnavailableError`; `signal.aborted` → ném `Error('Đã tạm dừng build')` sau khi progress đã lưu; hết vòng → `AwaitUserError('M3', 'Module <m> chưa qua G4 sau N vòng…')`.

- [ ] **Step 1: Test hỏng** (mỗi ca một `it`):
  1. đạt ngay: 1 commit mới có thông điệp `feat(orders): T05 …`, TASKS.md có `- [x] **T05`, DECISIONS.md có giả định, `progress` đã xóa;
  2. G4 lint trượt lần 1 → lần 2 CodeAgent được gọi với `resume: 's1'` và prompt chứa log lint → đạt, `rounds:1`;
  3. Agent sửa `frontend/src/router.tsx` (ngoài vùng) → file về nội dung cũ, `reverted:['frontend/src/router.tsx']`, vòng sau prompt nêu file đó;
  4. Agent đổi `dependencies` trong `backend/package.json` → bị hoàn tác;
  5. `limitKind:'rate'` → ném `RateLimitError`, progress còn `sessionId`;
  6. tạm dừng giữa phiên (`signal` abort khi CodeAgent đang chạy) → ném, progress còn; gọi lại → CodeAgent nhận `resume` cùng session, prompt "Tiếp tục";
  7. 2 vòng vẫn trượt, `runMode:'review'` → `AwaitUserError`; `runMode:'auto'` → vòng 3 dùng `strongerModel`.
- [ ] **Step 2: Chạy** `npx vitest run packages/core/src/team/runtime/build-session.test.ts` → FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4: Chạy lại** → PASS.
- [ ] **Step 5: Commit** `feat(team): phiên build một phần: vùng sở hữu, G4, sửa theo phiên, commit [S2-17]`.

### Task 7: Chế độ song song: worktree + hàng ghép

**Files:**
- Create: `packages/core/src/team/runtime/worktree.ts`
- Test: `packages/core/src/team/runtime/worktree.test.ts` (git thật, `fakeShell`, CodeAgent giả có độ trễ điều khiển được)

**Interfaces:**
- Consumes: Task 4, Task 6.
- Produces:
  ```ts
  export class MergeQueue { run<T>(f: () => Promise<T>): Promise<T> } // một luồng ghép, nối promise
  export interface ParallelDeps { mainDir: string; wtRoot: string /* <projectDir>/.aipso/tmp/wt */; mainGit: Git; queue: MergeQueue; shell: Shell; linkDirs: string[] /* ['node_modules','backend/node_modules','frontend/node_modules'] có thì nối */ }
  export async function runModuleParallel(i: Omit<BuildSessionInput, 'dir' | 'git' | 'g4'>, d: ParallelDeps): Promise<BuildPartResult>;
  export async function recoverMain(d: ParallelDeps): Promise<string[]>; // ghi chú đã xử lý: abort merge dở, stash cây bẩn
  ```
- Luồng một module: trong `queue`: `recoverMain` + base = `mainGit.head()` → tạo/dùng lại worktree `wtRoot/<m>` nhánh `mod/<m>` (progress có `worktree` thì dùng lại) → nối junction, chép `.env`, `npx prisma generate` trong `backend` của worktree → `runBuildSession(dir=worktree, g4=static G4 tại worktree không health)` → trong `queue`: nếu `mainGit.mergedBranch('mod/<m>')` (đã ghép trước khi dừng) thì bỏ qua ghép; ngược lại `pre = head()`, `merge('mod/<m>', 'merge: module <m>')`; xung đột → coi như G4 trượt với danh sách file xung đột, worker `git merge <nhánh chính>` trong worktree rồi sửa (vòng sửa) ; ghép được → `runG4(mainDir)` → trượt: `resetHard(pre)`, gửi log cho worker (`resume`), tối đa 2 vòng → đạt: `tickTasks` + `appendDecisions` + `commitAll` trên nhánh chính, gỡ worktree, xóa nhánh, `progress.clear()`.
- `needShared` khác rỗng: trong `queue`, chạy một phiên ngắn trên nhánh chính chỉ được sửa đúng các file đã xin (zone = các path đó, không phạm `BUILD_FORBIDDEN`), G4, commit `chore(shared): …`; worker `git merge` nhánh chính vào nhánh của mình rồi làm tiếp (tính 1 vòng).

- [ ] **Step 1: Test hỏng** (mỗi ca một `it`, CodeAgent giả ghi file vào `cwd` của nó):
  1. **2 worker cùng xong**: module A, B độc lập chạy `Promise.all` → nhánh chính có 2 commit ghép, G4 gọi trên `mainDir` đúng 2 lần, không chồng thời gian (fake shell ghi thời điểm bắt đầu/kết thúc, khoảng không giao nhau), TASKS.md tick cả hai, không xung đột;
  2. **ghép trượt → hoàn tác**: G4 sau ghép A trượt lần 1 → HEAD nhánh chính về `pre`, worker A nhận `resume` với log → lần 2 đạt;
  3. **diff vượt vùng**: worker A sửa `frontend/src/router.tsx` → file trong worktree về cũ trước khi ghép, nhánh chính không có thay đổi đó;
  4. **xung đột git**: A và B cùng sửa một file trong vùng chung giả lập → B ghép sau nhận danh sách xung đột, sau vòng sửa ghép được;
  5. **429**: worker B `limitKind:'rate'` → ném `RateLimitError`, worktree B và progress còn; gọi lại B dùng lại worktree, `resume` cùng session;
  6. **tạm dừng giữa lúc ghép**: tạo trạng thái MERGE_HEAD dở trên nhánh chính → `recoverMain` abort, chạy tiếp ghép được; đã có commit ghép của `mod/a` mà chưa ghi kết quả → không ghép lần 2, chỉ G4 + ghi kết quả;
  7. **cây chính bẩn khi chuyển song song** → `stash` có tên `aipso: …`, ghi chú trả về chứa tên stash;
  8. **xin file chung**: verdict `needShared:[{path:'backend/src/common/x.ts'}]` → phiên ngắn trên nhánh chính chỉ sửa đúng file đó (sửa thêm file khác bị hoàn tác), worker nhận nhánh chính mới.
- [ ] **Step 2: Chạy** `npx vitest run packages/core/src/team/runtime/worktree.test.ts` → FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4: Chạy lại** 3 lần liên tiếp (`--repeat` hoặc vòng for) → PASS cả 3 (bắt lỗi theo thời gian).
- [ ] **Step 5: Commit** `feat(team): build song song bằng worktree, một hàng ghép, G4 sau mỗi lần ghép [S2-17]`.

### Task 8: Các việc bước build trong Agent tổng + chặn dựng khung lại

**Files:**
- Create: `packages/core/src/team/agents/build-agent.ts`
- Modify: `packages/core/src/team/agents/index.ts` (`AipsoTeamOptions.build?: BuildOptions`), `build.ts` (`scaffoldTask` nhận `buildStarted: boolean`, `rescaffoldOk: boolean`), `packages/core/src/team/index.ts` (export)
- Test: `packages/core/src/team/agents/build-agent.test.ts`, `team.test.ts`

**Interfaces:**
- Consumes: Task 2 `buildPlan`, Task 5, Task 6, Task 7.
- Produces:
  ```ts
  export interface BuildRuntime { shell: Shell; codeAgent: CodeAgent; projectDir: string; aipsoDir: string; khungDir: string; model?: string; strongerModel?: string; sys: { freeDiskGb(): Promise<number>; freeRamGb(): Promise<number> } }
  export interface BuildOptions { request: BuildRequest; bp: Blueprint; rt: BuildRuntime; runMode: 'auto' | 'review' }
  export function buildTeamTasks(o: BuildOptions): TeamTask[];
  ```
  - `build-preflight` (agent `build`, step `build`, inputs `['g3']`): ổ ≥ 3 GB, RAM ≥ 2 GB trống, `docker info`, khung là repo git (chưa thì `init` + `commitAll('chore: khung AIPSO')`); thiếu → `AwaitUserError('M4', <cách sửa>)`.
  - `build-foundation` (inputs `['buildPreflight']`), `build-module:<m>` (tuần tự: inputs = kind phần trước theo thứ tự topo; song song: `['build:foundation', ...dependsOn.map(d => 'build:'+d)]`), `build-integration` (inputs mọi `build:<m>`; luôn chạy trên nhánh chính, G4 có health + HDSD).
  - `version` mỗi việc = sha256 nội dung task trong TASKS.md của phần đó (đổi task → chạy lại); **không** đưa `mode` vào `userInput` (đổi chế độ giữa chừng không build lại module đã xong).
  - `stillValid: (r) => git.isAncestor(r.commit)`.
  - `scaffoldTask`: `buildStarted && !rescaffoldOk` → `AwaitUserError('M4', 'Dựng lại khung sẽ ghi đè code đã build. Bấm "Dựng lại khung" để xác nhận.')`.
  - Quyền: đọc `permissions.allow/deny` trong `<khung>/.claude/settings.json`, thêm cấm chung (`Bash(npm install:*)`, `Bash(npm i:*)`, `Bash(npx prisma migrate reset:*)`, `Bash(git commit:*)`, `Bash(git push:*)`, `Edit(docs/**)` trừ việc tích hợp, `Edit(acceptance/**)`…); song song thêm `Bash(npm run dev:*)`, `Bash(npx playwright:*)`, `Bash(npm run db:*)`.

- [ ] **Step 1: Test hỏng**: `validatePlan([...aipsoTasks(), ...buildTeamTasks()])` không lỗi với blueprint ShopVN ở cả hai chế độ; tuần tự là chuỗi thẳng; song song module độc lập không phụ thuộc nhau; chạy `runTeam` với CodeAgent giả + `fakeShell` + git thật: lần 1 tạm dừng sau module thứ 2 (control.paused) → lần 2 `task.skip` foundation và 2 module đầu, chạy tiếp module thứ 3; `git reset --hard` về trước commit module 2 → lần 3 build lại module 2 (Review Focus 5); `scaffoldTask` khi đã có `modules/_foundation/module.json` → `AwaitUserError`.
- [ ] **Step 2: Chạy** `npx vitest run packages/core/src/team/agents/build-agent.test.ts` → FAIL.
- [ ] **Step 3: Cài đặt.**
- [ ] **Step 4: Chạy** `npm run build:packages && npm test -w @aipso/core` → PASS.
- [ ] **Step 5: Commit** `feat(team): Build Agent trong Agent tổng: preflight, nền tảng, module, tích hợp [S2-17]`.

### Task 9: Runner, M3, M4

**Files:**
- Modify: `apps/extension/src/runner/child.ts`, `team-input.ts`, `apps/extension/src/extension.ts` (action `build`, `rescaffold`, `openWebsite`), `packages/contracts/src/extension/messages.ts` (action `build` kèm `mode`, `workers`; action `rescaffold`, `openWebsite`), `apps/extension/src/webview/result-view.ts`, `team-view.ts`, `main.ts`, `style.css`
- Test: `apps/extension/src/runner/child.test.ts`, `webview/*.test.ts` liên quan

**Interfaces:**
- Consumes: Task 8 `buildTeamTasks`, Task 1 contracts.
- Produces: `buildRuntimeFor(cmd, store, ai): BuildRuntime` (model `ai.models.build`, mạnh hơn `MODEL_PRESETS.strongest.build`); runner: đọc `input/build.json` (hoặc `runOptions.buildAfterScaffold` → coi như yêu cầu tuần tự) ; **pha 1** `runTeam` tới `scaffold`; nếu `done` và có yêu cầu build: đọc `<khung>/blueprint.json` → **pha 2** `runTeam` với `untilStep:'build'`, `concurrency = mode==='parallel' ? workers : 1`, tasks = aipso + build (việc trước được bỏ qua bằng checkpoint). Hai pha ghi cùng một `run.json`.
- M4: chọn "Lần lượt"/"Song song" (radio, số worker lấy từ M1), nút "Build đủ chức năng" ghi `input/build.json` rồi chạy; sau build: bảng từng phần (phần, task, G4, vòng sửa, commit 7 ký tự, token), nút "Mở website" (terminal VS Code `npm run db:up; npm run dev:all`, chờ `/api/health` rồi `vscode.env.openExternal('http://localhost:3000')`).
- M3: dòng việc bước build hiện `note` (vd. `mod/orders · vòng 1 · đang ghép`); `build-session`/`worktree` gọi `ctx.progress` khi đổi pha.

- [ ] **Step 1: Test hỏng**: `child.test.ts`: có `build.json` + tasks giả → hai lần gọi runTeam, lần 2 `untilStep:'build'`, `concurrency` 3 khi song song, 1 khi lần lượt; không có `build.json` và `buildAfterScaffold:false` → chỉ pha 1; `result-view.test.ts`: có kết quả build → bảng có dòng `_foundation`; `team-view.test.ts`: `note` hiện trong dòng việc.
- [ ] **Step 2: Chạy** `npm test -w aipso` → FAIL.
- [ ] **Step 3: Cài đặt**; theo skill `webview-ui-design` (theme editor, bàn phím), chụp M3/M4 ở 390px và 1440px bằng Playwright theo quy trình của dự án, sửa đến khi đúng mockup `docs/mockups/extension/`.
- [ ] **Step 4: Chạy** `npm test -w aipso && npm run package:ext` → PASS, có `aipso.vsix`.
- [ ] **Step 5: Commit** `feat(extension): nút Build đủ chức năng ở M4, chọn lần lượt/song song, tiến độ build ở M3 [S2-17]`.

### Task 10: Hồ sơ Agent, tài liệu, kiểm tra toàn bộ

**Files:**
- Modify: `packages/core/src/team/profiles.ts` (hồ sơ `build`: đọc/ghi, luồng, cổng G4, khi lỗi, song song), `docs/agents/*` (sinh bằng `npm run agents:doc`), `CLAUDE.md` mục 8 (trạng thái), `docs/NHAT-KY-SUA-LOI.md` (mục mới nếu gặp lỗi khi làm)

- [ ] **Step 1:** Sửa hồ sơ, chạy `npm run agents:doc`.
- [ ] **Step 2:** Chạy `npm run lint && npm run build:packages && npm run typecheck && npm run test:coverage && npm run golden` → tất cả PASS, golden Validator 0 lỗi 0 cảnh báo.
- [ ] **Step 3: Commit** `docs: hồ sơ Build Agent, trạng thái trong CLAUDE.md [S2-17]`.

### Task 11: Chạy thật trên đề Cà Phê Mộc

- [ ] **Step 1:** `npm run package:ext`, cài `.vsix` (hoặc F5), mở dự án Cà Phê Mộc đã qua G3 (`D:\projects`).
- [ ] **Step 2: Lần lượt**: bấm "Build đủ chức năng" chế độ Lần lượt. Đạt khi: mọi phần G4 đạt, `git log` có một commit mỗi phần, `docs/HDSD.md` đủ 4 mục, "Mở website" mở được trang chủ có ~10 món, `.metrics/build-report.json` có số liệu. Giữa chừng bấm Tạm dừng một lần rồi Chạy tiếp → chạy tiếp từ module đang dở (không làm lại module đã xong).
- [ ] **Step 3: Song song**: dựng khung lại (xác nhận), build chế độ Song song 2 worker. Đạt khi: ít nhất 2 module chạy cùng lúc (M3), `git log --graph` có commit ghép `merge: module …` lần lượt, không còn worktree trong `.aipso/tmp/wt`, `node_modules` của khung còn nguyên, G4 cuối đạt.
- [ ] **Step 4:** Ghi kết quả (thời gian, token, số vòng sửa) vào `CLAUDE.md` mục 8 và bộ nhớ `g3-build-progress`; lỗi gặp phải ghi `docs/NHAT-KY-SUA-LOI.md`; commit `docs: kết quả build thật Cà Phê Mộc [S2-17]`.

### Task 12: Review cuối

- [ ] **Step 1:** Một reviewer (model mạnh nhất) đọc toàn bộ diff nhánh so với `origin/develop`, đối chiếu spec mục 6–8 và Review Focus.
- [ ] **Step 2:** Sửa các lỗi được xác nhận, chạy lại bộ kiểm Task 10 Step 2, commit `fix: sửa theo review Build Agent [S2-17]`.
- [ ] **Step 3:** Hỏi người dùng trước khi push / mở PR (theo `git-push-safety`).
