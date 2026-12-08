---
name: architecture-and-modularity
description: Áp dụng khi thêm package/module, đổi phụ thuộc giữa package, thêm dependency, hoặc đưa ra quyết định kiến trúc.
---

> Spec liên quan: `spec/01-architecture.md`, `docs/MODULE_BOUNDARIES.md`
# Architecture & modularity

## Nguyên tắc
- Giữ hướng phụ thuộc trong `docs/MODULE_BOUNDARIES.md`: `blueprint` là gốc; `core` không phụ thuộc `db`/Nest/BullMQ (CLI phải chạy không cần DB); `web` không import `core`/`db`/`llm`.
- Ranh giới LLM dừng ở Blueprint (ADR-0003).
- Không thêm framework/ORM/validation library trùng chức năng (đã có zod, Drizzle, TanStack Query, Tailwind).

## Checklist
- [ ] Đọc `docs/MODULE_BOUNDARIES.md` trước khi sửa.
- [ ] Không import vòng; không import `@aipso/x/src/...`.
- [ ] Package mới có trách nhiệm rõ, có `build` + `typecheck` + (nếu có logic) `test`; thêm vào `workspaces` và `build:packages` đúng thứ tự.
- [ ] Dependency mới: phiên bản exact, cùng bản ở mọi package (ADR-0002); hỏi người dùng trước khi thêm (gợi ý `supply-chain-risk-auditor`).
- [ ] Quyết định quan trọng → ADR mới (`docs/adr/0000-template.md`).
- [ ] Cập nhật `docs/MODULE_BOUNDARIES.md` / `spec/01-architecture.md` / README cho khớp code.

## Xác minh
`npm run build` toàn monorepo + `npm run typecheck`. Kiểm import bằng grep (chưa có lint rule).
