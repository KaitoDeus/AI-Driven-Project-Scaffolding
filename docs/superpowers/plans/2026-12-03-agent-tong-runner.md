# Lõi Agent tổng và bộ chạy đội Agent – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây Agent tổng bằng code để điều phối đội Agent đúng SRS mục 2.2. Mỗi Agent có file mô tả cách hoạt động, sinh từ code. Agent tổng chạy ở tiến trình con và hiển thị trên màn M3, dùng bộ Agent giả.

**Architecture:**

- **Kiểu dữ liệu:** artifact, phiếu, sự kiện tiến độ và snapshot nằm ở `packages/contracts`.
- **Logic thuần:** nằm ở `packages/core/src/team/` (kiểm kế hoạch, đường găng, hồ sơ Agent, sinh file mô tả, vòng điều phối, bộ Agent giả) và export qua `@aipso/core/team`.
- **Extension:**
  - fork tiến trình con `dist/runner.cjs`;
  - `RunnerHost` gộp sự kiện thành snapshot;
  - webview M3 vẽ snapshot.

**Tech Stack:** TypeScript, zod 4.6, vitest 5, tsup (core), esbuild (extension), tsx (script sinh tài liệu), `node:child_process` `fork`.

**Spec:** `docs/superpowers/specs/2026-12-03-agent-tong-runner-design.md`

## Global Constraints

- **Agent tổng:**
  - không gọi LLM;
  - sự kiện tiến độ chỉ dùng để vẽ M3, không ghi ra file;
  - mỗi lần chạy chỉ ghi `runs/<id>/run.json` và `runs/<id>/steps.jsonl`.
- **Artifact:**
  - mỗi loại artifact chỉ một việc được ghi;
  - bọc dạng `{ meta, data }`;
  - `meta.hash = sha256(stableJson(data))`, dùng `stableJson` và `sha256` trong `packages/core/src/util.ts`.
- **Nấc làm lại:**

  | Lần | Nấc |
  |---|---|
  | 1 | `normal` |
  | 2, 3 | `fix-from-log` |
  | 4 | `root-cause` |
  | 5 | `stronger-model` |
  | 6 trở đi | `split` |

- **Không có ngân sách mặc định.** `budget` là tùy chọn, mọi trường đều có thể bỏ trống. Chỉ khi người dùng đặt ngân sách và chạm ngân sách thì mới `paused` (lý do `budget`).
- **Thông số mặc định:**
  - tối đa 4 việc song song;
  - `maxTicketRounds` = 2;
  - lỗi 429: chờ `retryAfterMs`, nếu không có thì 60_000; giảm song song đi 1, tối thiểu 1; không tính vào số lần thử.
- **Hồ sơ Agent:**
  - đủ 13 `AgentId`, nội dung theo các bảng ở SRS 2.2;
  - `docs/agents/*.md` phải giống từng byte bản do `describeAgents()` sinh ra (LF, không có thời gian trong nội dung).
- **Chạy thử:**
  - dự án chạy thử đặt ở `globalStorageUri/demo-project`, không ghi vào workspace;
  - chỉ chạy khi `workspace.isTrusted`.
- **Quy ước viết code:**
  - chữ hiển thị và comment bằng tiếng Việt;
  - import trong `packages/contracts` có đuôi `.js`, trong `packages/core` thì không;
  - không thêm thư viện mới.
- **Mỗi task, trước khi commit:** chạy `npm run lint && npm run typecheck` và test của package đã sửa. Commit ghi `[S2-02]`.
- **Nhánh:** `feat/S2-02-agent-tong`, tạo từ `origin/develop`.

## Review Focus

1. **Artifact bị sửa tay** làm `meta.hash` lệch với `data`: phải chạy lại việc đó, không được bỏ qua. Test ở Task 4.
2. **Tiến trình con chết giữa chừng:**
   - M3 báo lỗi;
   - lần chạy sau vẫn lấy được `run.lock`, vì `acquireLock` đã xử lý trường hợp PID đã chết.

   Test ở Task 5.
3. **Bấm Chạy thử hai lần liên tiếp:** lần hai bị từ chối kèm thông báo, không fork thêm tiến trình. Test ở Task 5.
4. **Agent ném lỗi thường** (bug, JSON hỏng): tính như cổng trượt và làm lại theo nấc, không làm sập lần chạy. Test ở Task 3.
5. **Thông điệp IPC sai kiểu:** bỏ qua và ghi log, extension không sập. Test ở Task 5.

---

### Task 1: Kiểu dữ liệu chung cho đội Agent

**Files:**
- Create: `packages/contracts/src/extension/team.ts`, `packages/contracts/src/extension/team.test.ts`
- Modify:
  - `packages/contracts/src/extension/store.ts`: bỏ `IssueTicket`
  - `packages/contracts/src/extension/runner.ts`
  - `packages/contracts/src/extension/messages.ts`
  - `packages/contracts/src/extension/index.ts`

**Interfaces — Produces** (export từ `@aipso/contracts`):

