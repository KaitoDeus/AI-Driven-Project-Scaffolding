# Kiến trúc extension, bộ kiểu dữ liệu chung và khung apps/extension – Kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chốt kiến trúc extension và bộ kiểu dữ liệu dùng chung (việc S2-00), rồi dựng khung `apps/extension` cài được bằng `.vsix` trên VS Code 1.107 và Antigravity 2.6 (nền cho S2-01, S2-02, S2-04).

**Architecture:** `packages/contracts` có thêm thư mục `src/extension/`, chứa schema zod cho thư mục `.aipso/`, thông điệp giữa webview và extension, thông điệp IPC của bộ chạy, kết quả kiểm tra môi trường. `apps/extension` là extension VS Code, được esbuild gộp thành một file CJS. Extension gồm khung bên (WebviewView) để điều hướng, một tab chính dùng chung và tab riêng cho M3, M8. Lớp `store/` ghi `.aipso/` an toàn, lớp `env/` kiểm tra môi trường. Mọi logic không phụ thuộc VS Code API đều nằm trong hàm thuần để test bằng vitest.

**Tech Stack:** TypeScript 5.9.3, zod 4.6.7, vitest 5.1.1, esbuild 0.28.2, @types/vscode 1.107.0, @vscode/vsce 3.9.2, Node 22.

**Spec:**
- `docs/superpowers/specs/2026-11-27-aipso-extension-design.md` (đọc cả ghi chú "Cập nhật 27/11 (tối)" ở đầu file)
- `docs/SRS-AIPSO.docx` (FR-37 đến FR-40, NFR-07, NFR-11)
- `docs/design/UI-AIPSO.md` mục 0

## Global Constraints

- Chỉ Windows 10/11. `engines.vscode` là `^1.107.0`. `@types/vscode` ghim đúng `1.107.0`.
- Không có bước chọn cấp. Luồng luôn có 4 bước, theo thứ tự `analyze`, `design`, `scaffold`, `build`.
- Bố trí giao diện:
  - Khung bên điều hướng (`aipso.sidebar`, WebviewView).
  - Một tab chính dùng chung cho M0, M1, M2, M4, M5, M6, M7, M9.
  - Tab riêng cho M3 và M8.
  - Website mở bằng `vscode.env.openExternal`.
- Không lưu bí mật trong `.aipso/` hay log. API key lưu ở `context.secrets`.
- Ghi `.aipso/` theo cách: ghi file tạm trong `.aipso/tmp/` rồi đổi tên; nhật ký `*.jsonl` chỉ ghi thêm vào cuối; mỗi dự án có một `run.lock`.
- Mọi file đọc từ `.aipso/` và mọi thông điệp từ webview đều được kiểm bằng zod.
- Thư mục chưa được tin cậy (Workspace Trust) thì không chạy gì, chỉ cho xem.
- Phiên bản thư viện ghi chính xác `x.y.z`, không dùng `^` trong `dependencies`/`devDependencies`. Không thư viện native.
- Chữ trên giao diện và thông báo lỗi bằng tiếng Việt có dấu. Tên kỹ thuật bằng tiếng Anh.
- Nhánh:
  - Task 1–2 làm trên `feat/S2-00-kien-truc-contracts`.
  - Task 3–7 làm trên `feat/S2-01-khung-extension`, tạo từ nhánh trước.
  - Commit theo mẫu `<loại>(<phạm vi>): <mô tả> [<mã việc>]`.

## Review Focus

1. **Đường dẫn có dấu tiếng Việt và khoảng trắng** (`C:\Users\NGUYỄN CÔNG TÀI\…`). Store và doctor phải chạy đúng. Test nằm ở Task 4 và Task 5.
2. **`project.json` bị sửa tay sai cấu trúc.** Phải báo lỗi rõ, có đường dẫn file, không làm extension sập. Test ở Task 4.
3. **`run.lock` còn sót lại sau khi VS Code bị tắt ngang.** Lock của tiến trình đã chết thì được lấy lại. Lock của tiến trình còn sống thì từ chối. Test ở Task 4.
4. **Kết quả lệnh kiểm tra lạ.** Ví dụ `git version 2.47.0.windows.2`, `v22.21.1`, Docker đã cài nhưng daemon chưa chạy, lệnh không có trong PATH. Doctor phải phân loại đúng. Test ở Task 5.
5. **Webview gửi thông điệp sai kiểu hoặc không rõ loại.** Extension bỏ qua, ghi log, không ném lỗi. Thư mục chưa tin cậy thì lệnh chạy bị chặn. Test ở Task 3 và Task 6.

