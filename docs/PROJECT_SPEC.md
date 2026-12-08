# PROJECT SPEC — AI-Driven Project Scaffolding from Software Requirements

> **Tên đề tài (EN):** AI-Driven Project Scaffolding from Software Requirements — a Multi-Agent Platform for AI Coding Agents.
> **Tên đề tài (VI):** Nền tảng đa tác tử AI dựng khung dự án phần mềm từ yêu cầu người dùng: phân tích yêu cầu, xây dựng ngữ cảnh đầy đủ và ghép thành một prompt duy nhất để AI Coding Agent hoàn thiện website.
> **Tên sản phẩm:** AIPSO — AI Project Context Orchestrator.
> **Phiên bản tài liệu:** 2.0 (23/11/2026) — thay bản ScaffoldAI 1.0. Mô tả đúng hệ thống đang chạy.
> **Lưu ý 27/11/2026:** tài liệu này mô tả bản web (giai đoạn 1–2). Từ 27/11 AIPSO chuyển sang **extension VS Code / Antigravity**: phạm vi, use case, yêu cầu và dữ liệu theo `docs/SRS-AIPSO.docx` và `docs/superpowers/specs/2026-11-27-aipso-extension-design.md`. Các phần về Blueprint, Stack Pack, renderer, Validator, prompt Agent vẫn đúng. Các phần về API NestJS, worker BullMQ, Postgres/Redis của AIPSO và danh mục S2–S6 chỉ còn là hướng phát triển.
> **Đối tượng đọc:** người phát triển và Claude Code (toàn bộ); hội đồng đồ án (Phần 1, 20, Phụ lục C).

---

## 0. Cách dùng tài liệu này

1. File nằm ở `docs/PROJECT_SPEC.md`. `CLAUDE.md` ở gốc repo là bản tóm tắt để làm việc hằng ngày.
2. **Spec là nguồn sự thật cho hành vi**. Khi code và spec mâu thuẫn → sửa spec trước (ghi quyết định ở Phần 23 hoặc `docs/adr/`), rồi mới sửa code. **Không** dùng spec để thay đổi kiến trúc đã chốt (TypeScript, gói ngữ cảnh + Coding Agent) nếu chưa có ADR.
3. Mọi mã (`FR-x.y`, `NFR-xx`, `UC-xx`, `R-…`, `M-x`) dùng để tham chiếu trong commit, test và luận văn.

---

## 1. Tổng quan

### 1.1 Bài toán
Dùng AI Coding Agent (Claude Code, Cursor, Codex) để làm một website hoàn chỉnh hiện tốn nhiều thời gian và token vì:
1. Phải giải thích lại yêu cầu, stack, cấu trúc nhiều lần; agent hiểu không thống nhất giữa các phiên.
2. Agent hỏi lại hoặc dừng giữa chừng khi yêu cầu mơ hồ.
3. Agent viết theo phiên bản thư viện cũ → build lỗi, xung đột.
4. Không có thước đo khách quan "web đã xong chưa"; không đo được cách làm nào hiệu quả hơn.
5. Công cụ scaffold (create-vite, Spring Initializr) chỉ sinh khung chung, không hiểu nghiệp vụ.

### 1.2 Giải pháp
Người dùng nhập **tên đề tài + chọn stack (1 lần, khóa lại) + danh sách chức năng**. Hệ đa tác tử:
1. Phân tích yêu cầu → R01..Rn, hỏi lại vài điểm quan trọng (có đáp án mặc định).
2. Thiết kế dữ liệu, API, giao diện, bộ test nghiệm thu → **Blueprint** trung lập.
3. **Dựng khung đầy đủ** (không LLM, tất định): tài liệu `.md` (yêu cầu, kiến trúc, DB, API, FE, thiết kế, test, task), code khung FE/BE/DB chạy được, rules, skills, test nghiệm thu, script cài đặt.
4. **Ghép tất cả thành 1 prompt** (`PROMPT.md` + `docs/TASKS.md`) khớp 100% bộ file.
5. Người dùng mở gói bằng Claude Code, gõ **1 prompt** → agent làm hết task (2 làn song song) đến khi test nghiệm thu pass → website hoàn chỉnh, **không hỏi lại, không dừng giữa chừng**.
6. Đo thời gian, token, % test pass, số lần can thiệp → Dashboard.

### 1.3 Nguyên tắc thiết kế (bắt buộc)
| # | Nguyên tắc | Ý nghĩa |
|---|---|---|
| P1 | **Blueprint-first** | Mọi Agent đọc/ghi **Blueprint** (zod schema). Mọi file sinh ra đi từ Blueprint, không từ văn bản tự do. |
| P2 | **Tất định nơi có thể, LLM nơi cần** | Cấu trúc, phiên bản, lệnh, cấu hình, code khung, test, prompt: sinh bằng Stack Pack + template (không LLM). LLM chỉ phân tích yêu cầu và thiết kế nội dung nghiệp vụ. |
| P3 | **Structured output** | Mọi lời gọi LLM trả JSON được validate bằng zod; sai → sửa có giới hạn. |
| P4 | **Định nghĩa "xong" bằng test** | Bộ acceptance test sinh **trước** code là Definition of Done; Coding Agent không được sửa test (checksum `.lock`). |
| P5 | **Zero-question** | Hỏi ở AIPSO (câu hỏi làm rõ có mặc định), không hỏi ở Coding Agent: thông báo nguyên văn, testid, seed, bảng mặc định đều có sẵn. |
| P6 | **Khóa stack** | Stack chọn 1 lần; đổi yêu cầu = sinh lại toàn bộ gói; muốn stack khác = dự án mới. Chỉ 6 tổ hợp đã kiểm chứng. |
| P7 | **Giới hạn tự chủ** | Tự sửa tối đa 2 vòng; ngân sách token mỗi run; Coding Agent có quyền lệnh được cấp sẵn, bị chặn lệnh nguy hiểm. |
| P8 | **Mọi thứ có phiên bản & đo được** | Blueprint snapshot bất biến theo run; mỗi lời gọi LLM ghi model, prompt version, token, thời gian; mỗi lần build ghi báo cáo chỉ số. |