- **`AGENT_IDS` / `AgentId`:** `orchestrator, extract, spec, domain, accept, critic, arch, design, ux, scaffold, validator, fix, build`.
- **`ESCALATION_LEVELS` / `EscalationLevel`:** `normal, fix-from-log, root-cause, stronger-model, split`.
- **`Hash`:** chuỗi khớp `/^[0-9a-f]{64}$/`.
- **`ArtifactMeta`:**

  | Trường | Kiểu |
  |---|---|
  | `kind` | `string` |
  | `owner` | `AgentId` |
  | `schemaVersion` | int ≥ 1 |
  | `inputs` | `Record<string, Hash>` |
  | `hash` | `Hash` |
  | `runId` | `string` |
  | `producedAt` | iso |

- **`artifactOf(schema)`:** trả schema `{ meta: ArtifactMeta, data: schema }`.
- **`Ticket`:**

  | Trường | Kiểu |
  |---|---|
  | `id` | khớp `/^T-\d{3,}$/` |
  | `scope` | `'agent' \| 'module'` |
  | `fromAgent`, `toAgent` | `AgentId` |
  | `fromModule`, `toModule` | `string \| null` |
  | `artifact` | `string` |
  | `severity` | `'critical' \| 'major' \| 'minor'` |
  | `title` | `string` (min 1) |
  | `detail` | `string` |
  | `status` | `'open' \| 'closed'` |
  | `round` | int |
  | `createdAt` | iso |
  | `closedAt` | iso \| null |

- **`TeamEvent`:** discriminated union theo `kind`. Mọi biến thể có chung `seq` (int ≥ 1), `at` (iso), `runId`. Các biến thể:

  | `kind` | Trường riêng |
  |---|---|
  | `run.start` | `untilStep: PipelineStep` |
  | `plan` | `order: string[]`, `concurrency: int` |
  | `task.skip` | `taskId`, `agent`, `step` |
  | `task.start` | `taskId`, `agent`, `step`, `attempt`, `level` |
  | `task.done` | `taskId`, `durationMs`, `hash` |
  | `task.fail` | `taskId`, `reason` |
  | `gate` | `taskId`, `gateId: GateId \| null`, `passed`, `problems: string[]` |
  | `retry` | `taskId`, `attempt`, `level`, `reason` |
  | `call` | `taskId`, `tokensIn`, `tokensOut`, `cacheHit` |
  | `ticket.open` | `ticket: Ticket` |
  | `ticket.route` | `ticketId`, `toTask` |
  | `ticket.close` | `ticketId` |
  | `ratelimit` | `taskId`, `waitMs` |
  | `concurrency` | `from`, `to` |
  | `pause` | `reason: 'user' \| 'budget' \| 'tickets'` |
  | `step` | `step`, `state: StepState` |
  | `run.end` | `status: 'done' \| 'paused' \| 'failed'`, `tokensIn`, `tokensOut`, `durationMs` |

- **`TeamSnapshot`:**

  | Trường | Kiểu |
  |---|---|
  | `runId` | `string \| null` |
  | `status` | `'idle' \| 'running' \| 'paused' \| 'done' \| 'failed'` |
  | `steps` | `StepStates` |
  | `tasks` | `Record<string, { agent, step, state, attempt, level, durationMs }>`; `state` là `'waiting' \| 'running' \| 'done' \| 'skipped' \| 'retrying' \| 'failed'` |
  | `tickets` | `Ticket[]` |
  | `gates` | `Partial<Record<GateId, boolean>>` |
  | `tokens` | int |
  | `pauseReason` | `string \| null` |

- **`emptySnapshot()`** và **`reduceTeam(s, e): TeamSnapshot`:** hàm thuần, không sửa `s`.
- **`RunnerCommand`:** `{ type: 'start', projectDir, untilStep: PipelineStep, demo: boolean }` hoặc `{ type: 'pause' }`.
- **`RunnerMessage`:** `{ type: 'event', event: TeamEvent }`, `{ type: 'done', status }` hoặc `{ type: 'error', message }`.
- **`ToExtension`:** thêm `{ type: 'run.demo' }`, giữ `run.pause`, `run.resume`.
- **`ToWebview`:** thêm `{ type: 'run.snapshot', snapshot: TeamSnapshot }`, bỏ `run.event`.

**Steps:**

- [ ] **Step 1: Viết test lỗi** (`ev()` là helper thêm `seq`, `at`, `runId: 'r1'`)