---

### Task 1: Bộ kiểu dữ liệu chung cho extension (`packages/contracts`)

**Files:**
- Create: `packages/contracts/src/extension/steps.ts`
- Create: `packages/contracts/src/extension/store.ts`
- Create: `packages/contracts/src/extension/env.ts`
- Create: `packages/contracts/src/extension/messages.ts`
- Create: `packages/contracts/src/extension/runner.ts`
- Create: `packages/contracts/src/extension/index.ts`
- Modify: `packages/contracts/src/index.ts`: thêm `export * from './extension/index.js';`
- Modify: `packages/contracts/package.json`: thêm devDependency `vitest` 5.1.1 và script `"test": "vitest run"`
- Test: `packages/contracts/src/extension/extension.test.ts`

**Interfaces:**
- Produces, `steps.ts`:
  - `PIPELINE_STEPS = ['analyze','design','scaffold','build'] as const`
  - `PipelineStep`
  - `STEP_LABEL: Record<PipelineStep,string>`, giá trị: `'Phân tích yêu cầu'`, `'Thiết kế kiến trúc'`, `'Dựng khung project'`, `'Build website hoàn chỉnh'`
  - `GateId = z.enum(['G1','G2a','G2','G3','G4'])`
  - `StepState = z.enum(['pending','running','done','paused','failed'])`
  - `nextStep(steps: Record<PipelineStep, StepState>): PipelineStep | null`: trả bước đầu tiên chưa `done`; trả `null` khi xong hết.
- Produces, `store.ts`:
  - `STORE_SCHEMA_VERSION = 1`
  - `ProjectFile`: `{ schemaVersion: 1, id: uuid, name: string(2..80), description: string(10..4000), aipsoVersion: string, createdAt: ISO string, steps: Record<PipelineStep, StepState> }`
  - `Feature`: `{ id: /^F\d{2,}$/, name, description, module: string, priority: 'Must'|'Should'|'Could' }`
  - `FeatureList`: `{ features: Feature[] }`. Không có giới hạn số phần tử.
  - `Answers`: `{ answers: Record<string,string>, stackLocked: boolean }`
  - `RunFile`: `{ id, startedAt, finishedAt: string|null, status: 'running'|'done'|'paused'|'failed', fromStep: PipelineStep, tokensIn: int, tokensOut: int }`
  - `StepRecord` (một dòng `steps.jsonl`): `{ at, step, gate: GateId|null, passed: boolean, durationMs, note }`
  - `RunEvent` (một dòng `events.jsonl`): `{ at, agent: string, kind: 'start'|'progress'|'done'|'error'|'log', message: string }`
  - `IssueTicket`: `{ id, fromModule, toModule, title, detail, status: 'open'|'closed', createdAt }`
  - `ModuleFile`: `{ name, owns: string[], dependsOn: string[], design: StepState, build: StepState, attempts: int }`
  - `MetricsSummary`: `{ runs: int, lastRunId: string|null, totalTokens: int, totalDurationMs: int, interventions: int }`
  - `STORE_PATHS`: các đường dẫn tương đối, ví dụ `project: 'project.json'`, `features: 'input/features.json'`, `answers: 'input/answers.json'`, `run: (id) => \`runs/${id}/run.json\``, `steps: (id) => …steps.jsonl`, `events: (id) => …events.jsonl`, `lock: 'run.lock'`, `tmp: 'tmp'`.
  - `STORE_GITIGNORE = ['runs/*/events.jsonl','tmp/','run.lock']`
- Produces, `env.ts`:
  - `EnvToolId = z.enum(['editor','node','git','claude','docker','ram','disk','github'])`
  - `EnvStatus = z.enum(['ok','missing','warn','optional'])`
  - `EnvCheck`: `{ id: EnvToolId, label: string, required: string, found: string|null, status: EnvStatus, installable: boolean, hint: string|null }`
  - `EnvReport`: `{ checkedAt: string, checks: EnvCheck[] }`
  - `canStartStep(report: EnvReport, step: PipelineStep): boolean`
    - `analyze` và `design` cần `claude` ở trạng thái `ok`.
    - `scaffold` cần thêm `docker` ở trạng thái `ok`.
    - `build` cần thêm `ram` khác `missing`.
