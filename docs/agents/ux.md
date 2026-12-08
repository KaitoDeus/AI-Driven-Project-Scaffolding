# Agent UX/UI (`ux`)

> File sinh tự động từ `packages/core/src/team/profiles.ts` (`npm run agents:doc`). Không sửa tay.

## Vai trò

Vẽ mockup HTML các trang chính theo bộ skill thiết kế đóng gói sẵn (taste, frontend-design, ui-ux-pro-max, accessibility) và 12 quy tắc AIPSO (vẽ đúng route, khối, testid của thiết kế), tự chụp bằng Edge/Chrome có sẵn, nhìn ảnh để sửa, trình 3 hướng phong cách cho người dùng duyệt.

## Chạy bằng

LLM (model chọn riêng)

## Đọc

`proposal`, `spec`, `domain`, `acceptance`, `review`, `uiBrief`, `uiApproval`

## Ghi (chỉ Agent này được ghi)

`uiBrief`, `uiDirection`, `ui`

## Luồng xử lý

1. Code rút bản tóm tắt giao diện (ui-brief) từ spec, mô hình nghiệp vụ, tiêu chí chấp nhận: vai trò, luồng màn hình, trường, trạng thái, tên dự án. Chỉ chạy khi phân tích đã ổn định (G1 đạt, không còn phiếu mở) và Phản biện đã kiểm sức chịu kiến trúc. Đổi câu chữ requirement không đổi ui-brief nên không vẽ lại.
2. Code chia 3 hướng bằng draw.mjs của taste và tra ui-ux-pro-max (bảng màu, cặp font, quy tắc UX theo loại sản phẩm) bằng TypeScript; AI viết ý tưởng mỗi hướng và chọn hướng đề xuất kèm một câu lý do.
3. Vẽ trang đại diện ở 3 hướng (song song): nguyên văn skill bước vẽ + 12 quy tắc AIPSO; AI trả HTML trong khối code, trần 64k token ra.
4. Code chụp 390, 768, 1440 px và đo bằng inspect.mjs + cổng AIPSO (tên dự án, hình từng đối tượng, nút chính trong màn đầu, đủ requirement của trang, số liệu khớp). Trượt thì gửi ảnh + báo cáo đo cho AI sửa (bước tự rà chỉ nạp skill rà soát), tối đa 2 vòng.
5. Dừng ở M11: người dùng xem ảnh trong webview hoặc mở trình duyệt, chọn hướng hoặc gõ yêu cầu sửa (yêu cầu là dữ liệu, không bỏ quy tắc); vẽ các trang còn lại theo hướng đã chọn, sửa theo phần đổi (gửi HTML cũ + thay đổi).

## Cổng kiểm

- inspect.mjs 0 FAIL ở 3 kích thước; đạt cổng AIPSO; người dùng đã duyệt (trừ khi bật "Tự dùng giao diện đề xuất").

## Khi trượt

- Cổng trượt thì Agent tổng giao làm lại theo nấc mạnh dần: tự sửa theo lỗi cổng (2 vòng), phân tích nguyên nhân gốc, model mạnh hơn, chia nhỏ việc (FR-43).

## Phiếu

- Thấy lỗi trong dữ liệu của Agent khác thì gửi phiếu cho Agent sở hữu, không tự vá (sửa tại nguồn).

## Song song

3 hướng vẽ song song; song song với Agent Kiến trúc.

## Mục SRS

FR-68, FR-69, FR-70