```ts
it('task.start rồi task.done đổi trạng thái việc', () => {
  let s = reduceTeam(emptySnapshot(), ev({ kind: 'run.start', untilStep: 'scaffold' }));
  s = reduceTeam(s, ev({ kind: 'task.start', taskId: 'spec', agent: 'spec', step: 'analyze', attempt: 1, level: 'normal' }));
  expect(s.status).toBe('running'); expect(s.tasks.spec).toMatchObject({ state: 'running', attempt: 1 });
  s = reduceTeam(s, ev({ kind: 'task.done', taskId: 'spec', durationMs: 5, hash: 'a'.repeat(64) }));
  expect(s.tasks.spec).toMatchObject({ state: 'done', durationMs: 5 });
});
it('retry → retrying với level mới; gate có gateId ghi vào gates', ...);
it('ticket.open thêm phiếu, ticket.close đổi status closed', ...);
it('pause budget rồi run.end paused → status paused, pauseReason budget; step cập nhật steps; call cộng tokens', ...);
it('không sửa snapshot đầu vào', ...);
it('TeamEvent từ chối kind lạ và seq 0; Ticket id phải dạng T-001', ...);
```

- [ ] **Step 2:** Chạy `npm test -w @aipso/contracts`. Kỳ vọng: FAIL (không tìm thấy `./team.js`).
- [ ] **Step 3:** Viết code. Nếu `apps/extension` còn dùng `run.event` thì sửa thành `run.snapshot`.
- [ ] **Step 4:** Chạy `npm test -w @aipso/contracts && npm run build -w @aipso/contracts && npm run typecheck`. Kỳ vọng: PASS.
- [ ] **Step 5:** Commit `feat(contracts): kiểu artifact, phiếu, sự kiện tiến độ và snapshot đội Agent [S2-02]`.

### Task 2: Kế hoạch, hồ sơ Agent và file mô tả

**Files:**
- Create:
  - `packages/core/src/team/types.ts`
  - `packages/core/src/team/plan.ts`, `plan.test.ts`
  - `packages/core/src/team/memory-store.ts`
  - `packages/core/src/team/profiles.ts`
  - `packages/core/src/team/describe.ts`, `describe.test.ts`
  - `packages/core/scripts/agents-doc.ts`
  - `docs/agents/*.md` (file sinh ra)
- Modify:
  - `packages/core/package.json`: thêm dependency `"@aipso/contracts": "*"`
  - root `package.json`: thêm script `"agents:doc": "tsx packages/core/scripts/agents-doc.ts"`

**Interfaces — Consumes:** các kiểu ở Task 1.

**Interfaces — Produces:**

`types.ts`:

```ts
export interface TeamTask<T = unknown> {
  id: string; agent: AgentId; step: PipelineStep; inputs: string[];
  output: { kind: string; path: string; schema: z.ZodType<T>; schemaVersion?: number };
  gateId?: GateId; gate?: (data: T, inputs: Record<string, unknown>) => string[];
  run: (ctx: AgentContext) => Promise<T>;
}
export interface TicketDraft { artifact: string; severity: Ticket['severity']; title: string; detail: string }
export interface CallRequest { model: string; promptVersion: string; system: string; user: string }
export interface CallResult { text: string; tokensIn: number; tokensOut: number; cacheHit: boolean }
export interface AgentContext { runId: string; taskId: string; attempt: number; level: EscalationLevel;
  inputs: Record<string, unknown>; feedback: string[]; openTicket(t: TicketDraft): void; call(req: CallRequest): Promise<CallResult> }
export interface RunStore { read<T>(rel: string, schema: z.ZodType<T>): Promise<T | null>; write(rel: string, data: unknown): Promise<void>;
  append(rel: string, line: unknown): Promise<void>; list(relDir: string): Promise<string[]> }
export interface Clock { now(): number; sleep(ms: number): Promise<void> }
export class RateLimitError extends Error { constructor(readonly retryAfterMs?: number) }
export interface AgentProfile { agent: AgentId; name: string; role: string; engine: 'code' | 'llm' | 'claude-code';
  reads: string[]; writes: string[]; flow: string[]; gate: string[]; onFail: string[]; tickets: string[]; parallel: string; srs: string[] }
```

`plan.ts`:

- `validatePlan(tasks)` ném `PlanError` với một trong các thông báo:
  - `Trùng mã việc <id>`
  - `Hai việc cùng ghi artifact <kind>`
  - `Việc <id> cần artifact <kind> nhưng không việc nào làm ra`
  - `Phụ thuộc vòng: <ids>`
- `producerOf(tasks): Map<string, TeamTask>`
- `criticalOrder(tasks): string[]`: sắp giảm dần theo độ dài chuỗi phụ thuộc phía sau. Bằng nhau thì xét bước sớm hơn trước, rồi theo thứ tự trong mảng.
- `inScope(tasks, untilStep): TeamTask[]`
- `downstreamOf(tasks, id): string[]`

`memory-store.ts`: `MemoryStore implements RunStore`, có thuộc tính `files: Map<string, string>`.

`profiles.ts`:

- `AGENT_PROFILES: Record<AgentId, AgentProfile>`. Nội dung lấy từ các bảng ở SRS 2.2:
  - `role`: cột "Việc làm";
  - `reads`, `writes`: dùng **tên loại artifact** của kế hoạch, ví dụ `spec`, `domain`, `acceptance`, `review`, `architecture`, `ui`, `module:*`, `scaffold`, `g3`, `extracted`, `build`;
  - `flow`: theo các bước của UC tương ứng;
  - `gate`: cột "Agent tổng kiểm";
  - `onFail`: theo FR-43;
  - `tickets`: theo quy tắc "Sửa tại nguồn";
  - `parallel`: cột "Song song";
  - `srs`: các mã FR.
