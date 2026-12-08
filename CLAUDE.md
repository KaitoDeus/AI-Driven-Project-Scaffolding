# AI-Driven Project Scaffolding from Software Requirements (AIPSO) – Tổng hợp dự án

> **AIPSO – AI-driven Project Scaffolding Orchestrator**, sản phẩm của đề tài *AI-Driven Project Scaffolding from Software Requirements*. Ý nghĩa tên: **AI** (AI-driven) · **P** (Project) · **S** (Scaffolding) · **O** (Orchestrator – Agent tổng điều hành đội Agent).
> **Thống nhất định danh:** toàn bộ tài liệu và mã nguồn sử dụng thống nhất tên **AIPSO** (package `@aipso/*`, CLI `aipso`, dữ liệu `.aipso/`). File này là bản tóm tắt làm việc hằng ngày; đặc tả đầy đủ (FR/NFR/UC, kiến trúc, đánh giá) ở `docs/PROJECT_SPEC.md`. Claude Code tự đọc file này khi mở repo.
> Cập nhật: 23/11/2026.
>
> **Hướng mới từ 27/11/2026 (theo mentor, đã duyệt): AIPSO là extension VS Code / Antigravity**, không còn là web nhiều người dùng. Chuẩn mới nằm ở `docs/SRS-AIPSO.docx` và `docs/superpowers/specs/2026-11-27-aipso-extension-design.md`. Khi khác với phần dưới đây thì theo hai tài liệu đó. Tóm tắt:
> - Chỉ hỗ trợ Windows 10/11 (macOS, Linux là hướng phát triển). Cài bằng file `.vsix`, khai báo `engines.vscode ^1.107.0`. Antigravity 2.6 dựa trên VS Code OSS 1.107.0.
> - **Đội Agent (30/11):** phân tích yêu cầu là trọng tâm, gồm 5 Agent: Trích xuất (đọc SRS/PRD/user stories), Spec (hỏi thích ứng, chức năng, lộ trình, requirements, phi chức năng; nhóm trưởng làm), Mô hình nghiệp vụ (vai trò–quyền, từ điển dữ liệu, quy tắc, trạng thái, mã chuẩn ROLE-/ENT-/BR-/ST-), Tiêu chí chấp nhận (GWT đủ ca, luồng màn hình), Phản biện (chấm ISO/IEC/IEEE 29148 bằng code + tìm lỗ hổng; Khả làm). Hai đầu vào: tài liệu yêu cầu hoặc bộ tri thức (người dùng tự thêm được). Khung may đo theo requirement (SRS mục 2.4), Agent sửa khung khi G3 chưa đạt. Quy tắc phối hợp (SRS mục 2.2): kho dữ liệu chung `.aipso/`, mỗi loại dữ liệu một Agent sở hữu, tham chiếu bằng mã chuẩn, mã băm và phụ thuộc, cổng sau mỗi Agent, sửa tại nguồn bằng phiếu. FR-44 đến FR-62.
> - **Kiến trúc theo requirement và giao diện (03/12):** Agent Kiến trúc (Design Core) chọn mẫu kiến trúc theo quy mô, người sử dụng, tính chất nghiệp vụ (MVC phân lớp, modular monolith, mở rộng ngang, tách khu khách/quản trị, sự kiện, máy trạng thái; Should: multi-tenant, CQRS gọn, Hexagonal), code chấm điểm, ADR. Agent thiết kế chuyên biệt (Design Module) nạp bộ ngữ cảnh theo kiểu bài toán. Agent UX/UI vẽ mockup, người dùng duyệt ở M11. Gói skill thiết kế đóng gói sẵn, không Python, không mạng (SRS mục 2.5, 2.6; FR-63 đến FR-70).
> - **Scaffolding là sản phẩm chính (29/11):** không có chọn cấp. Mỗi lần chạy qua phân tích yêu cầu, thiết kế kiến trúc, dựng khung và **dừng ở khung project chạy được** (đã qua G3). Bước build đủ chức năng chỉ chạy khi người dùng bấm "Build đủ chức năng" ở M4 hoặc bật "Xong khung thì build luôn" ở M1. Hai cách chạy: "Agent tự quyết" (làm lại đến khi đạt) và "Có điểm duyệt". Tạm dừng và chạy tiếp từ bước đã xong. "4 mốc chức năng" chỉ là lộ trình nhóm làm dần. Tài liệu không ghi "đề N chức năng" mà ghi đề mẫu cơ bản / đề mẫu chuẩn / đề quy mô lớn. Spec Agent đề xuất bộ chức năng, người dùng sửa. **Không giới hạn số chức năng**; từ 100 chức năng trở lên thì cảnh báo thời gian.
> - Dữ liệu nằm trong `.aipso/` của dự án (input, spec, design, modules, issues, requests, runs, metrics), **không dùng Postgres/Redis cho AIPSO**. Sao lưu vào globalStorage. Không có bí mật trong `.aipso/`.
> - AI: `aipso.ai.mode` = `subscription` (gói Claude trên máy) hoặc `apiKey` (SecretStorage). GitHub dùng đăng nhập có sẵn của VS Code, không cần PAT.
> - Kiểm tra môi trường lúc mở extension, có nút "Cài giúp tôi" cho Claude Code, Git, Node. Docker chỉ kiểm tra và báo.
> - Dùng lại nguyên `packages/core`, `blueprint`, `llm`, `contracts`, `stack-packs`. Bản web (`apps/api`, `apps/worker`, `apps/web`, `packages/db`, docker-compose) **đã xóa 04/12/2026**; mã cũ còn trong lịch sử git (Build Agent bản web: `git show bccc7c0:apps/worker/src/build/run-build.ts`).
> - Build website phải đạt 5/5 lần với đề mẫu cơ bản và 3/3 lần với đề mẫu chuẩn (NFR-13). Mockup extension mới (giống bộ web đã duyệt): `docs/mockups/extension/`.

