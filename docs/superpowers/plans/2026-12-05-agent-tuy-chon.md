# Agent bắt buộc / tick thêm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Đội Agent có 4 Agent bắt buộc và 3 Agent tick thêm. Agent tổng xử lý chung đầu vào không bắt buộc. Phản biện chỉ bắt sửa lỗi nặng 1 vòng. Hết hạn mức hoặc mất mạng thì dừng sạch và tự chạy tiếp.

**Architecture:** `TeamTask.optionalInputs` và `version` trong engine; `aipsoTasks` lọc theo `RunOptions.agents`. Điểm G1 tách thành việc code `quality` (artifact `review`); Phản biện AI ra artifact `criticReview`. Lỗi hạn mức mang `resumeAt` từ `@aipso/llm` lên extension để hẹn giờ.

**Tech Stack:** TypeScript, zod 4, vitest, VS Code extension API.

**Spec:** `docs/superpowers/specs/2026-12-05-agent-tuy-chon-design.md`

## Global Constraints

- Dự án cũ phải mở được: trường mới dùng `.optional()` hoặc `.default()`.
- Mặc định cả 3 Agent tick thêm đều **bật** (giữ chất lượng như hiện nay).
- Đổi prompt thì tăng phiên bản: `critic-review.v4`.
- Phiếu của Phản biện tối đa 1 vòng; phiếu từ Validator vẫn tối đa 2 vòng.
- Chữ trên giao diện bằng tiếng Việt; lệnh chạy được trên PowerShell 5.1.

## Review Focus

- Tắt Tiêu chí chấp nhận: G1 không được chấm 0 ở "kiểm chứng được", khung vẫn qua Validator. Test ở Task 4.
- Agent tự quyết + G1 dưới ngưỡng sau 1 vòng: không được lặp vô hạn, phải ghi nhận rồi đi tiếp. Test ở Task 1.
- Chuỗi hết hạn mức mẫu lạ: không có `resumeAt`, không ném lỗi. Test ở Task 5.
- Tự chạy tiếp khi người dùng đã đổi sang dự án khác: không được chạy nhầm dự án. Test ở Task 6.
- Dự án cũ có `spec/review.json` kèm `issues` của Phản biện bản cũ: M4 vẫn hiện. Test ở Task 3.

---

### Task 1: Agent tổng: đầu vào không bắt buộc, phiên bản prompt, cổng trượt có phiếu

**Files:** Modify `packages/core/src/team/{types.ts,plan.ts,engine.ts,llm-task.ts}`, `packages/contracts/src/extension/team.ts` (Ticket `maxRounds?`). Test: `packages/core/src/team/engine.test.ts`, `plan.test.ts`.

**Interfaces – Produces:**
- `TeamTask.optionalInputs?: string[]`, `TeamTask.version?: string`.
- `TicketDraft.maxRounds?: number`; `Ticket.maxRounds?: number`.
- `llmTask` gán `version = promptVersion`.

- [ ] Test:
  - `optionalInputs` không có producer thì `ctx.inputs.x === undefined` và việc vẫn chạy.
  - Có producer thì việc chờ producer xong; hash đưa vào `meta.inputs`.
  - Đổi `version` thì chạy lại; cùng `version` thì `task.skip`.
  - Phiếu `maxRounds: 1`: chỉ 1 `ticket.route`.
  - Việc trượt cổng có mở phiếu: không emit `retry`; Agent sở hữu sửa xong thì việc chạy lại và đạt.
  - Trượt cổng có phiếu, hết vòng, `leftoverTickets: 'accept'`: việc ghi artifact, run `done`, không lặp.
  - `validatePlan` chấp nhận `optionalInputs` không có producer; `downstreamOf` tính `optionalInputs`.
- [ ] Cài đặt:
  - Engine dùng `inputsOf(t) = [...t.inputs, ...(t.optionalInputs ?? []).filter(k => prod.has(k))]` ở mọi chỗ đang dùng `t.inputs`.
  - `version` ghi vào `inHashes['@version']`.
  - Hạn vòng = `min(maxRounds, tk.maxRounds ?? maxRounds)`.
  - Cổng trượt (schema đúng) có phiếu mở trong lượt này:
    - Phiếu chưa đóng: `attempt = 0`, `pending`, không `retry`.
    - Mọi phiếu đã đóng `accepted`: ghi artifact như đạt.
- [ ] `npx vitest run packages/core/src/team` thì PASS. Commit.

### Task 2: Phản biện nhẹ tay

**Files:** `packages/core/src/team/agents/critic.ts`, `critic.test.ts`, `packages/contracts/src/extension/artifacts.ts`.

**Interfaces – Produces:**
- `qualityTask(): TeamTask<QualityReview>` gồm id `quality`, agent `orchestrator`, kind `review`, `gateId 'G1'`, inputs `['confirmed','spec','domain']`, optional `['acceptance']`.
- `criticTask(withDocs)` gồm kind `criticReview`, path `spec/critic.json`, schema `CriticReview = { issues: CriticIssue[], ticketsOpened: int }`, inputs `['confirmed','spec','domain','review']`, optional `['acceptance','extracted']`.
- `scoreQuality(confirmed, spec, domain, acc?: Acceptance)`; `QualityReview.byCriterion` thành `z.partialRecord`; không có `acc` thì bỏ `verifiable`, điểm chia 4.
- `archStressTask` không gửi phiếu; `ticketsOpened` luôn 0.