- Hồ sơ `orchestrator` có `writes: []`, `engine: 'code'`.

`describe.ts`:

- `checkProfiles(tasks, profiles = AGENT_PROFILES): string[]` trả danh sách lỗi:
  - thiếu `AgentId`;
  - việc đọc loại artifact không có trong `reads` của Agent;
  - việc ghi loại artifact không có trong `writes`.
  - `module:*` khớp mọi `module:<tên>`.
- `describeAgents(profiles = AGENT_PROFILES): Record<string, string>` trả map từ tên file trong `docs/agents/` sang nội dung Markdown:
  - `README.md`: bảng Agent | Chạy bằng | Đọc | Ghi | Cổng, cộng một đoạn mô tả kho dữ liệu chung;
  - `<agent>.md`: các mục Vai trò, Chạy bằng, Đọc, Ghi, Luồng xử lý (danh sách đánh số), Cổng kiểm, Khi trượt, Phiếu, Song song, Mục SRS.
  - Riêng `orchestrator.md` có thêm mục **Vòng điều phối**. Mục này ghi 9 bước ở spec 4.2 và các hằng số `LEVEL_TABLE`, `MAX_TICKET_ROUNDS`, `DEFAULT_CONCURRENCY`, `RATE_LIMIT_WAIT_MS`. Các hằng số này export từ `plan.ts` và được Task 3 dùng lại.

`scripts/agents-doc.ts`: ghi kết quả `describeAgents()` vào `docs/agents/`, dùng LF.

**Steps:**

- [ ] **Step 1: Viết test lỗi**

```ts
it('validatePlan từ chối hai việc cùng ghi một artifact', () =>
  expect(() => validatePlan([t('a', [], 'x'), t('b', [], 'x')])).toThrow('Hai việc cùng ghi artifact x'));
it('validatePlan từ chối đầu vào không ai làm ra / phụ thuộc vòng / trùng mã', ...);
it('criticalOrder đưa việc có chuỗi phía sau dài nhất lên trước', () =>
  expect(criticalOrder([t('b', [], 'B'), t('a', [], 'A'), t('c', ['A'], 'C'), t('d', ['C'], 'D')]).slice(0, 2)).toEqual(['a', 'b']));
it('inScope bỏ việc build khi untilStep là scaffold; downstreamOf trả mọi việc phía sau', ...);
it('AGENT_PROFILES có đủ 13 AgentId', () => expect(checkProfiles([])).toEqual([]));
it('checkProfiles báo việc ghi artifact ngoài hồ sơ', () =>
  expect(checkProfiles([t('x', [], 'architecture', 'analyze', 'spec')])).toContain('Việc x (spec) ghi architecture nhưng hồ sơ không khai báo'));
it('describeAgents sinh README.md và 13 file <agent>.md; orchestrator.md có mục "Vòng điều phối" và "fix-from-log"', ...);
it('docs/agents/ khớp từng byte với describeAgents() — chạy npm run agents:doc nếu trượt', () => {
  for (const [name, text] of Object.entries(describeAgents()))
    expect(readFileSync(join(repoRoot, 'docs/agents', name), 'utf8'), name).toBe(text);
});
```

`t(id, inputs, outKind, step = 'analyze', agent = 'spec')` tạo một `TeamTask` có schema `z.unknown()`.

- [ ] **Step 2:** Chạy `npm test -w @aipso/core -- team/`. Kỳ vọng: FAIL.
- [ ] **Step 3:** Viết code, rồi chạy `npm run agents:doc`.
- [ ] **Step 4:** Chạy `npm test -w @aipso/core -- team/`. Kỳ vọng: PASS. Mở `docs/agents/spec.md` và `docs/agents/orchestrator.md`, đọc lại cho đúng với SRS.
- [ ] **Step 5:** Commit `feat(core): kiểm kế hoạch, đường găng, hồ sơ và file mô tả cách Agent hoạt động [S2-02]`.

### Task 3: Vòng điều phối của Agent tổng

**Files:**
- Create: `packages/core/src/team/engine.ts`, `packages/core/src/team/engine.test.ts`

**Interfaces — Consumes:** mọi thứ của Task 2.

**Interfaces — Produces:**

```ts
export interface TeamBudget { maxTokens?: number; maxMs?: number; maxAttemptsPerTask?: number } // không có mặc định
export interface TeamControl { paused: boolean }
export interface TeamOptions { runId: string; tasks: TeamTask[]; store: RunStore; clock: Clock;
  untilStep?: PipelineStep /* 'scaffold' */; concurrency?: number /* DEFAULT_CONCURRENCY */; budget?: TeamBudget;
  maxTicketRounds?: number /* MAX_TICKET_ROUNDS */; llm?: (r: CallRequest) => Promise<CallResult>;
  control?: TeamControl; onEvent?: (e: TeamEvent) => void }
export interface TeamResult { status: 'done' | 'paused' | 'failed'; tokensIn: number; tokensOut: number; pauseReason: 'user' | 'budget' | 'tickets' | null }
export function levelFor(attempt: number): EscalationLevel;
export async function runTeam(o: TeamOptions): Promise<TeamResult>;
```