---

## 1. Đề tài trong 1 phút

- **Tên đề tài:** AI-Driven Project Scaffolding from Software Requirements — nền tảng đa tác tử AI dựng khung dự án từ yêu cầu người dùng và ghép thành một prompt duy nhất để AI Coding Agent hoàn thiện website.
- **Ý tưởng:** người dùng nhập **tên đề tài + danh sách chức năng** (stack cố định React · NestJS · Prisma · PostgreSQL · Docker – thu hẹp 25/11/2026 theo v9; S2–S6 là hướng phát triển) → các Agent phân tích, hỏi lại vài điểm quan trọng → AIPSO sinh **gói ngữ cảnh hoàn chỉnh** (code khung, tài liệu FE/BE/DB, rules, skills, bộ test nghiệm thu, `PROMPT.md`) → mở gói bằng Claude Code, chạy **1 prompt** là ra website hoàn chỉnh, **không hỏi lại, không dừng giữa chừng**.
- **Ranh giới:** AIPSO **không viết code nghiệp vụ** của web đích, **không đổi stack** sau khi tạo, **không tự sinh stack lạ**. AIPSO chuẩn bị ngữ cảnh + prompt + test; Coding Agent viết code và phải làm test pass.
- **Ba trụ cột "1 prompt xong web":**
  1. **Prompt Assembly** – PROMPT.md/TASKS.md ghép từ blueprint, khớp 100% tài liệu.
  2. **Zero-Question Spec** – mọi thứ đủ cụ thể (thông báo nguyên văn, testid, seed, mặc định) để agent không phải hỏi.
  3. **Acceptance Tests sinh trước code** – Definition of Done khách quan; agent không được sửa test (checksum `.lock`).
- **Chứng minh bằng số liệu:** Dashboard đo thời gian, token, tỉ lệ test pass, số lần can thiệp của cả 2 chặng (AIPSO sinh gói → Claude Code build).