- [ ] Test:
  - `scoreQuality` không có acc: không có khóa `verifiable`, điểm là trung bình 4 tiêu chí.
  - `qualityTask` dưới ngưỡng: mở 1 phiếu critical `maxRounds: 1` cho mỗi owner có phát hiện. Đạt ngưỡng: không mở phiếu.
  - `criticTask` pass 0: chỉ lỗ hổng critical mở phiếu `maxRounds: 1`, major/minor chỉ ghi lại. Pass ≥ 1: không mở phiếu.
  - Lô cắt còn 5 mục.
  - `archStressTask` có core-change: `ticketsOpened 0`, không gọi `openTicket`.
- [ ] Cài đặt:
  - Prompt `critic-review.v4`: chỉ critical, tối đa 5 mục mỗi lô.
  - `CRITIC_MAX_PER_BATCH = 5`.
- [ ] Test PASS. Commit.

### Task 3: Người đọc `review` / `criticReview` (báo cáo khung, M4)

**Files:** `packages/core/src/team/agents/report.ts`, `build.ts` (scaffold optional `criticReview`), `apps/extension/src/projects/view.ts`, `packages/contracts/src/extension/messages.ts` (`criticReview` nullable), `apps/extension/src/webview/result-view.ts`.

- [ ] Test:
  - Lỗ hổng hiển thị = `criticReview?.issues ?? review.issues` (dữ liệu cũ).
  - `byCriterion` thiếu `verifiable` thì hiện "không áp dụng".
  - Báo cáo khung có dòng "Không bật Agent …" khi thiếu.
- [ ] Cài đặt, test PASS, commit.

### Task 4: Chọn Agent: `RunOptions.agents`, `aipsoTasks`, M1

**Files:** `packages/contracts/src/extension/projects.ts`, `packages/core/src/team/agents/{index.ts,ux-brief.ts,arch.ts,build.ts}`, `apps/extension/src/runner/team-input.ts`, `apps/extension/src/webview/new-project-view.ts`, `main.ts`, router.

**Interfaces – Produces:**
- `AgentChoice = { accept: boolean; critic: boolean; ux: boolean }`, default cả ba `true`, nằm trong `RunOptions.agents`.
- `AipsoTeamOptions.agents?: AgentChoice`; `TeamInput.agents`.

- [ ] Test (`team.test.ts`): 8 tổ hợp bật/tắt qua `validatePlan`. Hai tổ hợp chạy bằng AI giả tới G3 Validator 0 lỗi: tất cả tắt; chỉ tắt accept.
- [ ] Cài đặt:
  - `optionalInputs` ở các việc sau:
    - `ui-brief`: `acceptance`, `criticReview`, `archReview` (giữ `review` bắt buộc).
    - `arch`: `criticReview`.
    - `design`: `acceptance`, `archReview`.
    - `scaffold`: `acceptance`, `criticReview`, `archReview`, `uiFinal`.
  - Thiếu `acceptance` thì `flows = []`.
  - M1: khối "Đội Agent" có 4 dòng khóa và 3 ô tick; lưu vào `run-options.json`.
- [ ] Test PASS, golden 0 lỗi. Commit.

### Task 5: Hết hạn mức / mất mạng ở `@aipso/llm`

**Files:** `packages/llm/src/claude-code.ts`, `errors.ts`, `packages/core/src/team/{llm-bridge.ts,types.ts,engine.ts}`, `packages/contracts/src/extension/team.ts` (pause `resumeAt?`, snapshot `pauseResumeAt`).

**Interfaces – Produces:**
- `parseResetAt(text: string, now: Date): Date | undefined`.
- `LlmUnavailableError.resumeAt?: Date`; `AiUnavailableError.resumeAt?: string` (ISO).
- Sự kiện `pause.resumeAt?`.

- [ ] Test:
  - "You've hit your 5-hour limit · resets 1:40pm" lúc 10:00 cho ra 13:40 hôm nay; lúc 14:00 cho ra 13:40 hôm sau.
  - "resets Mon 9am" ra thứ Hai gần nhất 09:00.
  - Mẫu lạ ra `undefined`.
  - "Can't reach the API server … ENOTFOUND" ra `LlmUnavailableError` "Mất kết nối mạng".
  - Engine: `AiUnavailableError` có `resumeAt` thì sự kiện pause mang `resumeAt`.
- [ ] Cài đặt, test PASS, commit.

### Task 6: Extension tự chạy tiếp

**Files:** `apps/extension/src/runner/auto-resume.ts` (mới), `extension.ts`, `webview/team-view.ts`, router (`run.cancelAutoResume`).

**Interfaces – Produces:**
- `class AutoResume { schedule(dir: string, at: Date): void; cancel(): void; readonly pending: { dir: string; at: Date } | null }`, tạo bằng `{ setTimeout, clearTimeout, now, resume: (dir) => void, activeDir: () => string | null, busy: () => boolean }`.

- [ ] Test (đồng hồ giả):
  - Tới giờ +60 giây thì gọi `resume(dir)`.
  - Đổi dự án thì không gọi.
  - `cancel` thì không gọi.
  - Đang chạy thì không gọi.
- [ ] Cài đặt:
  - `onDone` với `pauseReason 'ai'` và có `resumeAt` thì `schedule`.
  - M3 hiện "Tự chạy tiếp lúc HH:mm" kèm nút "Hủy tự chạy".
- [ ] Test PASS. Commit.

### Task 7: Hồ sơ Agent, tài liệu, kiểm tra cuối

- [ ] Sửa `profiles.ts`/`describe.ts` theo đội Agent mới, chạy `npm run agents:doc`.
- [ ] Chạy `lint`, `build:packages`, `typecheck`, `test:coverage`, `golden`, `package:ext`, `secret-scan`; chụp M1, M3 ở 1280 và 390 px; ghi `PROCESS.md`, `QUALITY_GATES.md`. Commit, push, mở PR.
