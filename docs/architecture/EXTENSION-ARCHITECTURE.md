# Kiến trúc tổng thể extension AIPSO

> Căn cứ: SRS AIPSO (mục 2.2, 2.5, 2.6, 6.1–6.3), `docs/superpowers/specs/2026-11-27-aipso-extension-design.md`, `docs/design/UI-AIPSO.md`.
> Kiểu dữ liệu nằm ở `packages/contracts/src/extension/`. Tài liệu này gọi đúng tên kiểu trong đó.

## 1. Thành phần

```
┌──────────────────────── VS Code 1.107+ / Antigravity 2.6+ (Windows 10/11) ────────────────────────┐
│                                                                                                    │
│  Thanh hoạt động ─► Khung bên aipso.sidebar (WebviewView): Dự án mới, menu màn, dự án gần đây,     │
│                     đội Agent đang làm, hạn mức, Kiểm tra môi trường, Bộ tri thức                  │
│                                                                                                    │
│  Tab chính dùng chung (WebviewPanel "main"): M0, M1, M2, M4, M5, M6, M7, M9, M10, M11              │
│  Tab riêng: M3 Đội Agent, M8 Dashboard                                                             │
│        ▲ ToWebview                         │ ToExtension (qua parseToExtension)                    │
│        │                                   ▼                                                       │
│  ┌──────────────── Extension host: apps/extension/dist/extension.cjs ────────────────┐            │
│  │ panels/ (PanelManager, SidebarProvider)   env/ (runDoctor)   store/ (AipsoStore)  │            │
│  │ guards (Workspace Trust)                  runner/ (điều khiển tiến trình con)     │            │
│  └───────────────┬───────────────────────────────┬──────────────────────┬────────────┘            │
│                  │ RunnerCommand ▼ ▲ RunnerMessage│                      │                         │
│        Tiến trình con runner (child_process.fork): Agent tổng, gọi LLM, Claude Code, ghép module  │
│                                                   │                      │                         │
│   <dự án>/.aipso/ (dữ liệu dự án)    globalStorage (chỉ mục dự án, cache LLM, bản sao .aipso/,     │
│                                      chỉ mục tra cứu gói skill thiết kế)    SecretStorage (API key)│
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
Website sinh ra mở bằng vscode.env.openExternal (trình duyệt mặc định), chỉ địa chỉ localhost/127.0.0.1.
```

Không có REST hay SSE. Webview và extension nói chuyện bằng `postMessage`; extension và runner nói chuyện bằng IPC. Mọi thông điệp đều kiểm bằng zod.

## 2. Luồng 4 bước và cổng

`PIPELINE_STEPS` = `analyze` → `design` → `scaffold` → `build`. Không có bước chọn cấp.

| Bước | `STEP_LABEL` | Agent | Cổng (`GateId`) | Điểm dừng |
|---|---|---|---|---|
| `analyze` | Phân tích yêu cầu | Trích xuất, Spec, Mô hình nghiệp vụ, Tiêu chí chấp nhận, Phản biện | G1 | Hỏi định hướng (M2a), duyệt chức năng (M2) |
| `design` | Kiến trúc và giao diện | Agent Kiến trúc, Agent thiết kế chuyên biệt, Agent UX/UI | G2a, G2 | Có điểm duyệt: chọn mẫu kiến trúc (M3d). Cả hai cách chạy: duyệt giao diện (M11), trừ khi bật "Tự dùng giao diện đề xuất" |
| `scaffold` | Dựng khung project | Scaffold, Validator, Agent sửa khung | G3 | Docker chưa chạy thì tạm dừng trước bước này (`canStartStep`) |
| `build` | Build đủ chức năng | Build (nền tảng, module, tích hợp) | G4 | Chỉ chạy khi người dùng bấm "Build đủ chức năng" hoặc bật tùy chọn ở M1 |

Mỗi lần chạy dừng ở khung project chạy được (G3). Trạng thái từng bước lưu trong `ProjectFile.steps` (`StepState`); `nextStep` cho biết chạy tiếp từ đâu.

## 3. Thông điệp