---

## 2. Luồng hoạt động

```
① Form       tên · FE (React|Vue) · BE (NestJS|Spring|ASP.NET) · chức năng (≤ 60) · style preset
② Phân tích  Requirement Agent → R01..Rn + câu hỏi làm rõ (có mặc định)
③ Khóa stack người dùng tick "không thể đổi stack" → stackLocked = true (R-LOCK)
④ Thiết kế   Data Agent → API Agent → UI Agent → Test Agent (song song theo lô 4 yêu cầu + lô SEC)
             → Blueprint trung lập (zod) → tự sửa test tối đa 2 vòng
⑤ Sinh gói   (không LLM, tất định) Stack Pack + Renderer + Scaffold + Test Compiler + Prompt Assembler + Validator → ZIP
⑥ Build Agent (extension, bấm M4) nền tảng T01–T03 → từng module (BE + FE trong vùng sở hữu, G4 + commit) → tích hợp + HDSD;
             lần lượt (mặc định) hoặc song song bằng git worktree (một hàng ghép, G4 sau mỗi lần ghép)
             → AIPSO tự chạy nghiệm thu + metrics:report → bật web :3000 → link trên trang dự án (hàng đợi aipso-build, 1 build/lúc)
             (vẫn dùng tay được: setup.ps1 / setup.sh → claude → "Đọc PROMPT.md và thực hiện")
⑦ Đo         npm run metrics:report -- --checks → .metrics/build-report.json
```

Đổi yêu cầu → **sinh lại toàn bộ gói** (cùng stack). Muốn stack khác → tạo dự án mới.

---

## 3. Chạy AIPSO

**Cần:** Node 22. Thư mục làm việc phải ghi được (máy Windows của tác giả: dùng `D:\projects`, ổ D đã cấp quyền Modify).

- Extension: `npm ci` → `npm run package:ext` tạo `apps/extension/dist/aipso.vsix`; chạy thử `npm run dev:ext` rồi F5; test `npm test -w aipso`. Kiến trúc: `docs/architecture/EXTENSION-ARCHITECTURE.md`.
- CLI không cần AI: `npm run build:packages && npm run golden` (sinh gói mẫu vào `.golden/ecommerce` + `.zip`). Biến môi trường của CLI: `.env.example`.
- Agent tổng (đội Agent): `packages/core/src/team/` (export `@aipso/core/team`). Cách từng Agent hoạt động: `docs/agents/`, sinh từ `packages/core/src/team/profiles.ts` bằng `npm run agents:doc` (sửa hồ sơ hoặc hằng số điều phối thì chạy lại, test kiểm khớp). Agent thật dùng AI viết bằng `llmTask()` (`packages/core/src/team/llm-task.ts`): chỉ cần `system`, `promptVersion`, `schema`, `pick`. Đội Agent thật bản POC theo SRS (S2-05): `packages/core/src/team/agents/` (`aipsoTasks()`, kiểu dữ liệu ở `packages/contracts/src/extension/artifacts.ts`); người làm Agent theo sheet thay phần ruột của việc mình, giữ kiểu dữ liệu và mã chuẩn.
- **Nhật ký sửa lỗi:** `docs/NHAT-KY-SUA-LOI.md` (mã L-xx, nguyên nhân gốc, chỗ cùng kiểu cần để ý). Đọc trước khi sửa luồng Agent; sửa lỗi xong thì thêm một mục. Việc mới mà `run()` đọc dữ liệu ngoài `ctx.inputs` phải khai `userInput` (L-01).
- **Test Agent tạm tắt** (25/11/2026, theo mentor): đội Agent của extension không sinh test nghiệm thu. CLI/golden vẫn chạy Test Agent.
- Tài liệu nộp mentor (25/11/2026): `docs/SRS-AIPSO-v1.0.docx`, `docs/KE-HOACH-THUC-HIEN-AIPSO.docx`, `docs/PHAN-CONG-AIPSO.xlsx`; mockup chờ duyệt ở `docs/mockups/`. Nguồn ý tưởng chuẩn: `docs/MO-TA-DE-TAI-NHOM4-v9.docx`.
- AI thật, **không cần API key**: `aipso.ai.mode = subscription` (extension) hoặc `LLM_PROVIDER=claude-code` (CLI) gọi `claude -p` một lượt, không công cụ, không nạp cấu hình người dùng; dùng gói Claude đang đăng nhập. AI qua API: `aipso.ai.mode = apiKey` (key trong SecretStorage) hoặc `LLM_PROVIDER=anthropic|openai` + `LLM_MODEL` + API key (CLI). Ví dụ đề 20 chức năng: `examples/cafe-20.json`.

