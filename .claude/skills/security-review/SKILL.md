---
name: security-review
description: Áp dụng khi động vào input người dùng đưa vào prompt, xem/tải file gói, env và API key, CORS, SSE, cache LLM, hoặc rules/forbidden-patterns/quyền lệnh trong stack-packs.
---

> Spec liên quan: `spec/04-security-privacy.md`
# Security review

## Checklist — AIPSO
- [ ] API key chỉ ở `.env`; không xuất hiện trong log, response, `agent_steps`, `run_events`, gói sinh ra.
- [ ] Input người dùng vào prompt: qua `JSON.stringify`, giữ câu chống prompt injection; mọi trường có giới hạn độ dài/số lượng.
- [ ] Path traversal: `GET /runs/:id/file` và tên file trong ZIP không thoát khỏi thư mục run.
- [ ] CORS chỉ `WEB_ORIGIN`; SSE chỉ trả sự kiện của run được hỏi.
- [ ] Cache LLM không trả kết quả của input khác (khóa đủ model + phiên bản prompt + input).
- [ ] Lỗi không lộ stack/đường dẫn tuyệt đối.
- [ ] AIPSO chưa có auth → không mở ra internet; thêm auth → ADR + review riêng.
- [ ] `npm audit --omit=dev` khi thêm/nâng dependency.

## Checklist — gói đầu ra
- [ ] Validator bắt secret; `.env.example` chỉ placeholder; mật khẩu seed là giá trị demo.
- [ ] `forbidden-patterns` và `rules/security.md` không bị nới lỏng; deny list lệnh trong `.claude/settings.json` của gói còn hiệu lực.
- [ ] Test SEC sinh ra vẫn phủ: 401, 403, token giả, không lộ `passwordHash`, SQL injection ở ô tìm kiếm, CORS lạ.
- [ ] Dữ liệu mẫu không có PII thật; ảnh mẫu có nguồn/giấy phép rõ.

## Xác minh
Mỗi lỗ hổng đã chặn có unit/regression test. Gợi ý skill `insecure-defaults` (env, CORS) và `differential-review` cho thay đổi lớn.
