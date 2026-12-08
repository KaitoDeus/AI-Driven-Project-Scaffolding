# Scaffold (`scaffold`)

> File sinh tự động từ `packages/core/src/team/profiles.ts` (`npm run agents:doc`). Không sửa tay.

## Vai trò

Dựng khung, file chung, harness, Spec Kit, PROMPT.md, TASKS.md.

## Chạy bằng

Code (không dùng LLM)

## Đọc

`module:*`, `architecture`, `ui`, `domain`, `spec`, `acceptance`

## Ghi (chỉ Agent này được ghi)

`scaffold`

## Luồng xử lý

1. Ghép Blueprint của các module và hệ thiết kế đã duyệt.
2. Sinh khung theo mẫu kiến trúc: thư mục theo module, schema và migration, phân quyền, trạng thái, định tuyến, cấu hình phi chức năng, dữ liệu mẫu, CI/CD, tài liệu.
3. Sinh file chung (app.module, router, schema, seed) để worker không phải sửa; sinh harness và PROMPT.md, TASKS.md.
4. Mỗi file khung ghi mã requirement liên quan.
5. Sinh skill nghiệp vụ domain-rules từ quy tắc BR- và vòng đời ST- (theo cấu trúc skill-creator); lấy skill người dùng chọn từ skills.sh, quét mẫu nguy hiểm, chép vào .claude/skills/ và ghi vào CLAUDE.md.

## Cổng kiểm

- Tất định từng byte; mọi file qua Validator.

## Khi trượt

- Lỗi sinh khung là lỗi code của AIPSO: dừng và báo, không gọi LLM.

## Phiếu

- Không gửi phiếu; Validator và Agent sửa khung xử lý lỗi khung.

## Song song

Chạy bằng code.

## Mục SRS

FR-09, FR-10, FR-11, FR-12, FR-56
