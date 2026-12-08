import type { SpecDoc } from '@aipso/contracts';
import { RuntimeConfig, type NfrTrace } from '@aipso/blueprint';

type Nfr = SpecDoc['nonFunctional'][number];
type Config = RuntimeConfig;

const SECONDS: Record<string, number> = { giây: 1, s: 1, phút: 60, min: 60, m: 60, giờ: 3600, h: 3600, ngày: 86_400, d: 86_400 };
const TTL_UNIT: Record<string, string> = { giây: 's', phút: 'm', giờ: 'h', ngày: 'd' };
const num = (s: string) => Number(s.replace(/[.,]/g, ''));

/** "trong 1 phút", "/phút", "mỗi phút" → số giây. */
function windowOf(text: string): number | null {
  const m = text.match(/(?:trong|\/|mỗi|per)\s*(\d+)?\s*(giây|phút|giờ|ngày)/iu);
  return m ? (m[1] ? num(m[1]) : 1) * SECONDS[m[2]!.toLowerCase()]! : null;
}

/** Đường dẫn API trong câu ("/auth/register"), không lấy phần /api và không lấy URL đầy đủ. */
function apiPath(text: string): string {
  const m = text.match(/(?<![\w:/.])(\/(?!api\b)[a-z][a-z0-9-]*(?:\/[a-z0-9:-]+)*)/i);
  if (m) return m[1]!;
  // Không ghi đường dẫn nhưng nói hành động: endpoint xác thực là bắt buộc trong khung nên biết chắc đường dẫn.
  for (const [re, path] of AUTH_ACTIONS) if (re.test(text)) return path;
  return '';
}

const AUTH_ACTIONS: [RegExp, string][] = [
  [/đăng ký/iu, '/auth/register'],
  [/đăng nhập|dò mật khẩu/iu, '/auth/login'],
];

const ttl = (n: string, unit: string) => `${num(n)}${TTL_UNIT[unit.toLowerCase()]}`;

type Rule = (n: Nfr, text: string, c: Config) => { setting: string; value: string } | null;

