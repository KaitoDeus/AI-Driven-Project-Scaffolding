---
name: backend-api-quality
description: Áp dụng khi tạo/sửa endpoint, contract, service NestJS trong apps/api hoặc job trong apps/worker.
---

> Spec liên quan: `spec/03-api-contract.md`, `docs/API.md`
# Backend API quality

## Checklist mỗi endpoint
- [ ] Body/response là zod schema trong `@aipso/contracts`; validate bằng `ZodPipe` (R-API-1).
- [ ] id qua `ParseUUIDPipe`.
- [ ] Lỗi `{ statusCode, message, errors? }` tiếng Việt; không stack, không đường dẫn tuyệt đối, không secret (R-API-4).
- [ ] Việc dài (LLM, sinh gói) đẩy job BullMQ, không chạy trong request.
- [ ] Ghi DB đổi trạng thái project dùng optimistic locking (`version`) (R-DATA-3).
- [ ] Đọc file trong `RUNS_DIR` chặn path traversal.
- [ ] Env đọc qua `config.ts` (R-MONO-7), không `process.env` rải rác.
- [ ] Cập nhật `docs/API.md`.

## Checklist mỗi job worker
- [ ] Idempotent (R-JOB-1): chạy lại không nhân đôi dữ liệu; run `DONE` thì bỏ qua.
- [ ] `lockDuration` đủ dài cho job LLM (R-JOB-3); lỗi cuối → run `FAILED` / `BUDGET_EXCEEDED` + thông báo rõ.
- [ ] Ghi `run_events` để SSE hiển thị tiến độ.

## Xác minh
Unit test (Vitest) cho service/pipe; typecheck; chạy thử luồng mock qua web hoặc `curl` và ghi kết quả. Gợi ý skill `nestjs-best-practices`.