### 1.4 Phạm vi v1 (giai đoạn 1 — đã làm)
- Đầu vào tiếng Việt; tối đa 60 chức năng mỗi đề.
- Stack đích: **S1 React · NestJS · Prisma · PostgreSQL**. Phiên bản thư viện do Stack Pack chốt và hiển thị cho người dùng xác nhận (người dùng không tự chọn từng phiên bản — xem R-VER).
- Loại ứng dụng: web nghiệp vụ (bán hàng, đặt lịch, quản lý, LMS đơn giản…), có khung admin và phân quyền.
- Xuất gói ZIP cho **Claude Code** (settings, subagents, skills, hooks).
- Dashboard đo 2 chặng (AIPSO sinh gói, Claude Code build).

### 1.5 Ngoài phạm vi v1 (hướng phát triển)
- Stack S2–S6 (Spring Boot + MySQL, ASP.NET Core, Vue) — kiến trúc đã hỗ trợ qua Stack Pack.
- AIPSO tự chạy Coding Agent trong sandbox để benchmark tự động.
- Change Request (sửa một phần gói) — v1 sinh lại toàn bộ.
- Adapter Cursor / Codex; GitHub sync; tài khoản nhiều người dùng.

---

## 2. Thuật ngữ
| Thuật ngữ | Định nghĩa |
|---|---|
| **Blueprint** | JSON (zod) mô tả đầy đủ dự án đích: yêu cầu, vai trò, entity, seed, module, endpoint, trang, testid, test nghiệm thu, stack đã khóa. Hợp đồng giữa các Agent. |
| **Gói ngữ cảnh (package)** | ZIP sinh ra: code khung + tài liệu + rules + skills + test + PROMPT.md. |
| **Stack Pack** | Gói tất định cho một tổ hợp stack: phiên bản chốt, quyền Claude Code, mẫu cú pháp cấm, lưu ý phiên bản, lệnh chuẩn, file template, bộ sinh code khung. |
| **Run** | Một lần chạy job `analyze` hoặc `generate`. |
| **Acceptance test** | Test Playwright (API, e2e, bảo mật) sinh từ Blueprint, khóa bằng `.lock`. |
| **Làn (lane)** | Nhóm task chạy song song trong gói: `main`, `backend`, `frontend`. |
| **Build report** | Báo cáo chỉ số sau khi Claude Code build, gửi về Dashboard. |

---

## 3. Tác nhân & Use cases

### 3.1 Actors
- **User**: tạo dự án, trả lời câu hỏi làm rõ, khóa stack, tải gói, xem Dashboard, tải báo cáo build.
- **Coding Agent** (Claude Code): người dùng gói — đọc PROMPT.md, làm task, chạy test.
- **System**: LLM Provider (Anthropic/OpenAI/Mock), PostgreSQL, Redis.

### 3.2 Use cases
| UC | Tên |
|---|---|
| UC-01 | Tạo dự án: tên, mô tả, FE, BE, chức năng, phong cách giao diện |
| UC-02 | Xem phân tích yêu cầu, trả lời câu hỏi làm rõ |
| UC-03 | Xác nhận khóa stack và sinh gói |
| UC-04 | Theo dõi tiến độ sinh gói realtime (SSE), xem trace từng Agent |
| UC-05 | Duyệt cây file, xem nội dung, tải ZIP |
| UC-06 | Cài môi trường bằng 1 lệnh và build web bằng 1 prompt (ngoài AIPSO, trong gói) |
| UC-07 | Gửi / tải lên báo cáo build |
| UC-08 | Xem Dashboard: so sánh thời gian, token, chi phí, chất lượng |

### 3.3 User stories trọng yếu
**US-01 (UC-01/02):** Given đề tài + ≥ 1 chức năng, When bấm "Phân tích yêu cầu", Then hiển thị yêu cầu R01..Rn (mức ưu tiên, mô tả), module, và ≤ 10 câu hỏi làm rõ, mỗi câu 2–4 lựa chọn + mặc định.

**US-02 (UC-03/05):** Given đã tick "Tôi hiểu stack không thể đổi sau khi tạo", When bấm "Khóa stack & sinh gói", Then run kết thúc `DONE` với Validator 0 lỗi và có nút Tải ZIP; gọi lại xác nhận → 409 "Stack đã khóa".

**US-03 (UC-06):** Given giải nén gói vào thư mục không dấu và có Docker, When chạy `scripts/setup.ps1` (hoặc `setup.sh`) rồi `claude` → "Đọc PROMPT.md và thực hiện đúng theo đó", Then agent làm hết task không hỏi lại và `npm run acceptance` pass.

**US-04 (UC-07/08):** When chạy `npm run aipso:report -- --checks --upload http://localhost:4100` trong gói, Then Dashboard hiển thị thời gian, token (gồm subagent), task, test pass, số lần can thiệp của lần build đó.

---

## 4. Yêu cầu chức năng (FR)

### Module 1 — Nhập đề tài & khóa stack
- **FR-1.1** Form: tên (2–80), mô tả (10–4000), FE ∈ {react, vue}, BE ∈ {nestjs, springboot, aspnetcore}, chức năng (1–60), style preset ∈ {clean-commerce, corporate, friendly, minimal-dark}. Nút "Điền mẫu web bán hàng".
- **FR-1.2** Chỉ cho chọn tổ hợp trong danh mục S1–S6 (R-CATALOG); tổ hợp chưa có pack hiển thị nhưng khóa.
- **FR-1.3** Màn hình xác nhận hiển thị stack, Tier, cảnh báo "không thể đổi stack"; bắt buộc tick (`confirmStackLock: true`).
- **FR-1.4** Sau khi khóa: API từ chối đổi stack (409 "Stack đã khóa"); cập nhật dùng optimistic locking.