**Thuật toán** (theo spec 4.2; test chưa quyết định hết nên ghi ở đây):

1. **Chuẩn bị.**
   - Chạy `validatePlan`, lấy `scoped = inScope(...)`.
   - Phát `run.start`, rồi `plan` với `order = criticalOrder(scoped)`.
   - Đọc phiếu cũ: duyệt `store.list('issues')`, đọc từng phiếu bằng `Ticket`.
   - `seq` của sự kiện tăng dần từ 1 và chỉ gửi qua `onEvent`.
2. **Trạng thái việc:** `pending`, `running` hoặc `done`.
   - Một việc sẵn sàng khi đang `pending` và mọi đầu vào đã do việc `done` làm ra.
   - Mỗi vòng giao việc sẵn sàng theo thứ tự `order`, sao cho số việc đang chạy không quá `limit`.
3. **Checkpoint.**
   - Tính `inputs` gồm `{kind: meta.hash}` của từng đầu vào.
   - Đọc `prev = read(output.path, artifactOf(schema))`.
   - Bỏ qua việc (phát `task.skip`) khi thỏa đủ ba điều:
     - `stableJson(prev.meta.inputs) === stableJson(inputs)`;
     - `sha256(stableJson(prev.data)) === prev.meta.hash`;
     - không còn phiếu `open` có `artifact === output.kind`.
4. **Chạy.**
   - Phát `task.start`.
   - `feedback` gồm lỗi cổng của lần trước, cộng các phiếu mở dạng `` `[${severity}] ${title}: ${detail}` ``.
   - `ctx.call` gọi `llm`, cộng token, phát `call`. Nếu không có `llm` thì ném `Error('Chưa cấu hình AI cho bộ chạy')`.
   - `ctx.openTicket` tạo phiếu:
     - id `T-` + 3 chữ số, tăng tiếp từ phiếu cũ;
     - `scope: 'agent'`;
     - `toAgent` là Agent của việc làm ra artifact đó;
     - ghi vào `issues/<id>.json` và phát `ticket.open`.
5. **Cổng.**
   - Kiểm `schema.safeParse`, rồi `gate?.()`. Lỗi ném ra từ `run` (trừ `RateLimitError`) được tính là trượt, `problems = [message]`.
   - **Đạt:**
     - ghi artifact (`owner = task.agent`);
     - phát `gate` với `passed: true`;
     - đóng các phiếu mở gửi đến việc này, phát `ticket.close`;
     - phát `task.done`.
   - **Trượt:**
     - phát `gate` với `passed: false`;
     - nếu có `budget.maxAttemptsPerTask` và `attempt + 1` vượt giới hạn thì tạm dừng với lý do `budget`;
     - nếu không, phát `retry` với `levelFor(attempt + 1)` và đưa việc về `pending`.
6. **Định tuyến phiếu** (sau mỗi `task.done`). Xét từng phiếu đang `open` mà việc sở hữu `S` đã `done`:
   - nếu số vòng của `S` nhỏ hơn `maxTicketRounds`:
     - tăng số vòng;
     - phát `ticket.route`;
     - đưa `S` và `downstreamOf(S)` về `pending`;
   - nếu đã hết vòng và phiếu là `critical`: đánh dấu `ticketsBlocked`.
7. **`RateLimitError`:**
   - phát `ratelimit`;
   - nếu `limit > 1` thì phát `concurrency` và giảm `limit` đi 1;
   - chờ `clock.sleep(retryAfterMs ?? RATE_LIMIT_WAIT_MS)`;
   - đưa việc về `pending`, giữ nguyên `attempt`.
8. **Ngân sách** (chỉ khi người dùng đặt): nếu `tokens > maxTokens` hoặc `now - start > maxMs` thì tạm dừng với lý do `budget`.
9. **Tạm dừng** (`control.paused` hoặc có lý do dừng):
   - không giao việc mới;
   - chờ việc đang chạy xong;
   - phát `pause`.

   Khi hết việc mà còn `ticketsBlocked` thì tạm dừng với lý do `tickets`.
10. **Bước:**
    - phát `step running` khi việc đầu tiên của bước bắt đầu;
    - phát `step done` khi mọi việc của bước đã `done`.
11. **Kết thúc:** phát `run.end`.
    - Lỗi kế hoạch hoặc lỗi store cho kết quả `failed`.
    - Không có ngân sách thì một việc trượt mãi sẽ làm lại mãi, cho đến khi người dùng tạm dừng.

**Steps:**