/** Mỗi quy tắc nhận diện một loại NFR có số đo và ghi giá trị vào cấu hình. Thứ tự quan trọng: quy tắc đầu khớp thì dừng. */
const RULES: Rule[] = [
  // Giới hạn tần suất: "Tối đa 10 yêu cầu đăng ký trong 1 phút", "300 request/phút".
  (n, text, c) => {
    const m = text.match(/(\d[\d.,]*)\s*(?:yêu cầu|request|requests|lần gọi|lượt gọi|lần)\b[^.;]*?(?:trong|\/|mỗi|per)\s*(\d+)?\s*(giây|phút|giờ)/iu);
    if (!m || !/(giới hạn|tối đa|chống|429|rate)/iu.test(text)) return null;
    const windowSec = windowOf(m[0])!;
    // "cho toàn bộ API" / "mọi API" thì áp chung; có đường dẫn cụ thể thì chỉ áp cho đường dẫn đó.
    const path = /(toàn bộ|mọi|tất cả)\s*(api|endpoint|yêu cầu)/iu.test(text) ? '' : apiPath(text);
    const rule = { path, max: num(m[1]!), windowSec, nfr: n.id };
    c.rateLimits.push(rule);
    return { setting: 'RATE_LIMIT', value: `${rule.max} yêu cầu / ${windowSec} giây · ${path || 'mọi API'}` };
  },
  // Thời hạn JWT: "Token truy cập hết hạn sau 30 phút; refresh token hiệu lực 14 ngày".
  (_n, text, c) => {
    const access = text.match(/(?:token truy cập|access token|phiên(?: đăng nhập)?|token)[^.;]*?(?:hết hạn|hiệu lực|tự đăng xuất)[^\d.;]*(\d+)\s*(phút|giờ|ngày)/iu);
    const refresh = text.match(/refresh[^.;]*?(\d+)\s*(phút|giờ|ngày)/iu);
    if (!access && !refresh) return null;
    const keys: string[] = [];
    // Câu chỉ nói refresh token thì không lấy số đó làm thời hạn access token.
    if (access && !/^refresh/iu.test(access[0])) {
      c.jwtAccessTtl = ttl(access[1]!, access[2]!);
      keys.push('JWT_ACCESS_TTL');
    }
    if (refresh) {
      c.jwtRefreshTtl = ttl(refresh[1]!, refresh[2]!);
      keys.push('JWT_REFRESH_TTL');
    }
    return { setting: keys.join(', '), value: [keys.includes('JWT_ACCESS_TTL') ? `access ${c.jwtAccessTtl}` : '', keys.includes('JWT_REFRESH_TTL') ? `refresh ${c.jwtRefreshTtl}` : ''].filter(Boolean).join(' · ') };
  },
  // Phân trang: "Mỗi trang 12 món, tối đa 50 món mỗi trang".
  (_n, text, c) => {
    if (!/trang\b/iu.test(text) || !/(mỗi trang|\/\s*trang|phân trang|trên một trang)/iu.test(text)) return null;
    const size = text.match(/mỗi trang\s*(?:hiển thị\s*)?(\d+)|(\d+)\s*[^\d.;,]{0,20}?(?:mỗi trang|\/\s*trang|trên một trang)/iu);
    const max = text.match(/tối đa\s*(\d+)[^\d.;]{0,20}?(?:mỗi trang|\/\s*trang|trên một trang)/iu);
    if (!size && !max) return null;
    if (size) c.pageSize = num(size[1] ?? size[2]!);
    if (max) c.pageSizeMax = num(max[1]!);
    if (c.pageSizeMax < c.pageSize) c.pageSizeMax = c.pageSize;
    return { setting: 'PAGE_SIZE, PAGE_SIZE_MAX', value: `${c.pageSize} · tối đa ${c.pageSizeMax}` };
  },
  // CORS: "CORS chỉ cho https://quancafe.vn".
  (_n, text, c) => {
    if (!/(cors|nguồn gọi|origin)/iu.test(text)) return null;
    const urls = [...text.matchAll(/https?:\/\/[^\s,;)]+/giu)].map((m) => m[0].replace(/[.]+$/, ''));
    if (!urls.length) return null;
    c.corsOrigins.push(...urls.filter((u) => !c.corsOrigins.includes(u)));
    return { setting: 'CORS_ORIGIN', value: urls.join(', ') };
  },
  // Băm mật khẩu: "bcrypt với cost factor từ 10 trở lên".
  (_n, text, c) => {
    if (!/bcrypt/iu.test(text)) return null;
    const m = text.match(/(?:cost(?: factor)?|rounds?|vòng)[^\d]{0,15}(\d{1,2})/iu);
    if (m) c.bcryptRounds = Math.min(15, Math.max(10, num(m[1]!)));
    return { setting: 'BCRYPT_ROUNDS', value: String(c.bcryptRounds) };
  },
];

/** NFR không phải cấu hình của khung: ghi rõ vì sao và kiểm ở đâu. */
function reasonFor(n: Nfr, text: string): string {
  if (/https|tls/iu.test(text)) return 'Bật HTTPS ở máy chủ triển khai (reverse proxy); khung chạy HTTP trên máy dev';
  if (n.category === 'performance') return 'Số đo hiệu năng: đo khi build và nghiệm thu, không phải cấu hình';
  if (n.category === 'availability') return 'Thuộc hạ tầng triển khai (giám sát, sao lưu), ngoài phạm vi khung';
  if (n.category === 'usability') return 'Ghi vào docs/FRONTEND.md, kiểm ở giao diện';
  if (n.category === 'scale') return 'Kiến trúc và chỉ mục database đã tính theo số đo này (docs/ARCHITECTURE.md, schema.prisma)';
  return 'Kiểm ở code nghiệp vụ khi build, không có cấu hình riêng';
}

/**
 * Ánh xạ NFR có số đo thành cấu hình cụ thể của khung (FR-48, SRS mục 2.4): giới hạn tần suất, CORS, thời hạn JWT,
 * phân trang mặc định, băm mật khẩu. Tất định, không dùng AI. Mỗi NFR có một dòng truy vết.
 */
export function mapNfr(nfrs: Nfr[]): { config: Config; trace: NfrTrace[] } {
  const config = RuntimeConfig.parse({});
  const trace = nfrs.map((n): NfrTrace => {
    const text = `${n.statement} ${n.metric}`;
    for (const rule of RULES) {
      const hit = rule(n, text, config);
      if (hit) return { id: n.id, statement: n.statement, metric: n.metric, setting: hit.setting, value: hit.value, reason: '' };
    }
    return { id: n.id, statement: n.statement, metric: n.metric, setting: '', value: '', reason: reasonFor(n, text) };
  });
  return { config, trace };
}
