---
name: react-performance
description: Hiệu năng React 19 + Vite cho frontend của khung - tránh fetch nối đuôi, chia nhỏ bundle theo route, tránh render lại thừa, xử lý danh sách dài. Dùng khi viết hoặc sửa trang, component, hook lấy dữ liệu, hoặc khi trang chậm.
license: MIT
---

# Skill: react-performance (React 19 + Vite + TanStack Query)

Rút gọn từ `vercel-react-best-practices` v1.0.0 (Vercel, MIT, xem `LICENSE`). Bỏ luật server/Next.js (server components, server actions, hydration, SWR) vì khung là SPA Vite, lấy dữ liệu bằng TanStack Query.

`rules/frontend.md`, `docs/FRONTEND.md` và `docs/DESIGN.md` thắng khi khác với skill này.

## Ưu tiên theo mức ảnh hưởng

| Mức | Nhóm | Luật (`rules/`) | Áp vào khung |
|---|---|---|---|
| 1 | Không fetch nối đuôi | `async-parallel.md`, `async-dependencies.md`, `async-defer-await.md` | Các `useQuery` độc lập chạy song song; không đợi query này xong mới bật query kia khi không phụ thuộc |
| 2 | Bundle nhỏ | `bundle-dynamic-imports.md`, `bundle-barrel-imports.md`, `bundle-conditional.md` | Route đã `lazy()` trong `router.tsx`, giữ nguyên; import trực tiếp file, không qua barrel `index.ts` lớn |
| 3 | Render lại thừa | `rerender-*.md` | Tính giá trị dẫn xuất khi render (không `useEffect` + `setState`); không khai component trong component |
| 4 | Hiển thị | `rendering-conditional-render.md`, `rendering-usetransition-loading.md`, `rendering-content-visibility.md` | Danh sách dài dùng phân trang của API; trạng thái đang tải theo `docs/DESIGN.md` |
| 5 | JS | `js-*.md` | `Map`/`Set` cho tra cứu trong vòng lặp; gộp `filter().map()` |
| 6 | Trình duyệt | `client-event-listeners.md`, `client-passive-event-listeners.md`, `client-localstorage-schema.md` | Dọn listener trong cleanup; localStorage có phiên bản schema |

TanStack Query đã khử trùng request: dùng chung `queryKey` cho cùng dữ liệu thay vì tự cache.

## Kiểm trước khi xong task
- Trang không gọi API nối đuôi khi không cần.
- Không có `useEffect` chỉ để đồng bộ state dẫn xuất.
- `npm run build` không cảnh báo chunk lớn bất thường.