| Kiểu | Chiều | Loại (`type`) | Khi nào |
|---|---|---|---|
| `ToExtension` | webview → extension | `ready` | Webview tải xong, xin trạng thái |
| | | `navigate` | Bấm mục menu ở khung bên hoặc nút chuyển màn |
| | | `openExternal` | Bấm "Mở website"; chỉ nhận localhost/127.0.0.1 |
| | | `env.recheck` | Bấm "Kiểm tra lại" ở M9 |
| | | `run.demo` | Chạy thử đội Agent bằng Agent giả; bị chặn khi thư mục chưa được tin cậy |
| | | `run.pause`, `run.resume` | Tạm dừng; chạy tiếp (bị chặn khi thư mục chưa được tin cậy) |
| `ToWebview` | extension → webview | `state` | Sau `ready`, sau `navigate`, khi dự án đổi |
| | | `env.report` | Có kết quả `runDoctor` |
| | | `run.snapshot` | Trạng thái đội Agent (`TeamSnapshot`) sau mỗi sự kiện của runner |
| | | `error` | Lỗi cần hiện cho người dùng |
| `RunnerCommand` | extension → runner | `start` (`projectDir`, `untilStep`, `demo`), `pause` | Người dùng bắt đầu, chạy tiếp, tạm dừng |
| `RunnerMessage` | runner → extension | `event` (`TeamEvent`), `done`, `error` | Sự kiện tiến độ của Agent tổng (việc, cổng, phiếu, 429, tạm dừng), kết thúc |

Thông điệp sai kiểu: `parseToExtension` trả `null`, extension ghi vào OutputChannel `AIPSO` và bỏ qua, không ném lỗi.

## 3b. Agent tổng (bộ chạy đội Agent)

- Logic thuần ở `packages/core/src/team/` (export `@aipso/core/team`): `validatePlan`, `criticalOrder`, `runTeam`, `demoTasks`. Mỗi việc (`TeamTask`) là một Agent làm ra đúng một artifact `{ meta, data }` có mã băm đầu vào; checkpoint bỏ qua việc khi đầu vào không đổi; cổng sau mỗi Agent; làm lại theo nấc FR-43; phiếu (`Ticket`, `.aipso/issues/`) chuyển cho Agent sở hữu sửa tại nguồn; 429 thì chờ và giảm song song. Không có ngân sách mặc định.
- Cách từng Agent hoạt động: `docs/agents/` (sinh từ `packages/core/src/team/profiles.ts` bằng `npm run agents:doc`; test báo lỗi khi lệch code).
- Extension: `runner/host.ts` (`RunnerHost`) fork `dist/runner.cjs` (`runner/child-main.ts` → `startRun`), gộp `TeamEvent` thành `TeamSnapshot` bằng `reduceTeam` rồi gửi M3. Tiến trình con giữ `run.lock`, ghi `runs/<id>/run.json`, `steps.jsonl`, `project.json`.
- Lệnh "AIPSO: Chạy thử đội Agent (Agent giả)" chạy trên dự án trong globalStorage (`demo-project/`), không ghi vào workspace.
- Đội Agent thật, bản POC (S2-05): `packages/core/src/team/agents/` – `aipsoTasks()` gồm propose, confirm (M2), spec, domain, accept (AI qua `llmTask`), critic (chấm 29148 bằng code, cổng G1, phiếu sửa tại nguồn), arch (chọn mẫu và chia module bằng code, ADR), design (Agent dữ liệu và giao diện của bộ khung qua cầu nối của Agent tổng), approve-design (điểm duyệt), scaffold (bộ sinh khung tất định, ghi khi Validator 0 lỗi). Kiểu dữ liệu ở `packages/contracts/src/extension/artifacts.ts`. Agent tổng có `AwaitUserError` (tạm dừng lý do `review` kèm màn cần mở). Tiến trình con đọc `.aipso/input/` ở `runner/team-input.ts` và ghi khung bằng `fsScaffoldWriter` (không ra ngoài thư mục, không ghi đè file người dùng). Extension: `projects/view.ts` (dữ liệu M2, M3, M4; lưu M2; duyệt thiết kế), webview `m2-view.ts`, `result-view.ts`. `stack-packs/` chép vào `dist/stack-packs` và đóng gói kèm `.vsix`. Thiết kế: `docs/superpowers/specs/2026-12-04-poc-doi-agent-that-design.md`.
- Khung Agent dùng AI (S2-04): `llmTask()` ở `packages/core/src/team/llm-task.ts`. Người làm Agent chỉ viết `system`, `promptVersion`, `schema`, `pick`; khung bọc đầu vào trong `<du_lieu>` (thoát `<`), đưa JSON Schema vào system prompt, sai định dạng gọi lại tối đa 3 lần (NFR-05), lỗi cổng và phiếu vào `<phan_hoi>`, nấc làm lại thêm gợi ý.
- Dự án và hạn mức (S2-04): `projects/registry.ts` (chỉ mục `globalStorage/projects.json`, tóm tắt M0), `projects/create.ts` (M1 tạo `.aipso/`), `projects/backup.ts` (sao lưu sau mỗi lần chạy, khôi phục), `usage/usage.ts` (tổng hợp `calls.jsonl` cho M7, hạn mức). Webview: `projects-view.ts`, `new-project-view.ts`, `usage-view.ts`.
- Cầu nối AI (S2-03): bảng năng lực `LLM_MODELS`, gói nhanh `MODEL_PRESETS`, `checkModels`, `strongerModel` ở `packages/contracts/src/extension/models.ts`; `createTeamLlm` ở `packages/core/src/team/llm-bridge.ts` (model theo Agent và nấc làm lại, cache theo mã băm, đổi lỗi AI thành `RateLimitError` / `AiUnavailableError`). Extension đọc Settings + SecretStorage ở `ai-config.ts`, gửi `AiRunConfig` qua IPC (key không ghi file); tiến trình con tạo provider ở `runner/ai.ts`, cache ở `globalStorage/llm-cache`, mỗi lời gọi một dòng `runs/<id>/calls.jsonl`. AI không dùng được thì Agent tổng tạm dừng lý do `ai` kèm lời nhắn.