**Kiểm tra trước khi giao:** `npm run lint && npm run build:packages && npm run typecheck && npm run test:coverage && npm run golden` (golden phải: Validator 0 lỗi, 0 cảnh báo).

---

## 4. Cấu trúc mã nguồn

```
aipso-app/
├── apps/
│   └── extension/  Extension VS Code/Antigravity (esbuild 1 file CJS): khung bên aipso.sidebar, tab chính dùng chung + tab riêng M3/M8,
│                   store/ (.aipso/ ghi an toàn, run.lock), env/ (kiểm tra môi trường), panels/ (router thông điệp kiểm zod),
│                   runner/ (RunnerHost fork dist/runner.cjs chạy Agent tổng ở tiến trình con)
├── packages/
│   ├── blueprint/  zod schema Blueprint + partials (ProjectInput, RequirementAnalysis, DataDesign, InterfaceApi/Ui, TestPlan)
│   │               catalog S1–S6, assembleBlueprint (khóa stack), testBatches, fixtures/ecommerce (mẫu 41 chức năng)
│   ├── contracts/  kiểu dữ liệu dùng chung (extension/: thông điệp webview, artifact .aipso/, cài đặt)
│   ├── llm/        Provider Anthropic (streaming) / OpenAI / Mock, structured() (zod + retry + dừng khi bị cắt), cache, TokenMeter
│   └── core/       agents.ts (prompt có phiên bản *.v2), pipeline.ts (analyze/design/build), generate.ts (sinh gói tất định),
│                   render/ (docs, design, project files), scaffold/s1.ts (code khung), tests/ (Test Compiler + runtime),
│                   assemble/ (modules.ts chia nền tảng/module/tích hợp + vùng sở hữu, tasks, PROMPT.md), validate.ts, package.ts (zip), cli.ts
├── stack-packs/    core · fe-react · be-nestjs · db-postgres-prisma · combos/react-nestjs-postgres (S1)
│                   pack.json = phiên bản chốt, quyền Claude Code, forbidden-patterns, lưu ý phiên bản, lệnh chuẩn
│                   files/ = file copy/eta template vào gói (scripts/, .claude/agents|skills, rules/, frontend/, backend/, .devcontainer/)
└── examples/       đầu vào mẫu cho luồng AI thật
```

**Stack của AIPSO:** TypeScript monorepo npm workspaces · VS Code extension API (esbuild) · zod 4.6 (locale vi) · tsup 8.5 (ESM+CJS) · vitest 5 · eta 4.6 · yazl 3.3 · @anthropic-ai/sdk · openai.

---

## 5. Gói sinh ra cho người dùng (stack S1)

**Stack S1:** React 19.2.8 + Vite 8.3.8 + Tailwind 4.3 + TanStack Query + react-router 7 · NestJS 11.2.11 (CJS) · Prisma 7.10.1 (generator `prisma-client`, `moduleFormat="cjs"`, adapter-pg) · PostgreSQL 16.4 · Jest 30 · Playwright 1.62 · ESLint 10.