- [ ] **Step 1: Viết test lỗi** (`MemoryStore`, đồng hồ giả trong đó `sleep` chỉ cộng giờ, các việc nhỏ viết tay)

```ts
it('chạy đủ việc theo phụ thuộc, ghi {meta,data} có hash đúng và owner đúng', ...);
it('không chạy quá concurrency việc cùng lúc', ...);
it('chạy lại cùng store: mọi việc task.skip, run() không bị gọi', ...);
it('đầu vào đổi thì việc phía sau chạy lại', ...);
it('artifact bị sửa tay (hash lệch) thì chạy lại', ...);                       // Review Focus 1
it('levelFor theo đúng nấc', () => expect([1,2,3,4,5,6,9].map(levelFor))
  .toEqual(['normal','fix-from-log','fix-from-log','root-cause','stronger-model','split','split']));
it('schema sai → retry, feedback lần sau chứa lỗi cổng', ...);
it('run() ném Error thường → cổng trượt, problems có message, vẫn làm lại', ...); // Review Focus 4
it('không đặt ngân sách: việc trượt 8 lần rồi đạt → done (không tự dừng)', ...);
it('có maxAttemptsPerTask 3 → paused budget sau lần 3', ...);
it('có maxTokens → vượt thì paused budget', ...);
it('phiếu: critic mở phiếu cho spec → spec chạy lại với feedback, phiếu closed, critic chạy lại', ...);
it('phiếu critical quá 2 vòng → paused tickets', ...);
it('RateLimitError: chờ retryAfterMs, giảm concurrency, attempt không tăng', ...);
it('control.paused giữa chừng → paused user; chạy lần 2 không chạy lại việc đã done', ...);
it('untilStep scaffold không chạy việc build; seq sự kiện liên tục 1..n', ...);
```

- [ ] **Step 2:** Chạy `npm test -w @aipso/core -- team/engine`. Kỳ vọng: FAIL.
- [ ] **Step 3:** Viết `engine.ts`.
- [ ] **Step 4:** Chạy `npm test -w @aipso/core -- team/`. Kỳ vọng: PASS, bao gồm test khớp tài liệu. Nếu đổi hằng số thì chạy `npm run agents:doc`.
- [ ] **Step 5:** Commit `feat(core): Agent tổng điều phối, checkpoint, làm lại theo nấc, phiếu, 429, tạm dừng [S2-02]`.

### Task 4: Bộ Agent giả và export `@aipso/core/team`

**Files:**
- Create:
  - `packages/core/src/team/demo.ts`, `demo.test.ts`
  - `packages/core/src/team/index.ts`
- Modify:
  - `packages/core/tsup.config.ts`: `entry: { index: 'src/index.ts', cli: 'src/cli.ts', team: 'src/team/index.ts' }`
  - `packages/core/package.json`: `exports["./team"]` gồm
    - `import`: `dist/team.js`, `dist/team.d.ts`
    - `require`: `dist/team.cjs`, `dist/team.d.cts`

**Interfaces — Produces:**

- `demoTasks(opts?: { delayMs?: number; sleep?: (ms: number) => Promise<void> }): TeamTask[]`, `delayMs` mặc định 400.
- `team/index.ts` export toàn bộ phần public của `types`, `plan`, `memory-store`, `profiles`, `describe`, `engine`, `demo`.

**Các việc trong bộ giả:**

| Việc | Agent | Bước | Đầu vào | Đầu ra (đường dẫn) | Cổng |
|---|---|---|---|---|---|
| `spec` | spec | analyze | – | `spec` (`spec/spec.json`) | – |
| `domain` | domain | analyze | spec | `domain` (`spec/domain.json`) | – |
| `accept` | accept | analyze | spec, domain | `acceptance` (`spec/acceptance.json`) | – |
| `critic` | critic | analyze | spec, domain, acceptance | `review` (`spec/review.json`) | `G1` |
| `arch` | arch | design | spec, domain | `architecture` (`design/architecture.json`) | `G2a` |
| `ux` | ux | design | acceptance | `ui` (`design/ui/ui.json`) | – |
| `design-orders`, `design-menu`, `design-users` | design | design | architecture | `module:<m>` (`modules/<m>/plan.json`) | `G2` |
| `scaffold` | scaffold | scaffold | `module:*` (3), ui | `scaffold` (`design/scaffold.json`) | – |
| `validator` | validator | scaffold | scaffold | `g3` (`design/g3-report.json`) | `G3` |
| `build` | build | build | g3 | `build` (`design/build.json`) | – |

**Kịch bản:**

- `critic` chạy lần đầu, khi `spec` chưa có trường `revised`: mở phiếu `major` cho `spec` với tiêu đề `R07 mâu thuẫn R12`.
- `spec` chạy với `feedback` khác rỗng: trả về dữ liệu có `revised: true`.
- `design-menu` ở lần thử thứ nhất trả về đối tượng thiếu `endpoints`, nên sai schema.

**Steps:**

- [ ] **Step 1: Viết test lỗi**