- Produces, `messages.ts`:
  - `ScreenId = z.enum(['M0','M1','M2','M3','M4','M5','M6','M7','M8','M9'])`
  - `OWN_TAB_SCREENS: readonly ScreenId[] = ['M3','M8']`
  - `SCREEN_TITLE: Record<ScreenId,string>`, giá trị: M0 `'Dự án'`, M1 `'Dự án mới'`, M2 `'Chức năng & hỏi lại'`, M3 `'Đội Agent'`, M4 `'Kết quả'`, M5 `'GitHub'`, M6 `'Story'`, M7 `'Usage & hạn mức'`, M8 `'Dashboard'`, M9 `'Kiểm tra môi trường'`
  - `ToExtension`, discriminated union theo `type`:
    - `{type:'ready'}`
    - `{type:'navigate', screen: ScreenId}`
    - `{type:'openExternal', url: string}` (chỉ chấp nhận `http(s)://localhost` hoặc `http(s)://127.0.0.1`)
    - `{type:'env.recheck'}`
    - `{type:'run.pause'}`
    - `{type:'run.resume'}`
  - `ToWebview`, discriminated union theo `type`:
    - `{type:'state', screen: ScreenId, project: ProjectFile|null, env: EnvReport|null}`
    - `{type:'env.report', report: EnvReport}`
    - `{type:'run.event', event: RunEvent}`
    - `{type:'error', message: string}`
  - `parseToExtension(raw: unknown): ToExtension | null`: trả `null` khi sai kiểu, không ném lỗi.
- Produces, `runner.ts`:
  - `RunnerCommand`, union theo `type`: `{type:'start', projectDir, fromStep: PipelineStep}` hoặc `{type:'pause'}`.
  - `RunnerMessage`, union theo `type`: `{type:'step', step, state: StepState}`, `{type:'gate', gate: GateId, passed}`, `{type:'event', event: RunEvent}`, `{type:'done'}`, `{type:'error', message}`.

- [ ] **Step 1: Write the failing tests** in `extension.test.ts`:
  - `nextStep` trả `'design'` khi `{analyze:'done', design:'paused', scaffold:'pending', build:'pending'}`. Trả `null` khi cả 4 bước đều `done`.
  - `ProjectFile.safeParse` từ chối `schemaVersion: 2`. Chấp nhận object mẫu có `name: 'Quán Cà Phê Online'`.
  - `FeatureList.safeParse` chấp nhận danh sách 250 chức năng.
  - `canStartStep(report, 'scaffold')` là `false` khi docker `warn`, và `canStartStep(report, 'analyze')` là `true` khi claude `ok`.
  - `parseToExtension({type:'navigate', screen:'M3'})` trả đúng object. `parseToExtension({type:'navigate', screen:'M99'})` và `parseToExtension('rác')` trả `null`.
  - `parseToExtension({type:'openExternal', url:'https://evil.example'})` trả `null`. Với `'http://localhost:3000'` thì trả object.
  - `OWN_TAB_SCREENS` bằng `['M3','M8']`.

- [ ] **Step 2: Run the tests to verify they fail**
  Run: `npm test -w @aipso/contracts`. Expected: FAIL, không tìm thấy module `./index.js`.

- [ ] **Step 3: Implement the five files and `index.ts` with the interfaces above.** Đặt tên schema và tên type trùng nhau, theo mẫu sẵn có của `packages/contracts/src/index.ts`.

- [ ] **Step 4: Run tests and build**
  Run: `npm test -w @aipso/contracts && npm run build:packages && npm run typecheck`. Expected: test PASS, build và typecheck không lỗi.

- [ ] **Step 5: Commit**
  `git add packages/contracts && git commit -m "feat(contracts): kiểu dữ liệu chung cho extension, .aipso, thông điệp webview và bộ chạy [S2-00]"`

### Task 2: Tài liệu kiến trúc extension (S2-00)

