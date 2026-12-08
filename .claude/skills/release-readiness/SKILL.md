---
name: release-readiness
description: Áp dụng trước khi báo hoàn tất một việc lớn hoặc đề xuất phát hành bản AIPSO mới.
---

> Spec liên quan: `spec/06-definition-of-done.md`, `docs/QUALITY_GATES.md`
# Release readiness

Mỗi mục ghi `PASS | FAIL | BLOCKED | NOT RUN` + evidence (lệnh, output tóm tắt, đường dẫn file).

| Check | Trạng thái | Evidence |
|---|---|---|
| `npm ci` | | |
| Typecheck | | |
| Unit + golden (`npm test`) | | |
| Gói mẫu + validator 0 lỗi (`npm run golden`) | | |
| Gói mẫu build được (install → lint → typecheck → build → test) | | |
| Build monorepo (`npm run build`) | | |
| Migration lên DB trống | | |
| Luồng mock end-to-end qua web (`/new` → phân tích → khóa stack → tải ZIP) | | |
| Screenshot 3 viewport đã xem | | |
| Accessibility | | |
| Không secret trong repo / gói | | |
| `PROMPT_VERSIONS` đã tăng cho prompt đổi | | |
| Tương thích ngược (project/Blueprint cũ vẫn mở được) | | |
| Docs khớp code (README, `docs/`, `spec/`) | | |

## Quy tắc
- Bước bị bỏ qua = `NOT RUN`, không phải PASS.
- Không ghi "sẵn sàng" khi còn FAIL/BLOCKED/NOT RUN ở mục thiết yếu.
- Báo cáo theo mẫu 10 mục trong `spec/06-definition-of-done.md`.