```
<slug>/
├── PROMPT.md  CLAUDE.md  PROCESS.md  DECISIONS.md  README.md  blueprint.json
├── docs/  REQUIREMENTS · ARCHITECTURE · STRUCTURE · STACK · DATABASE · API · FRONTEND · DESIGN · TESTING · TASKS
├── rules/  general · security · testing · frontend · backend · database
├── .claude/  settings.json (quyền + hook đo chỉ số) · agents/module-dev.md · skills/*
├── scripts/  setup.ps1 · setup.sh · doctor.mjs (--fix) · db-up.mjs · forbidden.mjs · aipso-hook.mjs · aipso-report.mjs
├── .devcontainer/   mở bằng VS Code "Reopen in Container"
├── frontend/  CODE KHUNG có sẵn: package.json, vite/eslint/tsconfig, main.tsx, router.tsx (đủ route, lazy), trang rỗng, lib/{api,format,query,env}, auth/Guard
├── backend/   CODE KHUNG có sẵn: package.json, nest/eslint/tsconfig, prisma.config.ts, prisma/schema.prisma (từ entity), prisma/seed-data.ts,
│              main.ts (prefix, CORS, ValidationPipe, filter lỗi), PrismaService, health
└── acceptance/  test nghiệm thu Playwright + .lock (KHÔNG SỬA)
```

**Theo module:** T01–T03 nền tảng (cài, dữ liệu + seed, đăng nhập + khung frontend) → mỗi module một task làm cả BE và FE, chỉ sửa vùng sở hữu (`backend/src/modules/<m>/`, file trang của module, `frontend/src/features/_<m>/`) → task Tích hợp (chạy web, e2e, `docs/HDSD.md`, nghiệm thu cuối). Chạy song song: subagent `module-dev` cho các module đã đủ phụ thuộc, agent chính commit.

**Mẫu ShopVN hiện tại (fixture):** 41 chức năng · 23 bảng · 87 endpoint · 36 trang (16 trang admin) · 208 test · 39 task · vai trò GUEST/CUSTOMER/STAFF/ADMIN.
R01–R09 đăng ký, đăng nhập, xem/tìm/lọc, quản lý sản phẩm, giỏ, đặt hàng + thanh toán mock, đơn của tôi, quản lý đơn, hủy đơn ·
R10–R20 hồ sơ, sổ địa chỉ, danh mục, đánh giá, yêu thích, mã giảm giá, thống kê, khóa người dùng, lịch sử đơn, chi tiết đơn admin, mua lại ·
R21–R41 quên mật khẩu, hộp thư email mô phỏng, banner, nổi bật, liên quan, lọc giá, gợi ý tìm, đã xem gần đây, trang nội dung, liên hệ, nhận tin, thông báo, phí giao theo tỉnh, hóa đơn in, đổi trả, tồn kho, nhật ký, nhân viên STAFF, cài đặt, báo cáo doanh thu, kiểm duyệt đánh giá.

---

## 6. Quy tắc bắt buộc (tóm tắt – mã quy tắc dùng trong luận văn)