```ts
it('demoTasks chạy tới scaffold: done, gates G1 G2a G2 G3 đạt, có ticket.route và retry, không chạy build', ...);
it('chạy lần 2 cùng store: mọi việc skip', ...);
it('checkProfiles(demoTasks()) rỗng', () => expect(checkProfiles(demoTasks())).toEqual([]));
```

- [ ] **Step 2:** Chạy `npm test -w @aipso/core -- team/demo`. Kỳ vọng: FAIL.
- [ ] **Step 3:** Viết code.
- [ ] **Step 4:** Chạy lần lượt:
  - `npm test -w @aipso/core`
  - `npm run build:packages`
  - `ls packages/core/dist/team.*`
  - `npm run golden`

  Kỳ vọng: PASS, có `team.js`, `team.cjs`, `team.d.ts`, và Validator báo 0 lỗi, 0 cảnh báo.
- [ ] **Step 5:** Commit `feat(core): bộ Agent giả và đường export @aipso/core/team [S2-02]`.

### Task 5: Tiến trình con và RunnerHost

**Files:**
- Create:
  - `apps/extension/src/runner/run-store.ts`, `run-store.test.ts`
  - `apps/extension/src/runner/child.ts`, `child.test.ts`
  - `apps/extension/src/runner/child-main.ts`
  - `apps/extension/src/runner/host.ts`, `host.test.ts`
- Modify:
  - `apps/extension/src/store/aipso-store.ts`: thêm `list(relDir): Promise<string[]>`
  - `apps/extension/esbuild.mjs`: entry `src/runner/child-main.ts` build ra `dist/runner.cjs`
  - `apps/extension/package.json`: dependency `"@aipso/core": "*"`
  - `apps/extension/scripts/dev.mjs`: bước 1 build `@aipso/blueprint`, `@aipso/contracts`, `@aipso/llm`, `@aipso/core`
  - `vitest.config.ts`: loại `runner/child-main.ts` khỏi coverage

**Interfaces — Produces:**

`createRunStore(store: AipsoStore): RunStore`:
- lỗi `NOT_FOUND` thì trả `null`;
- thư mục chưa có thì `list` trả `[]`.

`startRun(cmd, deps: { send(m: RunnerMessage): void; control: TeamControl; delayMs?: number; now?: () => Date }): Promise<void>`, làm theo thứ tự:
1. `acquireLock`.
2. Nếu là `demo` và chưa có `project.json` thì `init` dự án tên `Chạy thử đội Agent`.
3. Tạo `runId` dạng `YYYYMMDD-HHmmss` theo UTC, cộng `-` và 4 ký tự hex.
4. Ghi `run.json`: lúc bắt đầu là `running`, lúc kết thúc là trạng thái cuối.
5. Ghi thêm một dòng `steps.jsonl` cho mỗi sự kiện `gate` có `gateId`.
6. Cập nhật `project.json.steps` theo các sự kiện `step`.
7. Gửi mỗi sự kiện bằng `send({type:'event'})`, cuối cùng gửi `done`. Có lỗi thì gửi `error`.
8. Luôn nhả lock.

`child-main.ts` giữ `control = { paused: false }`:
- nhận `start` thì gọi `startRun`, xong thì `process.exit(0)`;
- nhận `pause` thì đặt `control.paused = true`.

`class RunnerHost`:

```ts
constructor(d: { fork: (script: string) => ChildLike; script: string; post: (s: TeamSnapshot) => void; log: (m: string) => void; notify: (m: string) => void })
start(cmd: Extract<RunnerCommand, { type: 'start' }>): boolean   // đang chạy → false + notify('Đội Agent đang chạy, chờ xong hoặc tạm dừng trước')
pause(): void
get running(): boolean
get snapshot(): TeamSnapshot
```

- `ChildLike`: `{ send(m: unknown): void; on(ev: 'message', f: (m: unknown) => void): void; on(ev: 'exit', f: (code: number | null) => void): void; kill(): void }`.
- Thông điệp từ tiến trình con đi qua `RunnerMessage.safeParse`. Sai kiểu thì `log` rồi bỏ qua.
- Tiến trình con thoát khi chưa gửi `done` thì đặt snapshot `failed` và `notify('Bộ chạy dừng bất thường (mã <code>)')`.

**Steps:**

- [ ] **Step 1: Viết test lỗi**

```ts
it('start gửi lệnh start; event → post snapshot đã reduce', ...);
it('start lần 2 khi đang chạy → false và notify, không fork thêm', ...);            // Review Focus 3
it('thông điệp sai kiểu bị bỏ qua, có log', ...);                                   // Review Focus 5
it('tiến trình con thoát trước done → failed và notify', ...);                       // Review Focus 2
it('pause gửi {type:"pause"}', ...);
it('createRunStore: read null khi chưa có file; list [] khi chưa có thư mục', ...);
it('startRun demo (thư mục tạm, delayMs 0): run.json done, steps.jsonl có G1 G2a G2 G3, project.json analyze/design/scaffold = done, build = pending', ...);
it('run.lock của PID đã chết không chặn startRun', ...);                              // Review Focus 2
```