**Files:**
- Create: `docs/architecture/EXTENSION-ARCHITECTURE.md`
- Modify: `docs/MODULE_BOUNDARIES.md`: thêm mục `apps/extension`. Chiều phụ thuộc: `apps/extension → packages/contracts, packages/core, packages/blueprint, packages/llm`. Không phụ thuộc `packages/db`, `apps/*`.

**Interfaces:**
- Consumes: tên kiểu dữ liệu từ Task 1. Tài liệu gọi đúng các tên đó.

- [ ] **Step 1: Write the document** gồm 6 mục:
  1. Sơ đồ thành phần dạng khối chữ: editor, khung bên, tab chính, tab M3/M8, extension host, tiến trình con runner, `.aipso/`, globalStorage, SecretStorage.
  2. Luồng 4 bước, kèm cổng G1–G4 và điểm tạm dừng (Docker chưa chạy thì dừng trước `scaffold`).
  3. Bảng thông điệp `ToExtension`, `ToWebview`, `RunnerCommand`, `RunnerMessage`: ai gửi, khi nào.
  4. Bảng thư mục `.aipso/`: chép từ mục 6 của spec, kèm tên schema tương ứng.
  5. Ranh giới thư mục và người phụ trách: `src/panels` TV08, `src/store` TV09, `src/env` TV07, `src/runner` TV01, `webview-ui` TV08, `packages/contracts` TV01 duyệt mọi thay đổi.
  6. Quy tắc đổi contract: đổi schema thì tăng `STORE_SCHEMA_VERSION` và viết hàm chuyển dữ liệu; Pull Request đổi contract do nhóm trưởng duyệt.

- [ ] **Step 2: Verify**
  Run: `node scripts/secret-scan.mjs .`. Expected: `sạch`. Mở file và kiểm mọi tên kiểu đều có trong `packages/contracts/src/extension/`.

- [ ] **Step 3: Commit**
  `git add docs && git commit -m "docs(contracts): kiến trúc tổng thể extension và ranh giới module [S2-00]"`

### Task 3: Khung `apps/extension` cài được bằng `.vsix`

**Files:**
- Create: `apps/extension/package.json`
- Create: `apps/extension/tsconfig.json` (extends base, `"types": ["node","vscode"]`, `noEmit`)
- Create: `apps/extension/esbuild.mjs`
- Create: `apps/extension/.vscodeignore`
- Create: `apps/extension/media/aipso.svg` (icon thanh hoạt động, một màu `currentColor`)
- Create: `apps/extension/media/aipso-mark.png` (chép từ `docs/brand/aipso-mark.png`)
- Create: `apps/extension/src/extension.ts`
- Create: `apps/extension/src/guards.ts`
- Create: `apps/extension/README.md`
- Create: `apps/extension/CHANGELOG.md`
- Modify: `package.json` ở gốc: thêm `"apps/extension"` vào `workspaces`; thêm script `"package:ext": "npm run build:packages && npm run package -w aipso"`
- Test: `apps/extension/src/guards.test.ts`

**Interfaces:**
- Consumes: không có.
- Produces:
  - `assertTrusted(isTrusted: boolean): void`: ném `Error('Thư mục này chưa được tin cậy. Bật Workspace Trust để AIPSO chạy.')` khi `false`.
    - Lệnh đăng ký trong `package.json`:
    - `aipso.newProject` "AIPSO: Dự án mới"
    - `aipso.openProjects` "AIPSO: Tất cả dự án"
    - `aipso.openAgents` "AIPSO: Đội Agent"
    - `aipso.openDashboard` "AIPSO: Dashboard"
    - `aipso.checkEnv` "AIPSO: Kiểm tra môi trường"
    - `aipso.setApiKey` "AIPSO: Đặt API key"