**Chọn stack & gói sinh ra**
- **R-LOCK** stack chọn 1 lần, khóa (API trả 409 "Stack đã khóa"); đổi yêu cầu = sinh lại toàn bộ.
- **R-CATALOG** chỉ 6 tổ hợp: S1 React·NestJS·Prisma·PostgreSQL (mặc định, duy nhất có pack ở giai đoạn 1) · S2 React·Spring·JPA·MySQL · S3 React·ASP.NET·EF·PostgreSQL · S4–S6 = Vue + BE của S1–S3. Đã loại: Next.js, Angular, Express, FastAPI, Django, Laravel, MongoDB, SQL Server.
- **R-STACK** một ngôn ngữ, kiểu tĩnh, framework có khuôn khổ, API ổn định, phổ biến, chạy nhẹ trên Docker.
- **R-VER** phiên bản "nhàm chán" (major ≥ 3 tháng), ghi chính xác `x.y.z`, commit lockfile, cấm `--force/--legacy-peer-deps`, `npm audit` không còn high/critical.
- **R-ENV-1…9** `.nvmrc` + engines, 1 package manager, image tag cố định, lệnh đa nền tảng, LF; **cài 1 lệnh** (setup.ps1/sh), doctor `--fix`, Dev Container, đường dẫn không dấu (junction `C:\tools\*-bin`), `.ps1` có UTF-8 BOM.
- **R-CFG** port cố định (FE 3000, BE 4000, DB 5432), tên biến env thống nhất, `npm run doctor -- --fix` trước khi làm, `db:up` chờ DB sẵn sàng, quyền Claude Code chỉ dùng `Edit(...)` (không `Write(...)`).
- **R-NOTE / forbidden-patterns** mỗi skill có "Lưu ý phiên bản" đúng/sai; lint quét cú pháp cũ.
- **R-SPEED** code khung tất định; build theo module (nền tảng → từng module BE + FE → tích hợp), mỗi trang thuộc đúng một module (module có nhiều endpoint nhất của trang); song song chỉ giữa các module đã đủ phụ thuộc, vùng sở hữu không chồng nhau; e2e ở task Tích hợp.
- Agent **không chạy `db:reset`** (Prisma chặn AI agent) – dùng `db:migrate` + `db:reseed`; được tick `docs/TASKS.md`, không sửa docs khác / acceptance / rules.

**Khi sửa mã nguồn AIPSO**
- **R-MONO** npm workspaces, 1 phiên bản mỗi thư viện dùng chung, `apps → packages` một chiều, package build ESM+CJS bằng tsup, không alias xuyên package.
- **R-DATA** blueprint snapshot bất biến theo run, optimistic locking, UTC.
- **R-JOB** job idempotent, lockDuration dài, ngân sách token (mặc định 800k) → `BUDGET_EXCEEDED`.
- **R-LLM** model ID chính xác; prompt có phiên bản (đổi prompt = tăng `*.vN` trong `PROMPT_VERSIONS`); output validate zod; cache theo hash(model+prompt version+input); input người dùng là dữ liệu, không phải chỉ thị; Anthropic gọi streaming; output bị cắt → dừng.
- **R-LLM-SCALE** Interface Agent tách API → UI; Test Agent chạy song song theo lô; tự sửa chỉ làm lại lô lỗi.
- **R-GEN** đầu ra **tất định từng byte** (key JSON sắp xếp, LF, không thời gian trong nội dung, zip mtime cố định); eta `autoEscape: false`; logic riêng stack chỉ nằm trong Stack Pack; mọi file qua Validator.
- **R-API** contract ở `packages/contracts`, lỗi `{ statusCode, message, errors? }`, SSE có heartbeat + Last-Event-ID.

---

## 7. Dashboard chỉ số

| Chặng | Chỉ số | Nguồn |
|---|---|---|
| 1. AIPSO sinh gói | số lần sinh, % thành công, thời gian TB, token vào/ra (theo lần, theo Agent), cache hit, số lần thử lại, validator sạch, chi phí ước tính | `runs`, `agent_steps`, `LLM_PRICES` |
| 2. Claude Code build | thời gian tổng / làm việc thực, token vào/ra/cache (agent chính + từng subagent + theo model), lần gọi công cụ, task xong, phút/task, test pass + id test fail, **số lần người nhắn thêm + agent hỏi lại (zero-question rate)**, lint/typecheck/build/test, commit & dòng code, phút và token / chức năng | `.metrics/build-report.json` ← `npm run metrics:report -- --checks` trong thư mục khung |

Hook trong gói (`SessionStart, UserPromptSubmit, SubagentStart, SubagentStop, Stop, SessionEnd`) chỉ ghi mốc thời gian + đường dẫn transcript, không lưu nội dung prompt.