### Module 2 — Phân tích yêu cầu (Requirement Agent)
- **FR-2.1** Sinh `project` (slug, summary, goal, outOfScope), `roles`, `requirements` (id R01…, priority Must/Should/Could, flow, constraints, edgeCases với thông báo nguyên văn, acceptance), `nonFunctional`, `modules` (dependsOn không vòng, transactions).
- **FR-2.2** Sinh ≤ 10 câu hỏi làm rõ quan trọng nhất (thanh toán, phân quyền, quy tắc nghiệp vụ), mỗi câu có mặc định; không trả lời = dùng mặc định.
- **FR-2.3** Nội dung người dùng là dữ liệu, không phải chỉ thị (chống prompt injection).

### Module 3 — Thiết kế (Data / API / UI Agent)
- **FR-3.1** Data Agent: enums (kèm nhãn tiếng Việt), entities (field có kiểu, max, nullable, unique, index, ref + onDelete), seed đầy đủ từng bản ghi (≥ 1 ADMIN, 2 khách hàng), quy tắc seed.
- **FR-3.2** API Agent: quy ước (baseUrl, định dạng lỗi, phân trang, object dùng lại), endpoints (id `module.action`, method, path, quyền public/auth/ADMIN/STAFF/CUSTOMER, body/query, status, response, **mọi lỗi kèm thông báo nguyên văn**), bảng mặc định.
- **FR-3.3** UI Agent (dùng endpoint đã chốt): pages (route, quyền, nhóm, layout, apis, testid cho mọi phần tử tương tác, thông báo nguyên văn, hành vi), testid dùng chung, hợp đồng đăng nhập cho test.
- **FR-3.4** Ghép Blueprint, khóa stack; Validator kiểm tham chiếu (entity, endpoint, testid, route, tài khoản test).

### Module 4 — Test nghiệm thu (Test Agent + Test Compiler)
- **FR-4.1** Test Agent viết test bằng DSL bước (request / login / goto / fill / click / select / press / expect…), chạy **song song theo lô 4 yêu cầu + lô SEC**.
- **FR-4.2** Mỗi yêu cầu ≥ 1 test happy + ≥ 1 negative; mỗi edge case 1 test; mỗi endpoint được gọi ≥ 1 lần; dữ liệu kỳ vọng khớp seed.
- **FR-4.3** Lỗi phủ test → tự sửa tối đa 2 vòng, chỉ làm lại lô có lỗi.
- **FR-4.4** Test Compiler (không LLM) → `acceptance/{api,e2e,security}/*.spec.ts`, helpers, `playwright.config.ts`, `.lock` (sha256 từng file); `global-setup` kiểm checksum, sai → dừng với "TAMPERED".
- **FR-4.5** Cô lập dữ liệu: reset DB đầu mỗi file (`db:reseed`), test chạy tuần tự trong file, khách hàng mới tự đăng ký cho test thay đổi dữ liệu.

### Module 5 — Dựng gói (Stack Pack + Renderer + Scaffold + Prompt Assembly)
- **FR-5.1** Stack Composer ghép Layer Pack (core, fe-react, be-nestjs, db-postgres-prisma) + combo pack theo danh mục.
- **FR-5.2** Renderer sinh tài liệu: `README, CLAUDE, PROCESS, DECISIONS, docs/{REQUIREMENTS, ARCHITECTURE, STRUCTURE, STACK, DATABASE, API, FRONTEND, DESIGN, TESTING, TASKS}`, `rules/*`, skills có "Lưu ý phiên bản" đúng/sai.
- **FR-5.3** **Code khung tất định**: `frontend/` (package.json đúng phiên bản, Vite/ESLint/TS config, main, router đủ route + trang rỗng lazy, lib api/format/query/env, Guard, CSS token thiết kế) và `backend/` (package.json, Nest/TS/ESLint config, `prisma.config.ts`, `schema.prisma` sinh từ entity, `seed-data.ts`, `main.ts` với prefix/CORS/validation/filter lỗi, PrismaService, health). Phải qua: install → lint → typecheck → build → test → health.
- **FR-5.4** File dự án: root `package.json` (lệnh chuẩn đa nền tảng, overrides vá lỗ hổng), docker-compose (image tag cố định), `.env.example`, `.nvmrc`, `.gitattributes`, `.editorconfig`, `.devcontainer/`, `.claude/settings.json` (quyền + hook), forbidden-patterns.
- **FR-5.5** Prompt Assembler: task sắp theo phụ thuộc, có **làn** (main/backend/frontend), mỗi task có: phụ thuộc · yêu cầu · đọc gì (anchor) · skill · đạt khi · lệnh kiểm tra. Nhóm trang > 4 tách task ≤ 3 trang. `PROMPT.md` ngắn (dạng bản đồ, ~800 token): chuẩn bị, đọc gì, chạy 2 làn subagent, quy tắc tự chủ, Definition of Done.
- **FR-5.6** Validator: tham chiếu file/anchor, phủ yêu cầu ↔ test ↔ task, từ mơ hồ, mẫu cú pháp cấm, secret. Có lỗi → không đóng gói.
- **FR-5.7** Xuất tất định: LF, key JSON sắp xếp, `.ps1` có UTF-8 BOM, zip mtime cố định, giữ quyền thực thi script.