- [ ] **Step 2:** Chạy `npm test -w aipso -- runner`. Kỳ vọng: FAIL.
- [ ] **Step 3:** Viết code, sửa cấu hình build.
- [ ] **Step 4:** Chạy `npm test -w aipso && npm run typecheck && node apps/extension/esbuild.mjs`. Kỳ vọng: PASS, có file `apps/extension/dist/runner.cjs`.
- [ ] **Step 5:** Commit `feat(extension): bộ chạy đội Agent ở tiến trình con, RunnerHost [S2-02]`.

### Task 6: Lệnh, router, màn M3 và tài liệu

**Files:**
- Create: `apps/extension/src/webview/team-view.ts`, `team-view.test.ts`
- Modify:
  - `apps/extension/src/panels/router.ts` và test của router
  - `apps/extension/src/extension.ts`
  - `apps/extension/src/webview/main.ts`, `style.css`
  - `apps/extension/package.json`: thêm lệnh `aipso.runDemo` "AIPSO: Chạy thử đội Agent (Agent giả)"
  - `README.md`, `CHANGELOG.md`, `CLAUDE.md` (mục 4, cây thư mục, cộng dòng `npm run agents:doc`), `docs/architecture/EXTENSION-ARCHITECTURE.md`, `HISTORY.md`

**Interfaces — Produces:**

`RouteDeps` thêm `runDemo()`, `pauseRun()`, `resumeRun()`:
- `run.demo` và `run.resume` gọi `assertTrusted` trước;
- `run.pause` gọi `pauseRun`.

`renderTeam(s: TeamSnapshot): string`:
- HTML, escape `& < > "`;
- thanh 4 bước dùng `STEP_LABEL`;
- bảng việc, mỗi dòng `<tr data-task="<id>">` gồm: Agent, việc, trạng thái, lần thử, nấc, thời gian. Nhãn trạng thái:

  | Trạng thái | Nhãn |
  |---|---|
  | `waiting` | Chờ |
  | `running` | Đang làm |
  | `done` | Xong |
  | `skipped` | Đã có, bỏ qua |
  | `retrying` | Làm lại |
  | `failed` | Lỗi |

- dải cổng `G1 G2a G2 G3 G4`, mỗi cổng hiện "đạt", "trượt" hoặc "chưa";
- danh sách phiếu: tiêu đề, gửi cho Agent nào, "Đã sửa" hoặc "Đang mở";
- khi `paused`, dòng lý do tạm dừng bằng tiếng Việt:
  - `user`: Bạn đã tạm dừng
  - `budget`: Chạm ngân sách bạn đặt
  - `tickets`: Còn phiếu nghiêm trọng sau 2 vòng, cần bạn quyết
- các nút `Chạy thử (Agent giả)`, `Tạm dừng`, `Chạy tiếp`.

`extension.ts`:
- `RunnerHost` dùng `fork(context.asAbsolutePath('dist/runner.cjs'))`;
- `post` gửi `run.snapshot` tới mọi panel;
- `runDemo` mở M3 rồi gọi `start({ projectDir: <globalStorage>/demo-project, untilStep: 'scaffold', demo: true })`;
- `resumeRun` gọi lại đúng lệnh đó.

**Steps:**

- [ ] **Step 1: Viết test lỗi**

```ts
it('renderTeam escape tiêu đề phiếu có <script>', ...);
it('renderTeam hiện "Làm lại" và fix-from-log cho việc retrying', ...);
it('renderTeam: G1 đạt hiện "G1 đạt"; paused tickets hiện câu lý do', ...);
it('router run.demo khi chưa trust → postError, không gọi runDemo', ...);
it('router run.pause gọi pauseRun', ...);
```

- [ ] **Step 2:** Chạy `npm test -w aipso -- team-view router`. Kỳ vọng: FAIL.
- [ ] **Step 3:** Viết code, nối dây, cập nhật tài liệu.
- [ ] **Step 4:** Chạy `npm run lint && npm run build:packages && npm run typecheck && npm run test:coverage && npm run golden && npm run package:ext`. Kỳ vọng: mọi lệnh thoát 0, coverage không dưới 60/55/60/60, có file `.vsix`.
- [ ] **Step 5: Thử tay** bằng `npm run dev:ext`, rồi chạy "AIPSO: Chạy thử đội Agent". Kỳ vọng trên M3:
  - chạy hết 3 bước;
  - có 1 phiếu "Đã sửa";
  - `design-menu` có 1 lần "Làm lại";
  - bấm Tạm dừng rồi Chạy tiếp thì các việc đã xong hiện "Đã có, bỏ qua".
- [ ] **Step 6:** Commit `feat(extension): M3 hiển thị đội Agent và lệnh chạy thử [S2-02]`, rồi commit `docs: Agent tổng và file mô tả đội Agent [S2-02]`.