**Thực nghiệm cho luận văn:** cùng đề, cùng bộ acceptance; so sánh A (prompt thường) · C (prompt + plan mode) · **B (AIPSO + 1 prompt)** · G (golden context); mỗi nhóm × đề chạy 3 lần. Chỉ số chính: thời gian, token/chức năng, chi phí, % test pass, % task xong, zero-question rate.

---

## 8. Trạng thái & việc còn mở

**Đã có (giai đoạn 1, chạy được):** form → phân tích → khóa stack → sinh gói (mock + Anthropic/OpenAI) · Stack S1 đầy đủ + code khung đã kiểm (install/lint/typecheck/build/test/health) · 208 test biên dịch + list được · cài 1 lệnh + doctor + Dev Container · build theo module · Dashboard 2 chặng · 22 unit test AIPSO pass · audit AIPSO chỉ còn 4 moderate (drizzle-kit, chỉ dev).

**G3 chạy thật (06/12/2026, S2-16):** sau dựng khung, việc `g3` (`packages/core/src/team/agents/g3.ts`) tự chạy install, lint, typecheck, build, test, health (bật DB, `/api/health` báo `db: ok`); Docker tắt hoặc cổng 4000 bận thì dừng báo người dùng. Lỗi thì Agent sửa khung (Claude Code có công cụ, `runtime/code-agent.ts`) sửa tối đa 2 vòng, Agent tổng kiểm diff bằng code (`runtime/fix-guard.ts`), lưu bản vá `.aipso/design/g3-fixes/`. Kết quả ở M4 và `BAO-CAO-KHUNG.md`. Đề Cà Phê Mộc: 6/6 bước đạt, 117 giây.

**Build Agent (S2-17, 06/12/2026):** bấm "Build đủ chức năng" ở M4 (hoặc "Xong khung thì build luôn" ở M1) thì runner chạy pha 2 tới bước build: `build-preflight` → `build-foundation` (T01–T03) → `build-module:<m>` → `build-integration` (`packages/core/src/team/agents/build-agent.ts`). Mỗi phần: Claude Code có công cụ nạp settings khung, Agent tổng kiểm diff theo vùng sở hữu (`runtime/zones.ts`), G4 (`runtime/g4.ts`), sửa tiếp đúng phiên tối đa 2 vòng, tự tick TASKS.md + ghi DECISIONS.md + commit (`runtime/build-session.ts`). Song song: worktree `.aipso/tmp/wt/<m>`, một hàng ghép, G4 sau mỗi lần ghép, trượt thì reset (`runtime/worktree.ts`). Chạy tiếp từ phần đang dở (`modules/<phần>/progress.json`); phần đã có commit trong lịch sử được bỏ qua. **Tối ưu (S2-19):** bước kiểm trước khi build ghi gói ngữ cảnh `docs/build/<phần>.md` (`runtime/build-context.ts`) và chép trang mẫu M11 vào `docs/mockups/`; quy tắc chung gửi qua `--append-system-prompt` (`BUILD_SYSTEM`); phiên mới chỉ mở ở ranh giới task (nền tảng: mỗi task T01, T02, T03 một phiên, xong task mới sang phiên mới; module và tích hợp vốn một task một phiên); task chưa xong hay G4 lỗi luôn `--resume` đúng phiên. Token cache lưu riêng (`cacheReadTokens`). Quy tắc BR-xx vào REQUIREMENTS.md (khung cũ: gói lấy từ `spec/domain.json`). Agent UX/UI chỉ vẽ; bước build áp giao diện M11 vào DESIGN.md và `index.css` (`applyApprovedTheme`), khung dựng theo preset nên không phải dựng lại. Dựng lại khung khi đã build phải xác nhận ở M4.
Chạy thật đề Cà Phê Mộc (06/12, 2 module): lần lượt 14 phút, song song 2 worker 14 phút (đề nhỏ, nền tảng chiếm phần lớn), ~4,1M token vào; web chạy, `/menu` đúng seed. Lần chạy này lộ L-11 (Vite thiếu `envDir`).

