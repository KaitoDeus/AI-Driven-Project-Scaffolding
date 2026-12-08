---
name: postgres-performance
description: Tối ưu PostgreSQL qua Prisma 7 - index (khóa ngoại, cột lọc, sắp xếp), tránh N+1, phân trang, giao dịch ngắn, khóa và kết nối. Dùng khi tạo/sửa model trong prisma/schema.prisma, viết truy vấn danh sách/tìm/lọc trong service, đếm hoặc thống kê, hoặc khi truy vấn chậm.
license: MIT
---

# Skill: postgres-performance (PostgreSQL 16 + Prisma 7)

Rút gọn từ `supabase-postgres-best-practices` v1.1.1 (Supabase, MIT, xem `LICENSE`). Bỏ phần RLS, Supabase Auth, phân vùng bảng và tính năng nâng cao vì khung không dùng. Luật gốc viết bằng SQL; cột "Prisma" dưới đây chỉ cách áp.

`rules/database.md` và `docs/DATABASE.md` thắng khi khác với skill này.

## Khi nào đọc luật nào

| Việc | Đọc | Prisma |
|---|---|---|
| Thêm quan hệ | `references/schema-foreign-key-indexes.md` | Postgres không tự index khóa ngoại: thêm `@@index([fooId])` cho mỗi cột `fooId` |
| Lọc / sắp xếp theo cột | `query-missing-indexes.md`, `query-composite-indexes.md` | `@@index([status, createdAt])` đúng thứ tự: cột lọc bằng trước, cột sắp xếp sau |
| Lọc theo một giá trị hay gặp | `query-partial-indexes.md` | Prisma chưa khai được partial index: thêm bằng migration SQL, ghi vào `DECISIONS.md` |
| Danh sách có quan hệ | `data-n-plus-one.md` | Một truy vấn với `include`/`select` lồng; cấm gọi `findUnique` trong vòng lặp |
| Danh sách | `data-pagination.md` | Luôn có `take` (mặc định theo `PaginationQueryDto`); bảng lớn dùng `cursor` thay `skip` sâu |
| Ghi nhiều dòng | `data-batch-inserts.md`, `data-upsert.md` | `createMany`, `upsert`; không `create` trong vòng lặp |
| Kiểm điều kiện rồi ghi (sức chứa, tồn kho, chuyển trạng thái) | `lock-short-transactions.md`, `lock-skip-locked.md`, `lock-deadlock-prevention.md` | `prisma.$transaction` ngắn, đọc-kiểm-ghi trong cùng giao dịch; cập nhật có điều kiện (`updateMany` với `where` trạng thái cũ) để tránh hai người cùng ghi |
| Kiểu cột, ràng buộc | `schema-data-types.md`, `schema-constraints.md`, `schema-primary-keys.md` | Kiểu và độ dài cột đúng `docs/DATABASE.md` (`@db.VarChar(n)`…); ràng buộc ở DB, không chỉ ở DTO |
| Chỉ chọn cột cần | `query-covering-indexes.md` | `select` thay vì trả cả bản ghi cho danh sách |
| Truy vấn chậm | `monitor-explain-analyze.md` | `prisma.$queryRaw` với `EXPLAIN ANALYZE` khi debug; không để lại trong code |
| Kết nối | `conn-pooling.md`, `conn-limits.md` | Một `PrismaService` dùng chung (đã có trong khung); không tạo `PrismaClient` mới |

## Kiểm trước khi xong task
- Mỗi khóa ngoại và mỗi cột trong `where`/`orderBy` của danh sách có index.
- Không có truy vấn trong vòng lặp; danh sách nào cũng có `take`.
- Sửa schema thì chạy `npm run db:migrate` rồi `npm run db:reseed` (không chạy `db:reset`).
