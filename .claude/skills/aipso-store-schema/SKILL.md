---
name: aipso-store-schema
description: Áp dụng khi đổi kiểu dữ liệu ghi vào .aipso/ của dự án (packages/contracts/src/extension: store.ts, artifacts.ts, team.ts) hoặc cách AipsoStore đọc/ghi, sao lưu.
---

# Dữ liệu .aipso/ (kho dữ liệu chung của đội Agent)

## Checklist
- [ ] Mỗi loại dữ liệu có zod schema trong `packages/contracts/src/extension/` và một Agent sở hữu (SRS mục 2.2); đường dẫn khai báo ở `ARTIFACT_PATHS` / `STORE_PATHS`.
- [ ] Đổi shape mà dự án cũ vẫn mở được: trường mới dùng `.default()`/`.optional()`. Không đọc được nữa thì tăng `STORE_SCHEMA_VERSION` và viết bước chuyển dữ liệu cũ, có test.
- [ ] Ghi an toàn: file tạm rồi `rename` (AipsoStore.writeJson), có `run.lock` khi đội Agent đang chạy.
- [ ] Artifact có `meta` (owner, inputs hash, runId); đổi cách tính hash thì chạy tiếp từ checkpoint vẫn đúng.
- [ ] Không có bí mật trong `.aipso/` (SRS mục 6.2); sao lưu vào globalStorage vẫn chạy.
- [ ] Không xóa `.aipso/` hay thư mục dự án của người dùng khi chưa được hỏi.

## Xác minh
Test đọc dữ liệu cũ (fixture JSON phiên bản trước) + test ghi/đọc lại; `npm test -w aipso` và `npm test -w @aipso/contracts`.