`package.json` của extension phải có:
- `"name": "aipso"`, `"displayName": "AIPSO"`, `"publisher": "nhom4-uth"`, `"version": "0.1.0"`, `"private": true`
- `"engines": {"vscode": "^1.107.0"}`, `"main": "./dist/extension.cjs"`
- `"activationEvents": ["onStartupFinished"]`
- `"capabilities": {"untrustedWorkspaces": {"supported": "limited", "description": "Chỉ xem dự án, không chạy Agent khi thư mục chưa được tin cậy."}}`
- `contributes.viewsContainers.activitybar`: `[{id:'aipso', title:'AIPSO', icon:'media/aipso.svg'}]`
- `contributes.views.aipso`: `[{type:'webview', id:'aipso.sidebar', name:'AIPSO'}]`
- `contributes.configuration`:
  - `aipso.ai.mode`: enum `subscription|apiKey`, mặc định `subscription`
  - `aipso.models.spec`, `aipso.models.design`, `aipso.models.build`: string, mặc định `claude-sonnet-5-5`
  - `aipso.workers`: number, 1–6, mặc định 3
  - `aipso.backup.maxRuns`: mặc định 20
  - `aipso.backup.maxMB`: mặc định 500
- scripts:
  - `"build": "node esbuild.mjs"`
  - `"package": "node esbuild.mjs --production && vsce package --no-dependencies -o dist/aipso.vsix"`
  - `"typecheck": "tsc -p tsconfig.json"`
  - `"test": "vitest run"`
- devDependencies ghim đúng: `@types/vscode 1.107.0`, `@vscode/vsce 3.9.2`, `esbuild 0.28.2`, `vitest 5.1.1`, `typescript 5.9.3`, `@types/node 22.20.5`
- dependencies: `@aipso/contracts "*"`, `zod 4.6.7`. Cả hai được esbuild gộp vào bundle.

`esbuild.mjs` build hai entry:
- `src/extension.ts` ra `dist/extension.cjs`: `platform:'node'`, `format:'cjs'`, `target:'node22'`, `external:['vscode']`, `bundle:true`.
- `src/webview/main.ts` ra `dist/webview.js`: `platform:'browser'`, `format:'iife'`.
- Có cờ `--production` thì bật minify và tắt sourcemap.

`extension.ts` ở task này:
- `activate` đăng ký 6 lệnh.
- Mỗi lệnh tạm thời gọi `vscode.window.showInformationMessage('AIPSO: <tên lệnh> – đang làm')`. Task 6 sẽ thay phần này.
- `aipso.setApiKey` làm thật luôn: `showInputBox({password:true})`, lưu vào `context.secrets.store('aipso.anthropicApiKey', key)`.

- [ ] **Step 1: Write the failing test** `guards.test.ts`: `assertTrusted(false)` ném lỗi có chữ `Workspace Trust`; `assertTrusted(true)` không ném lỗi.
- [ ] **Step 2: Run** `npm install && npm test -w aipso`. Expected: FAIL, không tìm thấy `./guards.js`.
- [ ] **Step 3: Implement `guards.ts`, `package.json`, `esbuild.mjs`, `extension.ts` as specified.** Đây là lần thêm thư viện mới, nên chạy skill `supply-chain-risk-auditor` cho `@vscode/vsce` và `esbuild` trước khi `npm install`.
- [ ] **Step 4: Verify build and package**
  Run: `npm test -w aipso && npm run typecheck -w aipso && npm run package:ext`
  Expected: test PASS. Có file `apps/extension/dist/aipso.vsix`. Lệnh `npx vsce ls --no-dependencies` (chạy trong `apps/extension`) chỉ liệt kê `package.json`, `dist/extension.cjs`, `dist/webview.js`, `media/*`, `README.md`, `CHANGELOG.md`.
- [ ] **Step 5: Smoke test on both editors** (làm tay, ghi kết quả vào mô tả Pull Request)
  - `code --install-extension apps/extension/dist/aipso.vsix --force`
  - Antigravity: Extensions › … › Install from VSIX.
  - Ở cả 2 editor: thấy icon AIPSO trên thanh hoạt động; chạy "AIPSO: Đặt API key" không lỗi; Output › "Extension Host" không có lỗi `aipso`.
- [ ] **Step 6: Commit**
  `git add apps/extension package.json package-lock.json && git commit -m "feat(extension): khung extension đóng gói .vsix, engines ^1.107.0 [S2-01]"`

### Task 4: Lớp lưu trữ `.aipso/` (`src/store`)

**Files:**
- Create: `apps/extension/src/store/aipso-store.ts`
- Create: `apps/extension/src/store/lock.ts`
- Test: `apps/extension/src/store/aipso-store.test.ts`
- Test: `apps/extension/src/store/lock.test.ts`