### Module 6 — Hỗ trợ cài đặt & build (trong gói)
- **FR-6.1** `scripts/setup.ps1` (PowerShell 5.1+) / `setup.sh`: Node đúng major (MSI chính thức / nvm), Git + commit baseline, Claude Code native (gỡ bản npm, PATH, junction không dấu), Docker (tìm cả bản cài cho người dùng), `.env`, `npm install`, Chromium, bật DB, doctor.
- **FR-6.2** `npm run doctor -- --fix`: tự sửa phần an toàn, in đúng lệnh theo hệ điều hành cho phần còn lại.
- **FR-6.3** Dev Container: image Node cố định + Postgres chung mạng.
- **FR-6.4** Subagent `backend-dev`, `frontend-dev` với ranh giới: chỉ sửa thư mục của mình, không npm install, không commit, báo cáo theo mẫu.
- **FR-6.5** Hook Claude Code ghi mốc thời gian + đường dẫn transcript (không lưu nội dung prompt); `npm run aipso:report` tạo `.aipso/build-report.json`, `--checks` chạy lint/typecheck/build/test, `--upload` gửi về AIPSO.

### Module 7 — Dashboard chỉ số
- **FR-7.1** Chặng sinh gói: số lần sinh, % thành công, thời gian TB, token TB/tổng, cache hit, validator sạch, chi phí ước tính (theo `LLM_PRICES`).
- **FR-7.2** Theo Agent: số lượt, thời gian TB, token vào/ra, cache, số lần thử TB, lỗi.
- **FR-7.3** Chặng build: thời gian tổng / làm việc thực, token vào/ra/cache (agent chính + từng subagent + theo model), công cụ, task, phút/task, test pass + id fail, can thiệp (nhắn thêm + agent hỏi), kiểm tra, commit, dòng code, chi phí.
- **FR-7.4** KPI tổng hợp: zero-question rate, % test pass TB, phút/chức năng, token/chức năng; biểu đồ theo lần chạy và theo ngày.
- **FR-7.5** Trang dự án: tải `.aipso/build-report.json` lên (validate schema).

### Module 8 — Quản lý dự án & run
- **FR-8.1** Danh sách dự án (trạng thái, stack, ngày tạo).
- **FR-8.2** Mỗi lần sinh lưu Blueprint snapshot (phiên bản tăng dần) + thư mục `runs/<runId>/` bất biến.
- **FR-8.3** Xem cây file, nội dung file (chặn path traversal), tải ZIP (stream).
- **FR-8.4** SSE tiến độ có heartbeat 15s, nối lại bằng `Last-Event-ID`; sự kiện lưu DB.

---

## 5. Yêu cầu phi chức năng (NFR)
| ID | Nhóm | Yêu cầu đo được |
|---|---|---|
| NFR-01 | Hiệu năng sinh | Sinh gói (không tính LLM) ≤ 2 giây cho 41 chức năng; Validator ≤ 1 giây. |
| NFR-02 | Chất lượng gói | Golden (mẫu 41 chức năng): Validator 0 lỗi 0 cảnh báo; code khung qua install/lint/typecheck/build/test. |
| NFR-03 | Hiệu quả build | Mục tiêu: acceptance pass ≥ 90%, task xong 100%, 0 lần can thiệp trên đề ≤ 41 chức năng. |
| NFR-04 | Tái lập | Cùng Blueprint + cùng pack → gói giống từng byte. Lưu model, prompt version, tham số mỗi lời gọi. |
| NFR-05 | Chi phí | Ngân sách token mặc định 800.000 / run sinh; vượt → `BUDGET_EXCEEDED`. Cache LLM theo hash(model + prompt version + input). |
| NFR-06 | Bảo mật | Secret chỉ qua env; `.env` không commit; Claude Code bị chặn `git push`, `rm -rf`, đọc `.env`, sửa test/tài liệu đặc tả; `npm audit` gói sinh ra không high/critical. |
| NFR-07 | Đa nền tảng | Gói chạy trên Windows (PowerShell 5.1, thư mục người dùng có dấu), macOS, Linux, Dev Container. |
| NFR-08 | Bảo trì | Unit test cho blueprint, llm, core, api; golden test mỗi thay đổi pack; typecheck toàn repo. |
| NFR-09 | Khả mở | Thêm stack = thêm Layer/Combo Pack + scaffold, không sửa core. Thêm provider LLM = implement `LlmProvider`. |
| NFR-10 | Ngôn ngữ | Giao diện và tài liệu tiếng Việt; tên kỹ thuật tiếng Anh. |

---

## 6. Kiến trúc

### 6.1 Sơ đồ
```mermaid
flowchart LR
  U[Trình duyệt] --> WEB[apps/web<br/>React + Vite :5173]
  WEB -->|REST + SSE /api| API[apps/api<br/>NestJS :4100]
  API --> PG[(PostgreSQL 16<br/>:5433)]
  API -->|enqueue| RD[(Redis 7<br/>BullMQ)]
  RD --> WK[apps/worker<br/>BullMQ]
  WK --> CORE[packages/core<br/>agents · pipeline · generate]
  CORE --> LLM[Anthropic / OpenAI / Mock]
  CORE --> SP[stack-packs/]
  WK --> PG
  WK --> FS[(runs/&lt;runId&gt;/ + ZIP)]
  ZIP[Gói ZIP] --> CC[Claude Code<br/>máy người dùng]
  CC -->|aipso:report --upload| API
```

