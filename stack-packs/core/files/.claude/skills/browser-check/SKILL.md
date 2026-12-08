---
name: browser-check
description: Mở web đang chạy bằng agent-browser (Chrome qua CDP), đi theo luồng màn hình, bấm thử như người dùng, đọc lỗi trên trang và chụp ảnh làm bằng chứng vào docs/evidence/. Dùng ở cuối task module có trang và ở task Tích hợp, sau khi lint/typecheck/test đã đạt, để tự thấy lỗi giao diện mà test chưa bắt rồi sửa ngay.
---

# Skill: browser-check (agent-browser 0.36.0)

Kiểm thăm dò trên web thật, **không thay** bộ nghiệm thu Playwright trong `acceptance/` (bộ đó vẫn là điều kiện xong chính thức). Dựa trên [agent-browser](https://skills.sh/vercel-labs/agent-browser/agent-browser) của Vercel Labs; `scripts/browser.mjs` chốt phiên bản 0.36.0 (quyền Claude Code chỉ cho đúng lệnh `node scripts/browser.mjs`).

## Chuẩn bị
1. Web phải đang chạy: `npm run dev:all` chạy nền (FE :3000, BE :4000), `GET /api/health` trả `ok`.
2. Đặt tên phiên riêng, dùng ở **mọi** lệnh: `--session khung-check` (phiên mặc định dùng chung với agent khác).
3. Luôn gọi qua `node scripts/browser.mjs`, không gọi `npx agent-browser` trực tiếp: lệnh `open` bật trình duyệt chạy nền giữ đầu ra, gọi thẳng sẽ treo; script trả kết quả ngay khi lệnh xong.
4. Lần đầu báo không có trình duyệt: chạy `node scripts/browser.mjs install` một lần. Vẫn lỗi (máy không có Chrome, không có mạng) thì bỏ qua skill này, ghi "Kiểm trên trình duyệt: chưa chạy (lý do)" vào `docs/HDSD.md` và đi tiếp.

## Vòng kiểm một luồng
Luồng lấy từ `docs/FRONTEND.md` (route, testid) và kịch bản Given/When/Then nếu có.

```bash
node scripts/browser.mjs --session khung-check open http://localhost:3000/<route>
node scripts/browser.mjs --session khung-check snapshot -i        # cây phần tử có mã @e1, @e2…
node scripts/browser.mjs --session khung-check fill @e3 "giá trị"
node scripts/browser.mjs --session khung-check click @e5
node scripts/browser.mjs --session khung-check snapshot -i        # chụp lại cây sau mỗi lần trang đổi
node scripts/browser.mjs --session khung-check screenshot docs/evidence/<luồng>-<bước>.png
node scripts/browser.mjs --session khung-check close              # luôn đóng khi xong
```

- Ưu tiên `snapshot -i` để xem trang (ít token); chỉ `screenshot` để lưu bằng chứng.
- Mã `@eN` hết hiệu lực khi trang chuyển: chụp lại cây trước khi bấm tiếp. Trang chưa có phần tử mong đợi thì `wait --text "<chữ mong đợi>"` rồi chụp lại.
- Đăng nhập bằng tài khoản dùng thử trong `README.md`; không nhập dữ liệu thật.

## Thấy gì thì sửa
| Thấy | Làm |
|---|---|
| Trang trắng, lỗi 404/500, phần tử thiếu testid theo `docs/FRONTEND.md` | Sửa code FE/BE trong vùng sở hữu của task, chạy lại lint/typecheck/test, kiểm lại luồng |
| Thông báo khác nguyên văn `docs/REQUIREMENTS.md` | Sửa chuỗi trong code cho đúng nguyên văn |
| Lệch giao diện so với `docs/DESIGN.md` / mockup trong `docs/mockups/` | Sửa CSS/component theo DESIGN.md |
| Lỗi do test hoặc tài liệu | Không sửa test hay docs; ghi vào `DECISIONS.md` |

## Bằng chứng
- Ảnh đặt tên `docs/evidence/<luồng>-<số bước>-<mô tả ngắn>.png`, mỗi luồng chính ít nhất ảnh đầu và ảnh kết quả.
- `docs/HDSD.md` dẫn tới ảnh theo từng bước hướng dẫn.
- Không chụp màn hình có mật khẩu hay khóa bí mật.
