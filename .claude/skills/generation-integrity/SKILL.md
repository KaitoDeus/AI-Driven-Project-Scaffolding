---
name: generation-integrity
description: BẮT BUỘC khi động vào schema Blueprint, fixture, renderer, scaffold, test compiler, prompt assembler, validator, packager hoặc stack-packs. Giữ gói đầu ra tất định, nhất quán và đủ để Coding Agent xây web không hỏi lại.
---

> Spec liên quan: `spec/02-generation-rules.md`, `spec/01-architecture.md`, ADR-0003
# Generation integrity

## Bất biến
1. Cùng Blueprint + cùng phiên bản stack pack → gói giống hệt từng byte (JSON sắp key, LF, ZIP mtime cố định, thứ tự cố định). Không `Date.now()`, `Math.random()`, `Object.keys` không sắp, đường dẫn tuyệt đối trong output.
2. Sau Blueprint không gọi LLM, không mạng.
3. Blueprint bất biến theo phiên bản; `stack.locked = true`.
4. Mọi tham chiếu tồn tại: endpoint ↔ module, `page.apis` ↔ endpoint, testid trong test ↔ `pages`/`ui.testids`, scope test ↔ requirement, anchor tài liệu ↔ heading.
5. Mỗi yêu cầu có test happy + negative; ma trận truy vết đủ.
6. Không từ mơ hồ (TBD, TODO, "tùy chọn", "nếu cần", "v.v."), không secret trong gói.
7. Gói đầu ra là sản phẩm: quy tắc trong `stack-packs/**` phải đúng cho người dùng cuối, không lẫn quy tắc nội bộ AIPSO.

## Checklist mỗi thay đổi
- [ ] Đổi schema Blueprint → trường mới có `default` / `optional` (Blueprint cũ trong DB vẫn parse được) + cập nhật schema đầu ra Agent trong `packages/blueprint/src/partials.ts`.
- [ ] Cập nhật fixture `packages/blueprint/src/fixtures/ecommerce/*` để mock phủ trường mới.
- [ ] Cập nhật renderer/scaffold/test compiler dùng trường mới; validator kiểm trường mới (tham chiếu, rỗng, mơ hồ).
- [ ] Agent cần sinh trường mới → áp skill `llm-agents` (tăng `PROMPT_VERSIONS`).
- [ ] Đổi stack pack → tăng version trong `pack.json`; giữ R-VER-1; không đặt `verified: true` khi chưa chạy reference app.
- [ ] Tên file sinh ra không xung đột hoa/thường (R-GEN-2), không chứa `..`.
- [ ] Cập nhật README (số liệu gói mẫu) nếu thay đổi.

## Xác minh
`npm run build:packages && npm test` (golden test tất định) → `npm run golden` → đọc report: 0 lỗi validator; so danh sách file/số test với lần trước và giải thích chênh lệch. Đổi lớn ở scaffold → giải nén gói mẫu và chạy thật `npm install → lint → typecheck → build → test`.
