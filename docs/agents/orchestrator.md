# Agent tổng (`orchestrator`)

> File sinh tự động từ `packages/core/src/team/profiles.ts` (`npm run agents:doc`). Không sửa tay.

## Vai trò

Lập lịch theo đồ thị, ưu tiên đường găng, giới hạn việc song song, kiểm cổng, tạm dừng và chạy tiếp, xử lý phiếu, theo dõi ngân sách người dùng đặt.

## Chạy bằng

Code (không dùng LLM)

## Đọc

–

## Ghi (chỉ Agent này được ghi)

–

## Luồng xử lý

1. Nhận kế hoạch (danh sách việc), kiểm: không trùng mã việc, mỗi artifact chỉ một việc ghi, đầu vào bắt buộc nào cũng có việc làm ra, không phụ thuộc vòng. Đầu vào không bắt buộc (của Agent tick thêm) có việc làm ra thì chờ, không có thì bỏ qua: bật/tắt Agent không phải sửa Agent tổng.
2. Tính đường găng và giao việc sẵn sàng theo thứ tự đó, không quá số việc song song.
3. Người dùng nhập skill muốn thêm ở M1: tìm trên skills.sh bằng code (npx skills find), lọc sai stack, dưới 1.000 lượt cài, xếp nguồn tin cậy trước; ghi spec/skills.json cho người dùng chọn ở M2. Mất mạng thì ghi lỗi, không dừng.
4. Trước mỗi việc so mã băm đầu vào và phiên bản prompt với artifact cũ; khớp thì bỏ qua (checkpoint).
5. Sau mỗi việc kiểm cổng (schema, hàm kiểm riêng); đạt thì ghi artifact kèm mã băm, trượt thì giao làm lại theo nấc; trượt mà việc đã mở phiếu thì chờ Agent sở hữu sửa, không tự làm lại.
6. Chuyển phiếu cho Agent sở hữu sửa, rồi chạy lại phần phụ thuộc.

## Cổng kiểm

- Mọi cổng của các bước đã chạy đều đạt; không còn phiếu nghiêm trọng mở.

## Khi trượt

- Lỗi kế hoạch hoặc lỗi kho dữ liệu: dừng lần chạy, báo lỗi.
- Chạm ngân sách người dùng đặt: tạm dừng, chạy tiếp được.
- Hết hạn mức gói Claude hoặc mất mạng: tạm dừng ngay, không tính lần thử; biết giờ mở lại thì extension tự chạy tiếp lúc đó (khi cửa sổ còn mở).

## Phiếu

- Nhận mọi phiếu, chuyển cho Agent sở hữu artifact bị báo lỗi, đóng phiếu khi Agent đó qua cổng.

## Song song

Không chạy song song; điều phối các Agent khác chạy song song.

## Mục SRS

FR-08, FR-14, FR-35, FR-43, FR-58, NFR-10

## Vòng điều phối

1. Kiểm kế hoạch: không trùng mã việc, mỗi loại artifact chỉ một việc được ghi (song song có khóa), đầu vào nào cũng có việc làm ra, không phụ thuộc vòng.
2. Tính đường găng: việc có chuỗi phụ thuộc phía sau dài hơn chạy trước; bằng nhau thì bước sớm hơn trước. Chạy tối đa 4 việc cùng lúc.
3. Checkpoint: trước mỗi việc so mã băm các đầu vào với `meta.inputs` của artifact cũ, kiểm `meta.hash` khớp dữ liệu và không còn phiếu mở gửi việc đó; đủ cả ba thì bỏ qua việc.
4. Giao việc cho Agent với đầu vào, lần thử, nấc làm lại và phản hồi (lỗi cổng lần trước, phiếu mở gửi việc này).
5. Cổng sau mỗi Agent: kiểm schema zod rồi hàm kiểm riêng. Đạt thì ghi artifact `{ meta, data }` (ghi tạm rồi đổi tên) và đóng phiếu đã gửi việc này. Trượt (kể cả Agent ném lỗi) thì giao làm lại.
6. Nấc làm lại (FR-43), không giới hạn mặc định; chỉ dừng khi chạm ngân sách người dùng đặt (tạm dừng, chạy tiếp được):

| Lần thử | Nấc |
|---|---|
| 1 | `normal` |
| 2–3 | `fix-from-log` |
| 4 | `root-cause` |
| 5 | `stronger-model` |
| từ 6 | `split` |

7. Sửa tại nguồn: phiếu mở gửi một việc đã xong thì việc đó chạy lại với phiếu trong phản hồi, các việc phía sau chạy lại nếu đầu vào đổi. Mỗi việc nhận tối đa 2 vòng phiếu (phiếu của Phản biện và của G1 chỉ 1 vòng), tính cả vòng đã dùng ở lần chạy trước kể từ lần chốt M2 (Chạy tiếp không mở vòng mới). Hết vòng: phiếu thường được ghi nhận (đóng, `resolution: accepted`); phiếu `critical` thì tạm dừng để người dùng quyết ở chế độ Có điểm duyệt (bấm Chạy tiếp là chấp nhận), hoặc ghi nhận rồi đi tiếp ở chế độ Agent tự quyết.
8. Gặp 429: chờ theo thời gian lỗi báo (mặc định 60 giây), giảm số việc song song đi 1 (tối thiểu 1), không tính lần thử.
9. AI không dùng được (chưa cài hoặc chưa đăng nhập Claude Code, sai API key, model không dùng được, model từ chối, hết hạn mức gói Claude, mất mạng): tạm dừng ngay, không tính lần thử, báo người dùng cần làm gì; sửa xong bấm Chạy tiếp. Hết hạn mức mà CLI báo giờ mở lại thì extension tự chạy tiếp sau giờ đó 1 phút (khi cửa sổ còn mở, đúng dự án, không có lần chạy khác); bấm Hủy tự chạy để bỏ.
10. Gọi AI qua cầu nối: model theo Settings `aipso.models.<agent>` và gói nhanh; nấc `stronger-model` và `split` dùng model cấp kế tiếp trong bảng năng lực; cùng model, phiên bản prompt và đầu vào thì dùng lại kết quả trong cache (không tốn token); đầu ra bị cắt thì tính là trượt lần thử; mỗi lời gọi ghi một dòng `runs/<id>/calls.jsonl` (model, phiên bản prompt, token, không có nội dung prompt).
11. Tạm dừng: không giao việc mới, việc đang chạy làm xong. Chạy tiếp là lần chạy mới, phần đã đạt được bỏ qua nhờ checkpoint. Mặc định dừng sau bước Dựng khung; bước Build chỉ chạy khi người dùng yêu cầu.

Các nấc: `normal`, `fix-from-log`, `root-cause`, `stronger-model`, `split`.
