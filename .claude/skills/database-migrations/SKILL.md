---
name: database-migrations
description: Áp dụng khi sửa packages/db/src/schema.ts, tạo migration Drizzle, hoặc đổi index/constraint của DB nội bộ AIPSO.
---

> Spec liên quan: `spec/01-architecture.md`, ADR-0001
# Database migrations (Drizzle)

## Checklist
- [ ] Sửa `packages/db/src/schema.ts` → `npm run generate -w @aipso/db` → **đọc lại SQL** trong `packages/db/drizzle/` trước khi áp.
- [ ] Không sửa file migration đã áp; thay đổi mới = migration mới.
- [ ] Migration phá hủy (drop cột/bảng, đổi kiểu) → nhiều bước (thêm → chuyển dữ liệu → bỏ) + ghi rủi ro; hỏi người dùng.
- [ ] Không drop DB / xóa `runs/` khi chưa được phép.
- [ ] `blueprint_versions` là snapshot bất biến (R-DATA-1): không UPDATE nội dung, chỉ thêm bản mới.
- [ ] Cột JSON (`input`, `analysis`…) đổi shape → code đọc phải parse được dữ liệu cũ (zod `default`/`optional`).
- [ ] Index theo truy vấn thật; unique cho khóa cache LLM.

## Xác minh
`npm run db:up && npm run db:migrate` lên DB trống thành công; chạy luồng mock một lần. Không có Docker → `BLOCKED`.
