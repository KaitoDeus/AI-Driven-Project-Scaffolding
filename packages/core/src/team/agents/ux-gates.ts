import type { PageCheck, UiBrief } from '@aipso/contracts';

/** Tiền sai định dạng: thiếu dấu chấm hàng nghìn, dấu phẩy, VNĐ, hoặc khoảng trắng trước đ. */
const BAD_MONEY = /\b\d{4,}\s*đ|\d{1,3}(,\d{3})+\s*đ|\d[\d.]*\s*VNĐ|\d{1,3}(\.\d{3})+\s+đ(?![\p{L}])/u;

/**
 * Cổng bằng code cho một trang mockup (quy tắc AIPSO đo được, spec mục 4b). Trả danh sách lỗi, rỗng là đạt.
 * Quy tắc 4 (yếu tố riêng ở chỗ đọc đầu) và 5 (finding một dòng) do AI tự chấm trên ảnh.
 */
export function pageGates(html: string, page: UiBrief['pages'][number], brief: UiBrief, check: PageCheck): string[] {
  const errs: string[] = [];
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const body = html.replace(/<head>[\s\S]*?<\/head>/i, '');
  if (!title.includes(brief.projectName) || !body.includes(brief.projectName)) errs.push(`1. Tên sản phẩm phải đúng tên dự án "${brief.projectName}" ở thanh trên và trong <title>.`);
  if (!/<svg[\s>]|<img[\s>]/i.test(body)) errs.push('2. Mỗi đối tượng người ta nhận ra bằng mắt cần hình riêng (<svg> vẽ trong file); trang chưa có hình nào.');
  if (check.primaryAboveFold === null) errs.push('3. Gắn data-primary vào nút chính của trang.');
  else if (!check.primaryAboveFold) errs.push('3. Nút chính (data-primary) phải nằm trong 900 px đầu ở 1440 px.');
  const missing = page.requirements.filter((r) => !new RegExp(`data-req=["']${r}["']`).test(html));
  if (missing.length) errs.push(`6. Thiếu điều khiển cho requirement ${missing.join(', ')}: gắn data-req lên phần tử làm chức năng đó.`);
  if (check.consoleErrors.length) errs.push(`7. Lỗi console khi mở trang (số liệu không khớp?): ${check.consoleErrors.slice(0, 3).join(' | ')}`);
  for (const f of check.fails) errs.push(`8–9. inspect/lint FAIL ${f}`);
  const money = body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').match(BAD_MONEY)?.[0];
  if (money) errs.push(`10. Tiền sai định dạng "${money.trim()}": viết 35.000đ (dấu chấm hàng nghìn, chữ đ liền sau số).`);
  return errs;
}
