# Ranh giới package

> Trạng thái: **phản ánh code** (2026-11-23), lấy từ `dependencies` trong từng `package.json`. Chưa có kiểm tra tự động (chưa có lint).

## Hướng phụ thuộc
```
blueprint ◄── contracts ◄──────────── web
    ▲             ▲
    │             └────────────────── api ──► core, db
    └──── core ──► llm                 
              ▲
worker ──► blueprint, core, db, llm
db, llm: không phụ thuộc package nội bộ nào
```

## Quy tắc
1. `blueprint` là gốc: chỉ phụ thuộc `zod`. Không import package nội bộ nào.
2. `contracts` chỉ phụ thuộc `blueprint` + `zod`, không phụ thuộc framework (Nest/React).
3. `core` (pipeline, renderer, validator, CLI) không phụ thuộc `db`, Nest hay BullMQ — để CLI chạy không cần DB/Redis.
4. `llm` không biết Blueprint/Agent cụ thể; chỉ cung cấp adapter, cache, ngân sách, structured output.
5. `web` chỉ dùng `blueprint` (kiểu + fixture mẫu) và `contracts`; **không** import `core`, `db`, `llm`.
6. `api` không gọi LLM trực tiếp; việc dài đẩy sang `worker` qua BullMQ.
7. `stack-packs/` là dữ liệu (file + `pack.json`), chỉ `core/packs.ts` đọc.
8. `apps/extension` chỉ phụ thuộc `contracts`, `core`, `blueprint`, `llm`; không phụ thuộc `db` hay `apps/*`. Chi tiết: `docs/architecture/EXTENSION-ARCHITECTURE.md`.
9. Không import đường dẫn nội bộ của package khác (`@aipso/x/src/...`); chỉ qua `index.ts` (entry đã build ở `dist/`).

## Trách nhiệm
| Package | Trách nhiệm |
|---|---|
| `packages/blueprint` | zod schema Blueprint trung lập, `ProjectInput`, đầu ra từng Agent, danh mục stack S1–S6, fixture web bán hàng, `assembleBlueprint` |
| `packages/contracts` | Contract web ↔ api (DTO, body), locale zod tiếng Việt |
| `packages/llm` | Adapter Anthropic / OpenAI / mock, cache, ngân sách token, `structured()` |
| `packages/core` | Agent, DAG executor, Stack Composer, Renderer docs/design, Scaffold S1, Test Compiler, Prompt Assembler, Validator, Packager, CLI |
| `packages/db` | Drizzle schema + migration: `projects`, `blueprint_versions`, `runs`, `agent_steps`, `run_events`, `llm_cache`, `build_reports` |
| `apps/api` | NestJS: project, khóa stack, run, SSE, xem file, tải ZIP, metrics |
| `apps/worker` | BullMQ: job `analyze` / `generate`, ghi trace + sự kiện |
| `apps/extension` | Extension VS Code / Antigravity: khung bên, tab chính, tab riêng M3/M8, lưu trữ `.aipso/`, kiểm tra môi trường, bộ chạy ở tiến trình con |
| `apps/web` | React: danh sách, `/new`, trang project (câu hỏi, tiến độ, xem gói), `/dashboard` |