### 6.2 Công nghệ & lý do
| Thành phần | Công nghệ | Lý do |
|---|---|---|
| Ngôn ngữ | **TypeScript toàn bộ** (npm workspaces) | Một ngôn ngữ, dùng chung schema zod giữa web/api/worker/core |
| Web | React 19 + Vite 8 + Tailwind 4 + TanStack Query + react-router 7 | SPA cho công cụ nội bộ, không cần SSR |
| API | NestJS 11 (CJS) | Modular, DI, chung ngôn ngữ |
| Hàng đợi | BullMQ + Redis | Job dài (gọi LLM), retry, idempotent |
| DB | PostgreSQL 16 + Drizzle 0.45 | Nhẹ, migration SQL thuần, không cần engine tải ngoài |
| Schema | zod 4 (locale vi) | Validate Blueprint, contract API, output LLM |
| Template | eta 4 (autoEscape tắt) | Sinh Markdown/code không escape HTML |
| Zip | yazl 3 | Tất định, stream |
| LLM | Adapter Anthropic (streaming) / OpenAI / Mock | So sánh nhà cung cấp, chạy mẫu không cần key |
| Test | vitest 5 (AIPSO); Jest + Playwright (gói) | |

**ADR-01:** AIPSO **không viết code nghiệp vụ** mà chuẩn bị ngữ cảnh cho Coding Agent → tận dụng năng lực Coding Agent hiện đại, AIPSO tập trung vào tính nhất quán, tất định, đo được.
**ADR-02:** Blueprint-first + Stack Pack tất định → giảm ảo giác, tái lập được, gói build được.
**ADR-03:** Khóa stack + 6 tổ hợp cố định → không có lỗi chuyển đổi stack hay tổ hợp lạ.
**ADR-04:** Toàn TypeScript, worker cùng ngôn ngữ (không Python/LangGraph) → một chuỗi công cụ, phù hợp 1 người làm.
**ADR-05:** Drizzle thay Prisma cho AIPSO → không phụ thuộc engine tải ngoài khi build/CI.

---

## 7. Cấu trúc repository
```text
aipso-app/
├── CLAUDE.md · README.md · docs/PROJECT_SPEC.md
├── docker-compose.yml           # Postgres :5433, Redis :6379
├── .env.example                 # LLM_PROVIDER, LLM_MODEL, keys, LLM_TOKEN_BUDGET, LLM_PRICES
├── examples/cafe-20.json        # đầu vào mẫu cho LLM thật
├── apps/
│   ├── api/src/   projects/ · runs/ · metrics/ · common/ (ZodPipe, filter lỗi) · config.ts
│   ├── worker/src/main.ts       # job analyze / generate, agent_steps, run_events
│   └── web/src/   pages/ (Projects, NewProject, Project, Dashboard) · components/ (RunView, BuildReportsCard, charts, ui) · lib/
├── packages/
│   ├── blueprint/  schema.ts · partials.ts · catalog.ts · assemble.ts · fixtures/ecommerce/ (analysis, data, interface, tests, ext, index)
│   ├── contracts/  DTO web ↔ api
│   ├── llm/        providers · structured() · cache · TokenMeter
│   ├── db/         schema.ts · migrate.ts · drizzle/
│   └── core/       agents.ts · pipeline.ts · orchestrator.ts · generate.ts · validate.ts · package.ts · cli.ts
│                   render/ · scaffold/s1.ts · tests/ (compiler, runtime) · assemble/ (tasks, prompt)
└── stack-packs/    core · fe-react · be-nestjs · db-postgres-prisma · combos/react-nestjs-postgres
```

---

## 8. Luồng xử lý

### 8.1 Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant W as Web
  participant A as API
  participant Q as BullMQ
  participant K as Worker
  participant L as LLM
  U->>W: Nhập đề tài, stack, chức năng
  W->>A: POST /api/projects
  A->>Q: job analyze
  K->>L: Requirement Agent
  K->>A: status ANALYZED (DB)
  U->>W: Trả lời câu hỏi, tick khóa stack
  W->>A: POST /api/projects/:id/confirm
  A->>Q: job generate
  K->>L: Data → API → UI → Test (song song theo lô)
  K->>K: Blueprint → tự sửa test ≤ 2 vòng → sinh gói tất định → Validator
  K->>A: run DONE + ZIP
  W->>A: GET /api/runs/:id/events (SSE)
  U->>W: Tải ZIP
  Note over U: setup.ps1 → claude → "Đọc PROMPT.md…"
  U->>A: aipso:report --upload
```

### 8.2 Trạng thái
- **Project:** `ANALYZING → ANALYZED → GENERATING → READY`; lỗi ở bất kỳ bước → `FAILED`.
- **Run:** `QUEUED → RUNNING → DONE | FAILED | BUDGET_EXCEEDED`.
- Job idempotent (jobId tất định), `lockDuration` 10 phút, ghi trạng thái chỉ ở worker (API chỉ tạo `QUEUED`).

### 8.3 Luồng trong gói (Claude Code)
1. Làn main: T01 cài & kiểm khung → T02 migration → T03 seed.
2. Song song trong cùng một lượt: subagent `backend-dev` (làn backend) + `frontend-dev` (làn frontend, code theo docs/API.md, chỉ typecheck/build).
3. Làn main: tick task, chép giả định vào DECISIONS.md, commit theo làn → task Tích hợp (e2e theo nhóm trang) → Nghiệm thu cuối → `npm run aipso:report`.

---

## 9. Hệ đa tác tử
| Agent | Đầu vào | Đầu ra (zod) | Prompt |
|---|---|---|---|
| Requirement | ProjectInput | RequirementAnalysis | `requirement.v2` |
| Data | input + yêu cầu + module + answers | DataDesign | `data.v2` |
| API | + entity + seed | InterfaceApi (defaults, api, endpoints) | `interface-api.v2` |
| UI | + endpoint đã chốt | InterfaceUi (ui, pages, auth) | `interface-ui.v2` |
| Test (mỗi lô) | yêu cầu của lô + endpoint/trang liên quan + seed | TestPlan | `test.v2` |

**Quy tắc gọi LLM (R-LLM):** model ID chính xác; prompt có phiên bản (đổi prompt = tăng `vN`); temperature 0.2; JSON validate zod, sai → gửi lỗi, tối đa 3 lần; output bị cắt (`max_tokens`) → dừng ngay; Anthropic dùng streaming; cache theo hash; ngân sách token; input người dùng bọc là dữ liệu. Orchestrator chạy DAG: data → interface → test (lô song song).

---

## 10. Blueprint
Tóm tắt (đầy đủ ở `packages/blueprint/src/schema.ts`):
```text
Blueprint { schemaVersion: 1, project, stack {frontend, backend, packId, packVersion, locked}, design {preset},
  clarifications[], roles[], requirements[R01..], nonFunctional[], defaults{}, enums[], entities[], seed {accounts, records, rules},
  modules[], api {baseUrl, errorFormat, pagination, objects}, endpoints[], ui {testids, rules, formats}, pages[], auth {…actors}, tests[] }