**Interfaces:**
- Consumes: `STORE_PATHS`, `STORE_GITIGNORE`, `ProjectFile`, `RunEvent` từ `@aipso/contracts`.
- Produces:
  - `class AipsoStoreError extends Error { code: 'INVALID'|'NOT_FOUND'|'LOCKED'; file: string }`
  - `class AipsoStore`:
    - `constructor(projectDir: string)`
    - `get root(): string`, trả `<projectDir>/.aipso`
    - `init(project: ProjectFile): Promise<void>`
      - Tạo các thư mục: `input`, `spec`, `design`, `modules`, `issues`, `requests`, `runs`, `metrics`, `tmp`.
      - Ghi `project.json` và `README.md` (dặn không sửa tay).
      - Ghi `.aipso/.gitignore` từ `STORE_GITIGNORE`.
    - `readJson<T>(rel: string, schema: z.ZodType<T>): Promise<T>`
      - File không có thì ném `NOT_FOUND`.
      - Sai JSON hoặc sai schema thì ném `INVALID`, message có đường dẫn tương đối và lỗi zod đầu tiên.
    - `writeJson(rel: string, data: unknown): Promise<void>`: ghi `tmp/<tên>.<random>.tmp` rồi `fs.rename`, JSON 2 khoảng trắng, xuống dòng LF ở cuối.
    - `appendJsonl(rel: string, line: unknown): Promise<void>`
  - `acquireLock(root: string, isAlive?: (pid: number) => boolean): Promise<() => Promise<void>>`
    - Mở `run.lock` bằng cờ `'wx'`, ghi `{pid, startedAt}`.
    - Lock đã có và `isAlive(pid)` là true thì ném `AipsoStoreError('LOCKED')`.
    - Lock đã có nhưng tiến trình đã chết thì ghi đè.
    - Trả hàm nhả lock.
    - `isAlive` mặc định dùng `process.kill(pid, 0)` bọc trong `try`.

- [ ] **Step 1: Write the failing tests**
  - Dùng thư mục tạm `fs.mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI '))`. `init` xong thì `readJson('project.json', ProjectFile)` trả đúng `name`.
  - Ghi đè `project.json` bằng `{"schemaVersion":1}` rồi đọc lại: ném `AipsoStoreError` có `code === 'INVALID'`, message chứa `project.json`.
  - `writeJson` xong thì `.aipso/tmp` không còn file `.tmp` nào.
  - `appendJsonl` hai lần cho ra file 2 dòng, mỗi dòng là JSON hợp lệ.
  - `.aipso/.gitignore` có dòng `run.lock`.
  - Lock:
    - Gọi `acquireLock` lần hai khi `isAlive = () => true` thì ném `LOCKED`.
    - Ghi tay `run.lock` với pid `999999` và `isAlive = () => false` thì lấy được lock.
    - Nhả lock xong thì file `run.lock` bị xóa.
- [ ] **Step 2: Run** `npm test -w aipso`. Expected: FAIL.
- [ ] **Step 3: Implement `aipso-store.ts` and `lock.ts` with the signatures above.**
- [ ] **Step 4: Run** `npm test -w aipso`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(store): lớp lưu trữ .aipso ghi an toàn, kiểm zod, run.lock [S2-01]"`

### Task 5: Kiểm tra môi trường (`src/env/doctor.ts`)

**Files:**
- Create: `apps/extension/src/env/doctor.ts`
- Test: `apps/extension/src/env/doctor.test.ts`

**Interfaces:**
- Consumes: `EnvCheck`, `EnvReport` từ `@aipso/contracts`.
- Produces:
  - `type Exec = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>`. Lệnh không tồn tại thì trả `code: 127`.
  - `type SysInfo = { totalMemGB: number; freeMemGB: number; freeDiskGB: number; editorVersion: string; editorName: string; githubSignedIn: boolean }`
  - `runDoctor(exec: Exec, sys: SysInfo, now?: () => Date): Promise<EnvReport>`
  - `defaultExec: Exec`: dùng `child_process.execFile` với `shell: false` và `windowsHide: true`; bắt lỗi `ENOENT` để trả `127`.