## 4. Thư mục `.aipso/`

| Đường dẫn (`STORE_PATHS`) | Nội dung | Schema | Lên git |
|---|---|---|---|
| `project.json` | id, đề tài, trạng thái 4 bước, phiên bản AIPSO, `schemaVersion` | `ProjectFile` | Có |
| `input/features.json` | Chức năng đã duyệt | `FeatureList` | Có |
| `input/answers.json` | Câu trả lời, khóa stack | `Answers` | Có |
| `input/topic.json`, `input/sources/` | Đề tài, tài liệu yêu cầu dạng văn bản | thêm khi làm đội Agent | Có |
| `spec/` | extracted.json, spec.md, nfr.json, roadmap.json, domain.json, acceptance/, screens.md, stories/, trace.json | thêm khi làm đội Agent | Có |
| `design/` | architecture.json, blueprint/v&lt;n&gt;.json, contract.json, decisions/ADR-&lt;n&gt;.md, ui/ | thêm khi làm đội Agent | Có |
| `modules/<tên>/module.json` | Vùng sở hữu, dependsOn, trạng thái design và build | `ModuleFile` | Có |
| `issues/<id>.json` | Phiếu lỗi chéo module | `IssueTicket` | Có |
| `requests/` | Yêu cầu đổi file chung | thêm khi làm bộ chạy | Có |
| `runs/<id>/run.json` | Một lần chạy | `RunFile` | Có |
| `runs/<id>/steps.jsonl` | Kết quả từng bước, từng cổng | `StepRecord` (mỗi dòng) | Có |
| `runs/<id>/events.jsonl` | Sự kiện chi tiết | `RunEvent` (mỗi dòng) | Không |
| `runs/<id>/report.json` | Báo cáo checklist | thêm khi làm Validator | Có |
| `metrics/summary.json` | Chỉ số cho Dashboard | `MetricsSummary` | Có |
| `tmp/`, `run.lock` | File tạm, khóa lần chạy | – | Không |

`STORE_GITIGNORE` ghi vào `.aipso/.gitignore`. Ghi an toàn: ghi file tạm trong `tmp/` rồi đổi tên; `*.jsonl` chỉ ghi thêm; mỗi dự án một `run.lock`; đọc file nào cũng kiểm zod. Không có bí mật trong `.aipso/`.

## 5. Ranh giới thư mục và người phụ trách

| Thư mục | Nội dung | Phụ trách |
|---|---|---|
| `apps/extension/src/panels` | Khung bên, tab chính, tab riêng M3/M8 | TV08 |
| `apps/extension/src/webview` (sau là `webview-ui`) | Giao diện webview | TV08 |
| `apps/extension/src/store` | Lớp lưu trữ `.aipso/` | TV09 |
| `apps/extension/src/env` | Kiểm tra môi trường, cài giúp | TV07 |
| `apps/extension/src/runner` | Bộ chạy pipeline ở tiến trình con | TV01 |
| `packages/contracts` | Kiểu dữ liệu chung | Nhóm trưởng (TV01) duyệt mọi thay đổi |

Chiều phụ thuộc: `apps/extension → packages/contracts, packages/core, packages/blueprint, packages/llm`. Extension không phụ thuộc `packages/db` hay `apps/*`. Logic không cần VS Code API viết thành hàm thuần để test bằng vitest.

## 6. Quy tắc đổi contract

1. Đổi schema của file trong `.aipso/` thì tăng `STORE_SCHEMA_VERSION` và viết hàm chuyển dữ liệu từ bản cũ; dự án cũ mở lên phải chạy được.
2. Thêm loại thông điệp thì thêm vào union tương ứng và viết test cho `parseToExtension`.
3. Pull Request đổi `packages/contracts` do nhóm trưởng duyệt.
