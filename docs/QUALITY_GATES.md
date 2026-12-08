# Quality gates

> Trạng thái: **phản ánh code** (2026-12-07, nhánh `feat/S2-19-toi-uu-build`, tối ưu Build Agent). Bước bỏ qua = `NOT RUN`, không phải PASS. Không tắt/sửa test để xanh.

| # | Gate | Lệnh | Local (2026-12-07) | CI |
|---|---|---|---|---|
| 1 | Install bằng lockfile | `npm ci` | NOT RUN – không đổi package nào; để CI chạy | Job `kiem-tra`, `windows` chạy khi mở PR |
| 2 | Format | — | Chưa có công cụ (chỉ `.editorconfig`) | — |
| 3 | Lint + ranh giới package | `npm run lint` | PASS – thoát 0 | Có |
| 4 | Typecheck | `npm run typecheck` | PASS – thoát 0 | Có |
| 5 | Unit + độ phủ | `npm run test:coverage` | PASS – 102 file, 787/787 test; độ phủ 91,79% câu lệnh / 80,36% nhánh (đợt 2: cổng 5432, UX vẽ theo thiết kế, chọn mẫu kiến trúc, token cả dự án, Agent đang làm). Test mới: gói ngữ cảnh (`build-context.test.ts`, cả BR lấy từ Mô hình nghiệp vụ), áp giao diện M11 lúc build (chưa duyệt hoặc `index.css` người dùng tự viết thì không đụng), nền tảng mỗi task một phiên (xong task mới sang phiên mới, chạy tiếp đúng task đang dở, task chưa xong tiếp đúng phiên), G4 lỗi vẫn tiếp đúng phiên, system prompt ở mọi lượt, token cache, BR vào REQUIREMENTS.md, M4/Dashboard token mới | Có |
| 6 | Gói mẫu + validator | `npm run golden` | PASS – Validator 0 lỗi, 0 cảnh báo (gói CLI không có theme, BR: giữ nguyên preset) | Có |
| 7 | Build package | `npm run build:packages` | PASS – thoát 0 | Có |
| 7b | Đóng gói extension | `npm run package:ext` | PASS – `dist/aipso.vsix` 135 file, 2,52 MB | Có |
| 7c | Gọi Claude Code thật với đối số mới | `claude -p --append-system-prompt …`, `--allowedTools "Bash(npm run:*),Bash(tail:*)"` | PASS – Claude Code 2.1.336: mã trong system prompt nối thêm tới được model; `npm run hello 2>&1 \| tail -n 5` chạy được, không bị từ chối quyền | Không (cần đăng nhập Claude) |
| 7d | Build thật sau tối ưu | M4 "Build đủ chức năng" | PASS (người dùng chạy 07/12, đề Quán Cà Phê Online, song song 3 worker): 5/5 phần đạt G4, 0 vòng sửa; 363 nghìn token mới vào, 139 nghìn ra, 9,7 triệu đọc cache. Lộ L-12 và lệch mockup, đã sửa; chưa chạy lại sau khi sửa | Không |
| 7e | Gói ngữ cảnh từ khung thật | sinh từ khung Cà Phê Mộc 06/12 (chỉ đọc) | PASS – 4 phần: nền tảng 29,9k, ordering 27,0k, order-management 28,5k, tích hợp 10,2k ký tự (tài liệu khung khoảng 120k ký tự); đủ 15 quy tắc BR (ordering BR-01–10, order-management BR-11–15) | — |
| 8 | Migration lên DB trống | `npm run db:up && npm run db:migrate` | NOT RUN – AIPSO extension không dùng Postgres | — |
| 9 | Screenshot | xem `SCREENSHOT_POLICY.md` | NOT RUN – M3 đổi (Agent đang làm, token cả dự án, nút chọn mẫu kiến trúc), M4 khối build xong; có test render, chưa chụp | — |
| 10 | Gói đầu ra build được | giải nén gói mẫu → `npm install && npm run lint && npm run typecheck && npm run build && npm test` | NOT RUN – `index.css` đổi màu theo theme khi có M11; gói mẫu CLI không đổi | — |
| 11 | Dependency audit | `npm audit --omit=dev --audit-level=high` | NOT RUN lần này – không đổi package | — |
| 12 | Quét bí mật trước khi đẩy | `node scripts/secret-scan.mjs .` | NOT RUN – chưa đẩy | — |

## Còn thiếu
- Prettier (`format:check`).
- Build thật lại một đề để đo token sau tối ưu (7d).
- Test cho `saveSetting` (M12) và chạy thử M12 trong VS Code thật.