Quy tắc phân loại (giá trị lấy từ spec mục 4 và màn M9):

| id | Lệnh | ok khi | Không đạt | installable |
|---|---|---|---|---|
| editor | không chạy lệnh, lấy từ `sys` | phiên bản ≥ 1.107 | `missing` | false |
| node | `node --version` | major = 22 | `missing` | true |
| git | `git --version` | ≥ 2.40, đọc đúng cả `2.47.0.windows.2` | `missing` | true |
| claude | `claude --version` | code 0 | `missing` | true |
| docker | `docker info --format {{.ServerVersion}}` | code 0 | Có `docker --version` mà `info` lỗi thì `warn` với hint "Đã cài, chưa chạy. Mở Docker Desktop"; không có lệnh thì `missing` | false |
| ram | không | tổng ≥ 16 GB | `warn` | false |
| disk | không | trống ≥ 5 GB | `missing` | false |
| github | không | `githubSignedIn` | `optional` | false |

`found` ghi phiên bản đọc được, hoặc `null`.

- [ ] **Step 1: Write the failing tests** với `Exec` giả:
  - Node `v22.21.1` thì `ok`, `found '22.21.1'`; node `v20.11.0` thì `missing`.
  - Git `git version 2.47.0.windows.2` thì `ok`.
  - Claude trả code 127 thì `missing` và `installable true`.
  - Docker có `--version` nhưng `info` trả code 1 thì `warn`, hint chứa `Docker Desktop`.
  - RAM tổng 8 GB thì `warn`.
  - `githubSignedIn false` thì `optional`.
  - Report có đủ 8 mục theo đúng thứ tự trong bảng.
- [ ] **Step 2: Run** `npm test -w aipso`. Expected: FAIL.
- [ ] **Step 3: Implement `runDoctor` and `defaultExec`.**
- [ ] **Step 4: Run** `npm test -w aipso`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(extension): kiểm tra môi trường 8 thành phần, Docker chỉ kiểm tra [S2-01]"`

### Task 6: Khung bên điều hướng, tab chính dùng chung, tab riêng M3/M8

**Files:**
- Create: `apps/extension/src/panels/placement.ts`
- Create: `apps/extension/src/panels/html.ts`
- Create: `apps/extension/src/panels/panel-manager.ts`
- Create: `apps/extension/src/panels/sidebar.ts`
- Create: `apps/extension/src/webview/main.ts`
- Create: `apps/extension/src/webview/style.css` (token sáng/tối lấy từ `docs/mockups/extension/mockup.html`)
- Modify: `apps/extension/src/extension.ts`: các lệnh mở màn tương ứng; `aipso.checkEnv` chạy `runDoctor` và mở M9.
- Test: `apps/extension/src/panels/placement.test.ts`

**Interfaces:**
- Consumes:
  - `ScreenId`, `OWN_TAB_SCREENS`, `SCREEN_TITLE`, `parseToExtension`, `ToWebview` (Task 1)
  - `runDoctor`, `defaultExec` (Task 5)
  - `assertTrusted` (Task 3)
- Produces:
  - `placementOf(screen: ScreenId): { panelKey: 'main' | ScreenId; title: string }`
    - M3 và M8 cho `panelKey` bằng chính mã màn.
    - Các màn còn lại cho `'main'`.
    - `title` là `'AIPSO: ' + SCREEN_TITLE[screen]`.
  - `renderHtml(opts: { cspSource: string; nonce: string; scriptUri: string; styleUri: string; screen: ScreenId | 'sidebar' }): string`
    - CSP: `default-src 'none'; img-src ${cspSource} data:; style-src ${cspSource}; font-src ${cspSource}; script-src 'nonce-${nonce}'`.
    - Không tải gì từ mạng.
    - `<body data-screen="…" class="">`, thêm lớp `vscode-light` hoặc `vscode-dark` do VS Code tự gắn.
  - `class PanelManager`:
    - `constructor(context: vscode.ExtensionContext, onMessage: (msg: ToExtension) => void)`
    - `open(screen: ScreenId): void`
      - Panel có `panelKey` đó đang mở thì đổi `title`, gửi `{type:'state', screen, …}` và gọi `reveal()`.
      - Chưa mở thì tạo `WebviewPanel` với `retainContextWhenHidden: true` và `iconPath` lấy `media/aipso-mark.png`.
    - `post(msg: ToWebview): void`: gửi tới mọi panel đang mở.
  - `class SidebarProvider implements vscode.WebviewViewProvider`: `viewType = 'aipso.sidebar'`. Bấm mục menu thì webview gửi `navigate`, `PanelManager.open` nhận.
  - Thông điệp từ webview luôn đi qua `parseToExtension`. Trả `null` thì ghi vào OutputChannel `AIPSO` và bỏ qua.
  - `openExternal` gọi `vscode.env.openExternal(vscode.Uri.parse(url))`.
  - `webview/main.ts` vẽ khung bên dạng HTML thuần: logo, nút "Dự án mới", menu, "Kiểm tra môi trường". Ở tab, nó vẽ tiêu đề màn và một khối "Đang làm". Màn M9 vẽ bảng từ `env.report`. Giao diện React đầy đủ là việc S2-18 của TV08 và sẽ thay file này.

