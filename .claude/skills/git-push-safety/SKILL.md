---
name: git-push-safety
description: BẮT BUỘC trước mọi lần git push / gh repo create, cho cả repo AIPSO lẫn web do Build Agent sinh ra. Quét bí mật (API key, mật khẩu, .env, khóa riêng), đặt tên repo và description chuẩn, ghi lịch sử vào history/<repo>/.
---

# Đẩy lên GitHub an toàn

Có 2 loại repo, đều **private**:

| Loại | Tên repo | Nguồn |
|---|---|---|
| Mã nguồn đề tài | `ai-driven-project-scaffolding` | `D:\aipso\aipso-app` |
| Web sinh ra | `<slug>-aipso` (mỗi dự án 1 repo) | `BUILDS_DIR/<slug>-<runId8>` |

## Quy trình (theo đúng thứ tự, không bỏ bước)

1. **Kiểm tra đăng nhập:** `gh auth status`. Nếu chưa đăng nhập, **dừng lại** và bảo người dùng tự chạy `! C:\tools\gh\bin\gh.exe auth login`. Không bao giờ hỏi token, không ghi token vào file, URL hay lệnh.
2. **`.gitignore` đủ chặn:** phải có `.env`, `.env.*` (trừ `!.env.example`), `*.pem`, `*.key`, `id_rsa*`, `.npmrc`, `.claude/settings.local.json`, `node_modules/`, `dist/`. Repo AIPSO có thêm `runs/`, `.golden/`. Web sinh ra có thêm `.metrics/`, `playwright-report/`, `test-results/`.
3. **Stage rồi xem danh sách:** `git add -A`, sau đó `git status --porcelain`. Đọc danh sách file sẽ đẩy, file nào lạ thì hỏi.
4. **Quét bí mật:** `node scripts/secret-scan.mjs <thư mục repo>`. Web sinh ra chưa có script này, nên chạy bản của AIPSO: `node D:\aipso\aipso-app\scripts\secret-scan.mjs <thư mục web>`.
   - Thoát **1** thì **DỪNG, KHÔNG ĐẨY**. Báo người dùng danh sách phát hiện (script chỉ in 4 ký tự đầu, không in giá trị) và cách xử lý.
   - Chỉ được thêm `secret-scan:allow` khi chắc chắn là dữ liệu demo (seed, `.env.example`), và phải ghi lý do vào `DECISIONS.md` hoặc `history/<repo>/HISTORY.md`.
   - Nếu bí mật **đã nằm trong một commit cũ**, xóa ở commit mới là không đủ. Báo người dùng thu hồi hoặc đổi key ngay, và không đẩy lịch sử đó.
5. **Xác nhận lần đầu:** lần đẩy đầu tiên của mỗi repo phải hỏi người dùng. Đưa ra tên repo, description, chế độ private, số file và kết quả quét. Các lần sau với cùng repo thì không cần hỏi lại, trừ khi kết quả quét có thay đổi bất thường.
6. **Tạo repo + đẩy:**
   ```bash
   gh repo create <tên> --private --description "<description>" --source . --remote origin --push
   gh repo edit <chủ>/<tên> --add-topic <topic1> --add-topic <topic2> ...
   ```
   Repo đã tồn tại thì chỉ chạy `git push`. **Cấm** `--force` trên nhánh `main`.
7. **Ghi lịch sử:** cập nhật `history/<tên repo>/HISTORY.md` và bảng chỉ mục trong `HISTORY.md` gốc (xem bên dưới).

## Quy tắc đặt tên repo

- Chỉ gồm chữ thường `a-z`, số và dấu `-`. Không dấu tiếng Việt, không khoảng trắng, không `_`. Tối đa **50 ký tự**.
- Mã nguồn đề tài: `ai-driven-project-scaffolding`. Tên này lấy từ tên đề tài *AI-Driven Project Scaffolding from Software Requirements* (bỏ phần `from-software-requirements` để không quá 50 ký tự).
- Web sinh ra: `blueprint.project.slug` + `-aipso` (slug đã là ASCII kebab-case). Ví dụ "Quán Cà Phê Online" thành `quan-ca-phe-online-aipso`.
- Trùng tên (`gh repo view` tồn tại và không phải repo của chính dự án này) thì chèn số trước hậu tố: `quan-ca-phe-online-2-aipso`, `-3-aipso`… Không thêm ngày tháng vào tên; ngày ghi trong history.
- Nhánh mặc định: `main`. Commit message theo dạng `feat: …`, `fix: …`, `chore: …`, `docs: …`, nội dung tiếng Việt.

## Mẫu description (≤ 350 ký tự, tiếng Việt, không emoji)

- **Repo mã nguồn đề tài (`ai-driven-project-scaffolding`):**
  `AIPSO – AI-driven Project Scaffolding Orchestrator. Đề tài 4 (Nhóm 4): từ yêu cầu phần mềm, đội Agent AI tự viết requirements, dựng khung, code và kiểm thử để ra website chạy được.`
  Topics: `ai-agents`, `claude-code`, `multi-agent`, `scaffolding`, `spec-driven-development`, `nestjs`, `react`, `typescript`.
- **Web sinh ra:**
  `<Tên dự án> – <N> chức năng (<vai trò, cách nhau bởi dấu phẩy>). React + NestJS + PostgreSQL.`
  Ví dụ: `Quán Cà Phê Online – 20 chức năng (khách, nhân viên, quản lý). React + NestJS + PostgreSQL.`
  Topics: `aipso-generated`, `react`, `nestjs`, `postgresql`, `prisma`, `typescript`.
  Lấy `<Tên dự án>` (giữ nguyên tiếng Việt có dấu), `<N>` và các vai trò từ `blueprint.json`. **Không** ghi "sinh bởi AIPSO" hay kết quả nghiệm thu trong description. Kết quả nghiệm thu chỉ ghi ở `history/<repo>/HISTORY.md`.

## Lịch sử: mỗi dự án sinh ra một thư mục riêng

```
history/
├── README.md                         cách tổ chức (file này mô tả)
└── <slug>-aipso/                     1 thư mục / 1 web sinh ra (tên = tên repo)
    ├── HISTORY.md                    nhật ký theo ngày: sinh gói, build, nghiệm thu, đẩy GitHub, sự cố
    └── build-report.json             bản sao .metrics/build-report.json của lần build gần nhất
```

- `HISTORY.md` gốc của AIPSO chỉ ghi việc của đề tài, kèm **bảng chỉ mục** "Dự án sinh ra" với các cột: Tên · Repo · Thư mục history · Lần build gần nhất · Nghiệm thu.
- Mỗi mục trong `history/<repo>/HISTORY.md` ghi: ngày, runId (8 ký tự), việc, kết quả số liệu (thời gian, token, chi phí, test x/y), link repo/commit. Không ghi token, mật khẩu, đường dẫn có tên người dùng.

## Xác minh
- `node scripts/secret-scan.mjs .` thoát 0 ngay trước lệnh push. Dán dòng kết quả vào báo cáo cho người dùng.
- Sau khi đẩy, `gh repo view <chủ>/<tên> --json visibility,description` phải trả `PRIVATE` và đúng description.
