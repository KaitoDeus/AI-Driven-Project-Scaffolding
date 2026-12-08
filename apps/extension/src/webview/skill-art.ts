// Thẻ skill ở M1 (S2-24): mỗi skill một biểu tượng vẽ sẵn trên ô màu, cùng kiểu avatar Agent.
// Ý người dùng gõ tự do được khớp theo từ khóa; không khớp thì dùng biểu tượng mảnh ghép.
import { esc } from './team-view.js';

type Art = { hue: string; tint: string; path: string };

/** Nét vẽ 24×24 (stroke = màu nhấn của thẻ). */
const ART: Record<string, Art> = {
  db: { hue: '#1b6c80', tint: '#dcecef', path: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>' },
  shield: { hue: '#b42318', tint: '#f8e1df', path: '<path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>' },
  test: { hue: '#5b7d1e', tint: '#e8f0d9', path: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.5 15h9"/>' },
  palette: { hue: '#c2366e', tint: '#fae3ec', path: '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.2-.3-.4-.5-.8-.5-1.3 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>' },
  gauge: { hue: '#a86f0c', tint: '#f6ecd6', path: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.2"/>' },
  card: { hue: '#2f70bb', tint: '#e2ecf8', path: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 15h3"/>' },
  mail: { hue: '#5a3ea8', tint: '#ebe5f7', path: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>' },
  search: { hue: '#0e7c86', tint: '#dcf0f1', path: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>' },
  box: { hue: '#1e7b4f', tint: '#dff1e7', path: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>' },
  puzzle: { hue: '#4b4e52', tint: '#ebedee', path: '<path d="M10 4h4v3a1.5 1.5 0 1 0 3 0V4h3v6h-3a1.5 1.5 0 1 0 0 3h3v7h-6v-3a1.5 1.5 0 1 0-3 0v3H4v-7h3a1.5 1.5 0 1 0 0-3H4V4z"/>' },
};

/** Từ khóa → biểu tượng (khớp ý tiếng Việt hoặc tiếng Anh). */
const MATCH: [RegExp, string][] = [
  [/cơ sở dữ liệu|csdl|\bdb\b|database|truy vấn|postgres|prisma|sql/i, 'db'],
  [/bảo mật|an toàn|security|auth/i, 'shield'],
  [/kiểm thử|\btest|e2e|playwright/i, 'test'],
  [/giao diện|thiết kế|\bui\b|\bux\b|design|tailwind/i, 'palette'],
  [/hiệu năng|tốc độ|performance|tối ưu web/i, 'gauge'],
  [/thanh toán|payment|vnpay|momo|stripe/i, 'card'],
  [/email|mail|thư/i, 'mail'],
  [/seo|tìm kiếm/i, 'search'],
  [/docker|triển khai|deploy|ci\b/i, 'box'],
];
export const artOf = (name: string) => MATCH.find(([re]) => re.test(name))?.[1] ?? 'puzzle';

/** Ô biểu tượng của skill (20 hoặc 28 px), như avatar Agent. */
export function skillIcon(name: string, size: 20 | 28 = 28): string {
  const a = ART[artOf(name)]!;
  const inner = Math.round(size * 0.64);
  return `<span class="sk-ic sk-${size}" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${size / 2 - 2}" fill="${a.tint}"/><g transform="translate(${(size - inner) / 2} ${(size - inner) / 2}) scale(${inner / 24})" fill="none" stroke="${a.hue}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${a.path}</g></svg></span>`;
}

/** Thẻ vẽ sẵn bên dưới ô skill: bấm là thêm (đã thêm thì bấm lại để bỏ). */
export const SKILL_PRESETS: [string, string][] = [
  ['Tối ưu cơ sở dữ liệu', 'Index, truy vấn'],
  ['Bảo mật', 'Đăng nhập, quyền'],
  ['Kiểm thử e2e', 'Playwright'],
  ['Thiết kế giao diện', 'Đẹp, dễ dùng'],
  ['Hiệu năng web', 'Tải nhanh'],
  ['Thanh toán', 'VNPay, MoMo'],
  ['Gửi email', 'Xác nhận, thông báo'],
  ['SEO', 'Tìm thấy trên Google'],
];

/** Ý là mã skill cụ thể chọn từ kết quả tìm (owner/repo@skill): thẻ hiện tên skill, nguồn ở dòng phụ. */
const ID = /^([\w.-]+\/[\w.-]+)@([\w.-]+)$/;

/** Một thẻ skill đã chọn trong ô (cùng một hàng, cách nhau bằng khung). */
export const skillTag = (wish: string) => {
  const m = ID.exec(wish);
  const name = m ? m[2]! : wish;
  return `<span class="sk-tag"${m ? ` title="${esc(wish)}"` : ''}>${skillIcon(name, 20)}<span class="sk-name">${esc(name)}${m ? ` <span class="muted small">${esc(m[1]!)}</span>` : ''}</span><button type="button" class="sk-del" data-skill-del="${esc(wish)}" aria-label="Bỏ skill ${esc(name)}">×</button></span>`;
};

/** Trạng thái ô tìm: chữ đang gõ, kết quả skills.sh (null = chưa có), đang tìm, lỗi. Kiểu khớp SkillCandidate của contracts. */
export interface SkillSearch {
  query: string;
  loading: boolean;
  results: { id: string; repo: string; skill: string; installs: number; trusted: boolean }[] | null;
  error: string | null;
}
export const EMPTY_SEARCH: SkillSearch = { query: '', loading: false, results: null, error: null };

/** So khớp không dấu, không phân biệt hoa thường. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
const count = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

/** Kết quả tìm trên skills.sh: thêm đúng ý đang gõ, rồi từng skill tìm được (biểu tượng, tên, nguồn, lượt cài). */
function renderResults(wishes: string[], s: SkillSearch): string {
  if (s.query.trim().length < 2) return '';
  const q = s.query.trim();
  const own = wishes.includes(q) ? '' : `<button type="button" class="sk-res own" data-skill-add="${esc(q)}">${skillIcon(q, 20)}<span>Thêm “<b>${esc(q)}</b>” làm ý, AIPSO tìm khi dựng khung</span><kbd>Enter</kbd></button>`;
  const status = s.loading
    ? '<p class="sk-status" role="status"><span class="spin" aria-hidden="true"></span>Đang tìm trên skills.sh…</p>'
    : s.error
      ? `<p class="sk-status" role="status">${esc(s.error)}</p>`
      : s.results && !s.results.length
        ? '<p class="sk-status" role="status">skills.sh không có skill hợp stack React · NestJS · Prisma · PostgreSQL cho từ này.</p>'
        : '';
  const list = (s.results ?? [])
    .map((r) => {
      const on = wishes.includes(r.id);
      return `<button type="button" class="sk-res${on ? ' on' : ''}" data-skill-add="${esc(r.id)}" aria-pressed="${on}">${skillIcon(r.skill, 20)}<span class="sk-res-txt"><b>${esc(r.skill)}</b><span class="muted small">${esc(r.repo)} · ${count(r.installs)} lượt cài</span></span>${on ? '<span class="chip ok">Đã thêm</span>' : r.trusted ? '<span class="chip soft">Nguồn tin cậy</span>' : '<span class="chip soft warn">Nguồn khác</span>'}</button>`;
    })
    .join('');
  return `<div class="sk-results" role="group" aria-label="Kết quả tìm skill">${own}${status}${list}</div>`;
}

/**
 * Khối "Skill thêm cho khung": ô dạng thẻ (gõ để tìm), kết quả skills.sh, thẻ vẽ sẵn (lọc theo chữ đang gõ).
 * Vẽ lại riêng khối này khi thêm/bỏ/tìm (không nhảy màn hình).
 */
export function renderSkillPicker(wishes: string[], err = '', search: SkillSearch = EMPTY_SEARCH): string {
  const chosen = new Set(wishes);
  const f = fold(search.query.trim());
  const shown = SKILL_PRESETS.filter(([name, sub]) => !f || fold(`${name} ${sub}`).includes(f));
  const presets = shown.map(([name, sub]) => {
    const on = chosen.has(name);
    return `<button type="button" class="sk-card${on ? ' on' : ''}" data-skill-add="${esc(name)}" aria-pressed="${on}">${skillIcon(name)}<span class="sk-txt"><b>${esc(name)}</b><span class="small muted">${on ? 'Đã thêm' : esc(sub)}</span></span></button>`;
  }).join('');
  return `<fieldset class="skill-pick" data-skill-pick><legend>Skill thêm cho khung <span class="muted">· không bắt buộc</span> <span class="info" tabindex="0" role="note" title="Gõ để tìm trên skills.sh hoặc bấm thẻ có sẵn. Skill cài vào .claude/skills/ của khung khi dựng khung. Không có mạng thì khung vẫn dùng bộ skill có sẵn.">i</span></legend>
<div class="sk-box">${wishes.map(skillTag).join('')}<input class="sk-input" data-skill-input maxlength="80" value="${esc(search.query)}" aria-label="Tìm hoặc thêm skill" placeholder="${wishes.length ? 'Tìm thêm…' : 'Gõ để tìm skill trên skills.sh'}" autocomplete="off"></div>${err}
${renderResults(wishes, search)}
${presets ? `<div class="sk-presets">${presets}</div>` : ''}</fieldset>`;
}

/** Thêm/bỏ một ý (không trùng, tối đa 10). */
export function toggleWish(wishes: string[], name: string, on?: boolean): string[] {
  const n = name.trim().slice(0, 120);
  if (n.length < 2) return wishes;
  const has = wishes.includes(n);
  const want = on ?? !has;
  if (want && !has) return wishes.length >= 10 ? wishes : [...wishes, n];
  if (!want && has) return wishes.filter((w) => w !== n);
  return wishes;
}