```
- Kiểu field: id, string(max), text, int, money (VND nguyên), bool, datetime, enum, ref(onDelete).
- Quyền endpoint: `public | auth | ADMIN | STAFF (= ADMIN hoặc STAFF) | CUSTOMER`. Quyền trang thêm `guest`.
- Test DSL actor: `none | admin | staff | customer | customer2 | new | invalid`.
- Validator kiểm: tham chiếu entity/endpoint/testid/route; tài khoản test có trong seed; mỗi yêu cầu có test happy + negative; mỗi endpoint có test.

---

## 11. Gói đầu ra (S1)

### 11.1 Phiên bản chốt (R-VER)
| Lớp | Thư viện |
|---|---|
| Frontend | react 19.2.8 · vite 8.3.8 · tailwindcss 4.3.3 · @tanstack/react-query 5.101.4 · react-router 7.18.6 · axios 1.21.1 · react-hook-form 7.85.0 · zod 4.6.7 · eslint 10.15.0 |
| Backend | @nestjs/* 11.2.11 · @nestjs/cli 11.0.24 · class-validator 0.15.1 · bcryptjs 3.0.3 · jest 30.4.2 |
| Database | prisma / @prisma/client / @prisma/adapter-pg 7.10.1 · pg 8.23.0 · PostgreSQL 16.4 |
| Test & tiện ích | @playwright/test 1.62.1 · concurrently 10.0.7 · Node 22 |

Người dùng **xem** phiên bản ở màn hình xác nhận và trong `docs/STACK.md`, **không tự chọn** từng phiên bản: đổi phiên bản chỉ qua cập nhật Stack Pack (đủ ≥ 3 tháng, audit sạch, golden + scaffold pass).

### 11.2 Cấu trúc gói
```text
<slug>/
├── PROMPT.md · CLAUDE.md · PROCESS.md · DECISIONS.md · README.md · blueprint.json · package.json
├── docs/ REQUIREMENTS · ARCHITECTURE · STRUCTURE · STACK · DATABASE · API · FRONTEND · DESIGN · TESTING · TASKS
├── rules/ general · security · testing · frontend · backend · database
├── .claude/ settings.json · agents/{backend-dev,frontend-dev}.md · skills/{crud-module,frontend-page,auth-jwt,run-acceptance}
├── scripts/ setup.ps1 · setup.sh · doctor.mjs · db-up.mjs · forbidden.mjs · aipso-hook.mjs · aipso-report.mjs
├── .devcontainer/ · docker-compose.yml · .env.example · .nvmrc · .gitattributes · .editorconfig
├── frontend/  (code khung)        backend/  (code khung + prisma/schema.prisma + seed-data.ts)
└── acceptance/ api · e2e · security · helpers · .lock    (KHÔNG SỬA)
```

### 11.3 Lệnh chuẩn trong gói
`dev:all · dev:fe · dev:be · lint · typecheck · build · test · db:up · db:migrate · db:reset (chỉ người dùng) · db:reseed · acceptance · doctor · aipso:report`.

---

## 12. Kiểm chứng
| Cấp | Nội dung | Lệnh |
|---|---|---|
| L1 | lint (gồm forbidden-patterns), typecheck, build | `npm run lint && npm run typecheck && npm run build` |
| L2 | Unit service (Coding Agent viết) | `npm run test` |
| L3 | API contract | `npx playwright test acceptance/api` |
| L4 | E2E giao diện | `npx playwright test acceptance/e2e` |
| L5 | Bảo mật (401/403, không lộ mật khẩu, SQL injection, CORS) | `npx playwright test acceptance/security` |

Chạy theo yêu cầu: `--grep "@R05"`. Agent không được sửa `acceptance/`, `playwright.config.ts` (chặn quyền + checksum).

---

## 13. Chạy song song
- **Chặng sinh gói:** Test Agent song song theo lô (R-LLM-SCALE).
- **Chặng build:** 2 làn subagent (R-SPEED): FE code theo hợp đồng `docs/API.md`; e2e chạy ở task Tích hợp; không gọi được subagent → làm tuần tự (kết quả như nhau).
- Hạn chế đã biết: làn backend dài nhất (24 task với mẫu 41 chức năng).

---

## 14. Mô hình dữ liệu AIPSO
| Bảng | Nội dung chính |
|---|---|
| `projects` | name, input, status, analysis, answers, stackLocked, stackPackId/Version, version (optimistic lock) |
| `blueprint_versions` | projectId, version, blueprint (bất biến) |
| `runs` | kind analyze/generate, status, provider, model, packVersion, outDir, zipPath, report, tokensIn/Out, durationMs |
| `agent_steps` | runId, agent, model, promptVersion, inputHash, tokens, durationMs, cached, attempts, status |
| `run_events` | runId, type, data (SSE replay) |
| `llm_cache` | key, value |
| `build_reports` | projectId, runId, wallMs, activeMs, tokensTotal, tasks, acceptance, interventions, data (JSON đầy đủ) |

---

## 15. API (`/api`)
| Method | Path | Mô tả |
|---|---|---|
| GET | /health | Kiểm tra sống |
| GET | /stacks | Danh mục S1–S6 + trạng thái có pack |
| GET / POST | /projects | Danh sách / tạo (→ job analyze) |
| GET | /projects/:id | Chi tiết + phân tích + runs |
| POST | /projects/:id/confirm | `{answers, confirmStackLock: true}` → khóa stack, job generate |
| GET | /runs/:id · /runs/:id/steps | Run + trace Agent |
| SSE | /runs/:id/events | Tiến độ (Last-Event-ID) |
| GET | /runs/:id/files · /runs/:id/file?path= · /runs/:id/download | Cây file, nội dung, ZIP |
| GET | /metrics/summary | Dữ liệu Dashboard |
| GET / POST | /projects/:id/build-reports | Danh sách / nhận báo cáo build (validate `BuildReportBody`) |

Lỗi: `{ statusCode, message, errors? }`. Body JSON tối đa 2 MB.

---

## 16. Giao diện AIPSO
| Màn hình | Thành phần |
|---|---|
| Dự án | Danh sách, trạng thái, stack |
| Dự án mới | Form + "Điền mẫu web bán hàng" |
| Chi tiết dự án | Yêu cầu đã chuẩn hóa, câu hỏi làm rõ + xác nhận khóa stack, tiến độ sinh gói (SSE), thẻ chỉ số gói, cây file + xem file + Tải ZIP, trace Agent, chỉ số build + tải báo cáo |
| Dashboard | KPI 2 chặng, biểu đồ token/lần sinh, thời gian/lần build, bảng build (mở rộng chi tiết), theo Agent, các lần sinh, token theo ngày |

---

## 17. Bảo mật
1. Input người dùng là dữ liệu (system prompt nêu rõ); output LLM ràng buộc schema.
2. API key chỉ ở env của worker/CLI; gói sinh ra chỉ có `.env.example` giá trị dev.
3. File viewer chặn path traversal; ZIP stream.
4. Gói: Claude Code chặn `git push`, `rm -rf`, đọc `.env`, sửa test/đặc tả; Prisma chặn agent chạy `migrate reset` (không lách).
5. Hook đo chỉ số không lưu nội dung prompt.
6. `npm audit` gói và AIPSO: không high/critical (overrides có ghi lý do).
7. Hạn chế v1: chưa có đăng nhập cho AIPSO (chạy cục bộ 1 người dùng).

---

## 18. Quan sát
- `agent_steps` cho mọi lời gọi LLM; `run_events` cho mọi bước; báo cáo Validator lưu trong `runs.report`.
- Dashboard thay cho Grafana ở v1.

---

## 19. Kiểm thử AIPSO
| Tầng | Nội dung |
|---|---|
| Unit | blueprint (fixture, khóa stack), llm (cache, retry, bị cắt, ngân sách), core (validator, tất định, checksum, task, PROMPT, cài 1 lệnh), api (ZodPipe) |
| Golden | `npm run golden` → 0 lỗi 0 cảnh báo, gói giống từng byte giữa 2 lần |
| Scaffold gate | Trong `.golden/ecommerce`: install → lint → typecheck → build → test pass; acceptance typecheck + `playwright test --list` |
| E2E app | Tạo dự án → phân tích → khóa → sinh → Dashboard (chế độ mock) |

---

## 20. Phương pháp đánh giá
**Bộ đề:** mẫu ShopVN 41 chức năng + 5 đề (B1 todo nhóm → B5 hoàn tiền) mức dễ → khó, mỗi đề có đầu vào cố định và bộ acceptance chung.

**Nhóm so sánh** (mỗi nhóm × đề chạy 3 lần, cùng bộ acceptance):
- **A:** Claude Code + prompt thường mô tả đề.
- **C:** A + plan mode.
- **B (đề xuất):** AIPSO + 1 prompt.
- **G:** golden context viết tay (mức trần).

**Ablation:** B bỏ code khung · B bỏ acceptance test · B chạy tuần tự (không subagent) · đổi model.

**Chỉ số:**
| Chỉ số | Định nghĩa |
|---|---|
| Thời gian | wall / làm việc thực từ prompt đầu đến hết task |
| Token, chi phí | AIPSO + Coding Agent (gồm cache, subagent); trên mỗi chức năng |
| Acceptance pass rate | test pass / tổng |
| Task completion | task xong / tổng |
| Zero-question rate | % lần build 0 lần nhắn thêm và 0 câu agent hỏi |
| Build gate | lint/typecheck/build/test pass |
| Requirement extraction P/R/F1 | yêu cầu trích xuất so với ground truth của đề |
| Số giả định | dòng trong DECISIONS.md |

**Kết quả đã ghi nhận:** bản 9 chức năng → 15/15 task, 57/57 test pass, ~30 phút, 1 agent tuần tự, 30 giả định.

---

## 21. Môi trường
```bash
cp .env.example .env && npm run setup && npm run start   # Windows: Copy-Item .env.example .env
```
- `.env`: `DATABASE_URL` (:5433), `REDIS_URL`, `API_PORT=4100`, `WEB_ORIGIN`, `RUNS_DIR`, `LLM_PROVIDER=mock|anthropic|openai`, `LLM_MODEL`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `LLM_TOKEN_BUDGET=800000`, `LLM_PRICES`.
- Lần sau: `npm run db:up && npm run start`. CLI: `npm run golden`.

---

## 22. Chuẩn code
- TypeScript strict; single version policy; `apps → packages` một chiều; package build ESM + CJS (tsup).
- Đầu ra tất định (R-GEN); logic riêng stack chỉ trong Stack Pack.
- Sau mỗi thay đổi: `npm run build:packages && npm test && npm run typecheck && npm run golden`.
- Commit tham chiếu mã: `feat(core): chia lô Test Agent [FR-4.1]`.
- Tài liệu và giao diện tiếng Việt; tên kỹ thuật tiếng Anh.

---

## 23. Lộ trình
| M | Nội dung | Trạng thái |
|---|---|---|
| M0 | Monorepo, schema Blueprint, catalog, quy tắc | ✅ |
| M1 | Stack Pack S1 + Renderer + Test Compiler + Prompt Assembler + Validator (golden mock) | ✅ |
| M2 | API + worker + web, LLM adapter Anthropic/OpenAI/Mock | ✅ |
| M3 | Cài 1 lệnh, doctor, Dev Container | ✅ |
| M4 | Code khung tất định, 2 làn subagent, Test Agent theo lô | ✅ |
| M5 | Mẫu 41 chức năng + khung admin + STAFF | ✅ (151 test mới chưa đối chiếu reference app) |
| M6 | Dashboard 2 chặng + hook đo build | ✅ (chưa đo với lần build thật) |
| M7 | Chạy benchmark A/B/C/G + ablation, đo với LLM thật | ⏳ tiếp theo |
| M8 | Stack S2 (Spring + MySQL), S4 (Vue) | ⏳ |
| M9 | Viết luận văn, chuẩn bị bảo vệ | ⏳ |

Quyết định đã chốt: khóa stack (17/11) · danh mục 6 tổ hợp (17/11) · cài 1 lệnh (22/11) · tăng tốc & 2 làn (22/11) · Dashboard & 41 chức năng (23/11) · spec 2.0 thay ScaffoldAI (23/11).

---

## 24. Rủi ro
| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| Test kỳ vọng sai (tính tay từ seed) | Cao | Reference app; phân loại "code sai / test sai" sau mỗi lần build |
| Coding Agent chạy lâu với đề lớn | TB | Code khung, 2 làn, tách task; cân nhắc 2 làn backend |
| LLM thật sinh Blueprint lỗi với đề lớn | TB | Chia lô, streaming, dừng khi bị cắt, tự sửa ≤ 2 vòng, Validator |
| Môi trường Windows (quyền thư mục, PATH, đường dẫn có dấu) | Cao | setup.ps1, doctor --fix, junction, Dev Container, hướng dẫn trong README |
| Định dạng transcript Claude Code thay đổi | TB | Script đọc phòng thủ; kiểm lại khi nâng Claude Code |
| Phạm vi quá rộng | Cao | 1 stack chạy tốt trước; S2–S6 là hướng phát triển |

---

## 25. Làm việc với Claude
- Đọc `CLAUDE.md` (tóm tắt) + phần liên quan của file này trước khi làm.
- Prompt mẫu mỗi phiên:
```text
Đọc CLAUDE.md và docs/PROJECT_SPEC.md (phần <số>). Mục tiêu: <M-x / FR-x.y>.
1. Nêu kế hoạch ngắn (file sửa, test) rồi làm.
2. Sau mỗi bước chạy: npm run build:packages && npm test && npm run typecheck && npm run golden.
3. Không đổi phiên bản thư viện, không thêm thư viện ngoài pack nếu chưa nêu lý do.
4. Kết thúc: tóm tắt thay đổi, cách kiểm chứng, việc còn lại.
```

---

## Phụ lục A — Mẫu chuẩn ShopVN (41 chức năng)
41 yêu cầu · 23 bảng · 87 endpoint · 36 trang (16 trang admin) · 208 test · 39 task · vai trò GUEST/CUSTOMER/STAFF/ADMIN.
- **Tài khoản:** đăng ký, đăng nhập, hồ sơ & đổi mật khẩu, sổ địa chỉ, quên/đặt lại mật khẩu.
- **Mua sắm:** xem/tìm/lọc, lọc giá, gợi ý tìm, nổi bật, liên quan, đã xem gần đây, đánh giá, yêu thích.
- **Đặt hàng:** giỏ, đặt hàng + thanh toán mock, mã giảm giá, nhận hàng & phí giao, đơn của tôi, hủy, lịch sử trạng thái, mua lại, hóa đơn in, đổi trả, thông báo.
- **Nội dung:** banner, trang nội dung, liên hệ, nhận tin.
- **Quản trị:** tổng quan, báo cáo doanh thu, sản phẩm, tồn kho, danh mục, đơn, chi tiết đơn, người dùng, nhân viên STAFF, kiểm duyệt đánh giá, hộp thư hệ thống, nhật ký, cài đặt.

## Phụ lục B — Đầu vào mẫu cho LLM thật
`examples/cafe-20.json` (quán cà phê, 20 chức năng, preset friendly).

## Phụ lục C — Checklist bảo vệ đồ án
| Câu hỏi hội đồng | Bằng chứng |
|---|---|
| Giải quyết vấn đề gì? | Phần 1.1; so sánh nhóm A/C vs B (Phần 20) |
| Hoạt động thế nào? | Phần 2, 8, 9; demo tiến độ sinh gói và trace Agent |
| Đầu vào / đầu ra? | Form (FR-1.1) → ZIP gói ngữ cảnh (Phần 11) → website |
| Kết quả có đúng không? | Acceptance pass rate, task completion, Validator 0 lỗi |
| Có chạy thực tế không? | Demo: tạo dự án → tải gói → setup → 1 prompt → website + Dashboard |
| Trước / sau khi dùng AIPSO? | Thời gian, token/chức năng, zero-question rate của B so với A, C (Dashboard) |
