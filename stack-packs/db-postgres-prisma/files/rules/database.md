# rules/database.md – Prisma + PostgreSQL

1. `schema.prisma` khớp **tuyệt đối** DATABASE.md: tên model, cột, kiểu, null, default, unique, index, onDelete.
2. Map tên bảng snake_case số nhiều bằng `@@map("products")`; cột giữ camelCase.
3. Tiền là `Int` (VND), không dùng Float/Decimal.
4. Email lưu chữ thường (chuẩn hóa trong service trước khi lưu và trước khi tìm).
5. Mọi thay đổi schema qua migration (`prisma migrate dev --name <mô tả>`); không sửa migration đã tạo.
6. Seed (`prisma/seed.ts`) đúng bảng Seed; idempotent; mật khẩu băm bằng cùng hàm của AuthService.
7. `db:reseed`: `TRUNCATE ... RESTART IDENTITY CASCADE` toàn bộ bảng rồi seed – dùng cho test.
8. Truy vấn danh sách luôn có `take`/`skip`; tìm kiếm tên dùng `contains` + `mode: 'insensitive'`.
9. Không dùng raw SQL trừ lệnh TRUNCATE của reseed; nếu cần raw thì dùng tham số hóa (`$queryRaw` template), không nối chuỗi.
10. Mỗi khóa ngoại có `@@index([...Id])` (Postgres không tự tạo); cột dùng trong `where`/`orderBy` của danh sách có index, nhiều cột thì index ghép đúng thứ tự (lọc bằng trước, sắp xếp sau).
11. Không truy vấn trong vòng lặp (N+1): lấy quan hệ bằng `include`/`select` lồng; ghi nhiều dòng bằng `createMany`.
12. Kiểm điều kiện rồi ghi (sức chứa, tồn kho, chuyển trạng thái) nằm trong một `prisma.$transaction` ngắn; cập nhật trạng thái dùng `updateMany` có điều kiện trạng thái cũ trong `where` để hai người cùng bấm không ghi đè nhau.
13. Chi tiết và ví dụ: skill `postgres-performance`.
