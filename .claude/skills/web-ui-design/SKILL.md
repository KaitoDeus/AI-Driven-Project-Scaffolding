---
name: web-ui-design
description: Áp dụng khi thiết kế hoặc sửa trang/component của apps/web (danh sách dự án, /new, trang dự án, dashboard). Giao diện công cụ rõ ràng, đủ trạng thái, dùng token và component có sẵn.
---

> Spec liên quan: `spec/05-ui-quality-and-testing.md`
# Frontend design — AIPSO web

## Checklist
- [ ] Việc chính của màn hình nổi bật nhất (vd. `/new`: điền ý tưởng → "Phân tích yêu cầu"; trang dự án: câu hỏi cần trả lời / tiến độ / tải ZIP).
- [ ] Dùng component trong `apps/web/src/components/ui.tsx` và token trong `apps/web/src/styles.css`; trước khi tạo component mới, tìm xem đã có chưa. Không mã màu rời rạc.
- [ ] Form dài chia nhóm có tiêu đề đánh số; mỗi trường có nhãn + gợi ý + lỗi đúng ô.
- [ ] Nhóm lựa chọn (stack, preset, tính năng) là nút toggle có `aria-pressed`, trạng thái chọn không chỉ bằng màu.
- [ ] Đủ trạng thái: loading, rỗng, lỗi, thành công; run hiện tiến độ thật.
- [ ] Mọi nút có hành vi thật hoặc disabled + lý do.
- [ ] Logic (gọi API, map lỗi) ở `lib/` hoặc hook, không nhồi vào JSX.
- [ ] Responsive 390 / 768 / 1440.
- [ ] Không gắn mác dữ liệu demo như dữ liệu thật (nút "Điền mẫu" ghi rõ là mẫu).

Theo `CLAUDE.md` toàn cục: kết hợp `ui-ux-pro-max` (chọn style/palette — chỉ script tìm kiếm local) + skill toàn cục `frontend-design` khi có redesign; giữ token/component hiện có nếu không được yêu cầu redesign. Code React → gợi ý `react-best-practices`.

## Xác minh
Sau khi sửa → chạy skill `ui-implementation-and-screenshot-review`. Không báo xong khi chưa xem ảnh thật.