**Kết quả thật đã ghi nhận:** bản 9 chức năng → Claude Code làm xong 15/15 task, 57/57 test pass, ~30 phút, 1 agent tuần tự.

**Còn mở:**
1. 151 test mới (R10–R41) **chưa chạy với reference app** → pack `verified: false`; khi build thật, test fail cần phân loại "code sai" hay "test sai" (số kỳ vọng tính tay từ seed).
2. Luồng AI thật (Anthropic/OpenAI) chưa chạy với API key thật trên đề lớn.
3. Đọc token từ transcript Claude Code mới thử bằng dữ liệu giả; cần 1 lần chạy thật để xác nhận.
4. Build song song theo module (worktree) mới thử giả lập; cần số liệu chạy thật so với lần lượt.
5. Giai đoạn 2–3: pack S2 (Spring + MySQL), S4/S5 (Vue), S3/S6 (ASP.NET); "tạo dự án mới từ yêu cầu này"; benchmark tự động bằng runner Docker.

---

## 9. Cách làm việc với Claude trên repo này

- Trả lời và viết tài liệu bằng **tiếng Việt**; tên kỹ thuật (field, testid, entity, endpoint id) bằng tiếng Anh.
- Sửa **fixture / stack pack / renderer** xong → luôn chạy: `npm run build:packages && npm test && npm run golden` (Validator 0 lỗi, 0 cảnh báo). Sửa code khung trong `stack-packs/combos/react-nestjs-postgres/files` → sinh golden rồi thử `npm install && npm run lint && npm run typecheck && npm run build && npm run test` trong `.golden/ecommerce`.
- Thêm/đổi phiên bản thư viện của gói → kiểm `npm view <pkg> time` (major ≥ 3 tháng), `npm audit` không high/critical, cập nhật `pack.json` (không sửa tay `package.json` sinh ra).
- Đổi prompt Agent → tăng phiên bản trong `PROMPT_VERSIONS` (`packages/core/src/agents.ts`).
- Thêm chức năng vào mẫu ShopVN → sửa `packages/blueprint/src/fixtures/ecommerce/` (R01–R20 ở analysis/data/interface/tests.ts, R21+ ở `ext.ts`); test trong cùng file spec (cùng scope + level) chạy tuần tự trên cùng DB, test sau phải tính thay đổi của test trước; seed id bắt đầu từ 1.
- Không đổi hành vi tất định (thứ tự key, LF, không timestamp trong nội dung gói).
- **Trước mọi `git push` / `gh repo create`:** theo skill `git-push-safety`. Tất cả repo private; tên `ai-driven-project-scaffolding` (mã đề tài) và `<slug>-aipso` (mỗi web sinh ra); `node scripts/secret-scan.mjs` phải thoát 0; lần đẩy đầu của mỗi repo phải hỏi người dùng; lịch sử mỗi web sinh ra ở `history/<slug>-aipso/`.
- Máy tác giả là Windows, thư mục người dùng có dấu (`C:\Users\NGUYỄN CÔNG TÀI`): lệnh hướng dẫn phải chạy được trên PowerShell 5.1, tránh đường dẫn có dấu, công cụ cài trong thư mục người dùng thì dùng junction không dấu (`C:\tools\claude-bin`, `C:\tools\docker-bin`).

## 10. Tài liệu thiết kế chi tiết (Project trên claude.ai "AI-Driven Project Scaffolding")
`TONG-HOP-DE-TAI` · `PROMPT-ASSEMBLY` · `ZERO-QUESTION-SPEC` · `ACCEPTANCE-TESTS` · `BO-SUNG-5-Y` · `MULTI-STACK` · `DANH-MUC-STACK` · `QUY-TAC-CHON-STACK` · `STACK-AIPSO` · `QUY-TAC-BUILD-AIPSO` · `BUILD-GIAI-DOAN-1` · `TANG-TOC-VA-MO-RONG` · `DASHBOARD-VA-41-CHUC-NANG`.