- [ ] **Step 1: Write the failing test** `placement.test.ts`:
  - `placementOf('M3').panelKey === 'M3'`
  - `placementOf('M8').panelKey === 'M8'`
  - Mọi màn còn lại (M0, M1, M2, M4, M5, M6, M7, M9) cho `'main'`
  - `placementOf('M1').title === 'AIPSO: Dự án mới'`
- [ ] **Step 2: Run** `npm test -w aipso`. Expected: FAIL.
- [ ] **Step 3: Implement the files above.** Lệnh chạy Agent chưa có trong task này. Riêng `run.resume` và `run.pause` gọi `assertTrusted(vscode.workspace.isTrusted)` trước, rồi trả `{type:'error', message:'Bộ chạy chưa có ở bản khung'}`.
- [ ] **Step 4: Run tests, then package and smoke test**
  Run: `npm test -w aipso && npm run typecheck -w aipso && npm run package:ext`. Expected: PASS và có file `.vsix`.
  Thử tay trên VS Code và Antigravity:
  - Bấm icon AIPSO thì khung bên hiện menu.
  - Bấm "Dự án", rồi "Story": cùng một tab, tiêu đề đổi thành "AIPSO: Story".
  - Bấm "Đội Agent": mở tab thứ hai. Bấm lại thì không mở thêm tab.
  - Chạy "AIPSO: Kiểm tra môi trường": tab chính hiện M9 với 8 dòng.
  - Đổi sang theme sáng và theme tối: chữ vẫn đọc rõ.
  - Chụp 4 ảnh (sáng, tối, khung bên hẹp 240 px, M9) và dán vào Pull Request.
- [ ] **Step 5: Commit** `git commit -m "feat(extension): khung bên điều hướng, tab chính dùng chung, tab riêng M3 M8 [S2-01]"`

### Task 7: Đưa extension vào CI và tài liệu

**Files:**
- Modify: `.github/workflows/ci.yml`: thêm bước `npm run package:ext` sau bước golden. Upload `apps/extension/dist/aipso.vsix` làm artifact `aipso-vsix`, giữ 14 ngày.
- Modify: `apps/extension/README.md`: cách cài từ `.vsix` trên VS Code và Antigravity, yêu cầu Windows 10/11, các lệnh, Settings.
- Modify: `CLAUDE.md` mục 4: thêm dòng `apps/extension/`. Mục 3: thêm `npm run package:ext`.
- Modify: `HISTORY.md`: ghi việc đã làm, kèm số test đạt.

- [ ] **Step 1: Run the whole check locally**
  Run: `npm run build:packages && npm run typecheck && npm test && npm run golden && npm run package:ext && node scripts/secret-scan.mjs .`
  Expected: tất cả đạt, golden "0 lỗi, 0 cảnh báo", quét bí mật sạch.
- [ ] **Step 2: Commit, push the branch and open the Pull Request into `develop`.** Tên PR là `S2-01 Khung extension`, kèm ảnh chụp ở Task 6. CI `kiem-tra` phải xanh. Nhóm trưởng duyệt, merge kiểu squash.
  `git commit -m "chore(extension): đóng gói .vsix trong CI, tài liệu cài đặt [S2-01]"`
