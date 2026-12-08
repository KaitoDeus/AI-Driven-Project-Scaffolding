import { ROLE_KIND_LABEL, type Blueprint, type Endpoint, type Entity, type EntityField, type Page } from '@aipso/blueprint';
import type { ComposedPack } from '../packs';
import { anchor, code, table } from '../util';
import { themeTokens } from './design';

export interface DocCtx {
  bp: Blueprint;
  pack: ComposedPack;
}

const AUTH_FIXED: Record<string, string> = { public: 'Public', auth: 'Đã đăng nhập', guest: 'Chỉ khách chưa đăng nhập', STAFF: 'ADMIN hoặc STAFF' };

/** Nhãn quyền: public/auth/guest, một mã vai trò, hoặc nhiều vai trò "WAREHOUSE,ADMIN" → "WAREHOUSE hoặc ADMIN". */
export function authLabel(a: string): string {
  return AUTH_FIXED[a] ?? a.split(',').join(' hoặc ');
}

/* ============================================================ REQUIREMENTS */
export function renderRequirements({ bp }: DocCtx): string {
  const p = bp.project;
  const out: string[] = [
    '# REQUIREMENTS.md – Yêu cầu phần mềm',
    '',
    '> Sinh bởi Requirement Agent. Mỗi yêu cầu có: mô tả · luồng chính · edge case · tiêu chí chấp nhận. Test tương ứng: `docs/TESTING.md`.',
    '',
    '## 1. Tổng quan',
    `- **Tên:** ${p.name}`,
    `- **Mô tả:** ${p.summary}`,
    `- **Mục tiêu:** ${p.goal}`,
    `- **Vai trò:** ${bp.roles.map((r) => `${code(r.id)} (${r.name} – ${r.description})`).join(', ')}`,
  ];
  if (bp.roadmap.length) out.push(`- **Lộ trình giai đoạn sau (chưa làm, kiến trúc đã chừa chỗ – docs/ARCHITECTURE.md mục 7):** ${bp.roadmap.map((r) => r.name).join(', ')}`);
  else if (p.outOfScope.length) out.push(`- **Ngoài phạm vi:** ${p.outOfScope.join(', ')}`);
  out.push('', '## 2. Danh sách yêu cầu', '', table(['ID', 'Tên', 'Vai trò', 'Ưu tiên'], bp.requirements.map((r) => [r.id, r.title, r.roles.join(', '), r.priority])), '', '## 3. Chi tiết');
  for (const r of bp.requirements) {
    out.push('', `### ${r.id} – ${r.title}`, `- **Mô tả:** ${r.description}`, '- **Luồng:**', ...r.flow.map((f, i) => `  ${i + 1}. ${f}`));
    if (r.constraints.length) out.push('- **Ràng buộc:**', ...r.constraints.map((c) => `  - ${c}`));
    if (r.edgeCases.length) out.push('- **Edge case:**', '', table(['Tình huống', 'Kết quả'], r.edgeCases.map((e) => [e.case, e.result])), '');
    out.push('- **Chấp nhận:**', ...r.acceptance.map((a) => `  - ${a}`));
    const rules = (bp.businessRules ?? []).filter((b) => b.requirements.includes(r.id));
    if (rules.length) out.push('- **Quy tắc nghiệp vụ:**', ...rules.map((b) => `  - ${code(b.code)} ${b.statement}`));
  }
  if (bp.nonFunctional.length) out.push('', '## 4. Yêu cầu phi chức năng', ...bp.nonFunctional.map((n) => `- ${n}`));
  if (bp.businessRules?.length) {
    out.push('', '## 4b. Quy tắc nghiệp vụ', '', table(['Mã', 'Quy tắc', 'Yêu cầu'], bp.businessRules.map((b) => [code(b.code), b.statement, b.requirements.join(', ') || '—'])));
  }
  if (bp.clarifications.length) {
    out.push('', '## 5. Quyết định đã chốt (câu hỏi làm rõ)', '', table(['ID', 'Câu hỏi', 'Đã chọn'], bp.clarifications.map((c) => [c.id, c.question, c.answer ?? c.default])));
  }
  return out.join('\n');
}

/* ============================================================ DATABASE */
function fieldType(f: EntityField): string {
  switch (f.type) {
    case 'id': return 'Int';
    case 'string': return f.max ? `String(${f.max})` : 'String';
    case 'text': return 'Text';
    case 'int': return 'Int';
    case 'money': return 'Int (VND)';
    case 'bool': return 'Boolean';
    case 'datetime': return 'DateTime';
    case 'enum': return f.enum ?? 'enum';
    case 'ref': return f.ref?.key ? 'String' : 'Int';
    default: return f.type;
  }
}

function fieldConstraints(f: EntityField, e: Entity): string {
  const c: string[] = [];
  if (f.type === 'id') c.push('PK');
  if (f.unique) c.push('UNIQUE');
  if (f.index) c.push('INDEX');
  if (f.ref) {
    const target = f.ref.entity;
    c.push(`FK → ${target}.${f.ref.key ?? 'id'}, onDelete ${f.ref.onDelete[0]!.toUpperCase()}${f.ref.onDelete.slice(1)}`);
  }
  if (f.min !== undefined) c.push(`≥ ${f.min}`);
  if (f.pattern) c.push(`\`${f.pattern}\``);
  if (f.note) c.push(f.note);
  void e;
  return c.join(', ');
}

export function renderDatabase({ bp, pack }: DocCtx): string {
  const out: string[] = [
    '# DATABASE.md – Thiết kế cơ sở dữ liệu',
    '',
    `> ${pack.stackDescription.find((s) => s.startsWith('Database')) ?? 'Database'}. ${
      bp.entities.some((e) => e.fields.some((f) => f.column))
        ? 'Tên bảng và tên cột theo từ điển dữ liệu của đề (cột ghi trong ngoặc, Prisma `@map`); code dùng tên trường camelCase, model PascalCase.'
        : 'Tên bảng snake_case số nhiều; tên model PascalCase số ít.'
    }`,
    '> Bảng có `timestamps` = có `createdAt`, `updatedAt` (DateTime, mặc định now).',
    '',
  ];
  if (bp.enums.length) {
    out.push('## 1. Enum', '', table(['Enum', 'Giá trị', 'Nhãn hiển thị'], bp.enums.map((e) => [e.name, e.values.map(code).join(', '), e.values.map((v) => `${v}: ${e.labels[v] ?? v}`).join(' · ')])), '');
  }
  out.push('## 2. Bảng');
  for (const e of bp.entities) {
    out.push('', `### ${e.table}`, `Model \`${e.name}\`${e.description ? ` – ${e.description}` : ''} · timestamps: ${e.timestamps ? 'có' : 'không'}`, '');
    out.push(table(['Cột', 'Kiểu', 'Null', 'Mặc định', 'Ràng buộc'], e.fields.map((f) => [
      f.column ? `${f.name} (cột \`${f.column}\`)` : f.name, fieldType(f), f.nullable ? 'Có' : 'Không', f.type === 'id' ? 'autoincrement' : f.default ?? (f.nullable ? 'null' : '—'), fieldConstraints(f, e),
    ])));
    for (const u of e.uniques) out.push('', `- UNIQUE(${u.join(', ')})`);
  }
  out.push('', '## 3. Quan hệ');
  for (const e of bp.entities) {
    for (const f of e.fields.filter((x) => x.ref)) out.push(`- ${f.ref!.entity} 1–n ${e.name} (qua \`${e.table}.${f.name}\`, onDelete ${f.ref!.onDelete})`);
  }
  out.push('', '## 4. Seed (BẮT BUỘC đúng – test nghiệm thu phụ thuộc)', '', '**Tài khoản**', '', table(['email', 'mật khẩu', 'fullName', 'role'], bp.seed.accounts.map((a) => [a.email, a.password, a.fullName, a.role])));
  for (const rec of bp.seed.records) {
    const cols = [...new Set(rec.rows.flatMap((r) => Object.keys(r)))];
    out.push('', `**${rec.entity}** (${rec.rows.length} bản ghi)`, '', table(cols, rec.rows.map((r) => cols.map((c) => (r[c] === undefined ? '—' : String(r[c]))))));
  }
  if (bp.seed.rules.length) out.push('', '**Quy tắc seed**', ...bp.seed.rules.map((r) => `- ${r}`));
  out.push(
    '',
    '**Lệnh**',
    '',
    table(['Lệnh', 'Định nghĩa', 'Dùng khi'], [
      ['npm run db:reset', 'migrate reset (drop + migrate) rồi chạy reseed', 'Chỉ **người dùng** chạy tay (Prisma chặn AI agent gọi migrate reset) – Agent không gọi'],
      ['npm run db:migrate', 'prisma migrate deploy (không xóa dữ liệu)', 'Agent dùng sau khi có migration mới'],
      ['npm run db:reseed', 'TRUNCATE mọi bảng RESTART IDENTITY CASCADE rồi seed', 'Test nghiệm thu (chạy được khi server đang bật, id luôn bắt đầu từ 1)'],
    ]),
    '',
    'Seed phải idempotent: chạy `db:reseed` nhiều lần luôn ra cùng dữ liệu và cùng id.',
  );
  return out.join('\n');
}

/* ============================================================ API */
function endpointHeading(e: Endpoint): string {
  return `${e.method} ${e.path}`;
}

export function renderApi({ bp }: DocCtx): string {
  const out: string[] = [
    '# API.md – Contract REST (nguồn duy nhất cho FE và BE)',
    '',
    `- Base URL: \`${bp.api.baseUrl}\``,
    `- Định dạng lỗi: \`${bp.api.errorFormat}\``,
    `- Quyền: \`Public\` · \`Đã đăng nhập\` · mã vai trò (${bp.roles.filter((r) => r.id !== 'GUEST').map((r) => code(r.id)).join(', ')}); nhiều vai trò ghi "A hoặc B"${bp.roles.some((r) => r.id === 'STAFF') ? '; `ADMIN hoặc STAFF` = quản trị viên hoặc nhân viên' : ''}.`,
    '- Không token / token sai → 401 `"Unauthorized"`; sai role → 403 `"Forbidden"`',
    `- Phân trang: \`${bp.api.pagination}\``,
  ];
  if (bp.api.objects.length) out.push('', '## Đối tượng dùng chung', '', table(['Tên', 'Hình dạng'], bp.api.objects.map((o) => [code(o.name), code(o.shape)])));
  for (const m of bp.modules) {
    const eps = bp.endpoints.filter((e) => e.module === m.id);
    if (!eps.length) continue;
    out.push('', `## ${m.id}`, `> ${m.name}: ${m.responsibility}`);
    for (const e of eps) {
      out.push('', `### ${endpointHeading(e)}`, `**${authLabel(e.auth)}** · ${e.requirements.join(', ')} · \`${e.id}\` – ${e.summary}`);
      if (e.query.length) out.push('', 'Query:', '', table(['Tham số', 'Kiểu', 'Bắt buộc', 'Quy tắc'], e.query.map((q) => [q.name, q.type, q.required ? 'Có' : 'Không', q.rule])));
      if (e.body.length) out.push('', 'Body:', '', table(['Trường', 'Kiểu', 'Bắt buộc', 'Quy tắc'], e.body.map((b) => [b.name, b.type, b.required ? 'Có' : 'Không', b.rule])));
      out.push('', `Thành công: **${e.status}** → ${code(e.paged ? `phân trang ${e.response.replace(/^phân trang /, '')}` : e.response)}`);
      if (e.errors.length) out.push('', table(['Mã', 'Lỗi (nguyên văn)', 'Khi'], e.errors.map((x) => [x.status, x.field ? `errors.${x.field}: "${x.message}"` : `"${x.message}"`, x.when])));
      for (const n of e.notes) out.push(`- ${n}`);
    }
  }
  return out.join('\n');
}

/* ============================================================ FRONTEND */
function pageHeading(p: Page): string {
  return p.route === '*' ? 'Trang * (404)' : `Trang ${p.route}`;
}

export function pageAnchor(p: Page): string {
  return anchor(pageHeading(p));
}

export function renderFrontend({ bp }: DocCtx): string {
  const out: string[] = [
    '# FRONTEND.md – Trang, route, testid, thông báo',
    '',
    '> `data-testid` và thông báo trong file này là **hợp đồng với test nghiệm thu**. Gắn đúng, viết đúng nguyên văn.',
    '> Giao diện theo `docs/DESIGN.md`.',
    '',
    '## 1. Thành phần chung',
    '',
    table(['Phần tử', 'testid', 'Ghi chú'], bp.ui.testids.map((t) => [t.element, code(t.id), t.note])),
  ];
  if (bp.ui.rules.length) out.push('', '**Quy tắc chung**', ...bp.ui.rules.map((r) => `- ${r}`));
  out.push('', '## 2. Route', '', table(['Route', 'Trang', 'Quyền', 'Yêu cầu'], bp.pages.map((p) => [code(p.route), p.name, authLabel(p.auth), p.requirements.join(', ')])));
  out.push('', '## 3. Chi tiết trang');
  for (const p of bp.pages) {
    out.push('', `### ${pageHeading(p)}`, `**${p.name}** · ${authLabel(p.auth)} · layout \`${p.layout}\` · nhóm \`${p.group}\``, '', p.description);
    if (p.apis.length) out.push('', `API: ${p.apis.map((a) => { const e = bp.endpoints.find((x) => x.id === a); return e ? code(`${e.method} ${e.path}`) : code(a); }).join(', ')}`);
    if (p.testids.length) out.push('', table(['Phần tử', 'testid', 'Ghi chú'], p.testids.map((t) => [t.element, code(t.id), t.note])));
    if (p.messages.length) out.push('', 'Thông báo (nguyên văn):', ...p.messages.map((m) => `- "${m.text}" – ${m.when}`));
    if (p.behaviors.length) out.push('', 'Hành vi:', ...p.behaviors.map((b) => `- ${b}`));
  }
  const labelled = bp.enums.filter((e) => Object.keys(e.labels).length);
  if (labelled.length) {
    out.push('', '## 4. Nhãn hiển thị enum', '', table(['Enum', 'Nhãn'], labelled.map((e) => [e.name, e.values.map((v) => `${v} "${e.labels[v] ?? v}"`).join(' · ')])));
  }
  if (bp.ui.formats.length) out.push('', '## 5. Định dạng', ...bp.ui.formats.map((f) => `- ${f}`));
  return out.join('\n');
}

/* ============================================================ DESIGN */
export function renderDesign({ bp }: Pick<DocCtx, 'bp'>): string {
  const t = themeTokens(bp);
  const wire = bp.pages.filter((p) => p.route !== '*').map((p) => `- **${p.route}** (${p.layout}): ${p.description}`);
  return [
    '# DESIGN.md – Đặc tả giao diện',
    '',
    bp.design.theme
      ? `> Giao diện: **${t.name}** (người dùng đã duyệt ở M11) – ${t.layoutNote} Chỉ dùng token dưới đây; không tự đặt mã màu, cỡ chữ, khoảng cách. Trang mẫu HTML đã duyệt nằm ở \`docs/mockups/\`: bám bố cục và cách trình bày ở đó.`
      : `> Preset: **${t.name}** (${t.fit}) – ${t.layoutNote}. Chỉ dùng token dưới đây; không tự đặt mã màu, cỡ chữ, khoảng cách.`,
    '> Token khai báo trong `frontend/src/styles/index.css` bằng `@theme` của Tailwind CSS 4.',
    '',
    '## 1. Design tokens',
    '### Màu',
    table(['Token', 'Giá trị', 'Dùng cho'], t.colors.map(([k, v, u]) => [code(k), code(v), u])),
    '',
    '### Chữ',
    `- Font: \`${t.font}\`, fallback \`system-ui, sans-serif\``,
    '- Cỡ: xs 12 · sm 14 · base 16 · lg 18 · xl 20 · 2xl 24 · 3xl 30 (px)',
    '- Đậm: 400 nội dung · 500 nhãn · 600 tiêu đề, giá',
    '',
    '### Khoảng cách, bo góc, đổ bóng',
    '- Thang spacing 4px: 4 · 8 · 12 · 16 · 24 · 32 · 48',
    `- Bo góc: input/nút \`${t.radius.control}px\` · card \`${t.radius.card}px\` · modal \`${t.radius.modal}px\` · badge \`9999px\``,
    '- Đổ bóng: card `0 1px 3px rgba(0,0,0,.08)`; hover card `0 4px 12px rgba(0,0,0,.12)`',
    '',
    '### Breakpoint',
    'mobile < 640 · tablet 640–1023 · desktop ≥ 1024. Container tối đa `1200px`, padding ngang 16px.',
    '',
    '## 2. Layout',
    '- **shop**: Header cố định cao 64px (logo trái · ô tìm giữa, ẩn trên mobile · giỏ + người dùng phải) → nội dung → Footer.',
    '- **admin**: Sidebar trái 240px nền `surface` (liên kết các trang quản trị + "Về cửa hàng"); mobile: menu trượt. Nội dung: tiêu đề trang + nút hành động bên phải.',
    '- **auth**: card giữa màn hình rộng 400px.',
    '',
    '## 3. Component dùng chung (`src/components/ui`)',
    table(['Component', 'Biến thể / quy tắc'], [
      ['Button', 'primary · secondary (viền) · danger · ghost; cỡ sm/md/lg; loading = spinner + disabled'],
      ['Input / Select / Textarea', 'Nhãn phía trên (label gắn đúng), lỗi phía dưới màu danger cỡ sm'],
      ['Card', 'nền bg, viền border, bo card, padding 16'],
      ['Table', 'header nền surface, dòng cao 48, hover nền surface'],
      ['Modal / ConfirmDialog', 'rộng 480 (form lớn 640), overlay đen 40%'],
      ['Toast', 'góc trên phải, rộng 320; success tự ẩn 3s, error 5s'],
      ['Badge', 'màu theo trạng thái (success / warning / danger / muted)'],
      ['EmptyState', 'icon xám 48px, tiêu đề, mô tả, nút hành động (nếu trang yêu cầu)'],
      ['Skeleton', 'khối xám nhạt nhấp nháy đúng kích thước nội dung thật'],
      ['Pagination', 'Trước · "Trang x/y" · Sau'],
    ]),
    '',
    '## 4. Wireframe dạng chữ',
    ...wire,
    '',
    '## 5. Quy tắc trải nghiệm',
    '- Loading: Skeleton, không dùng spinner toàn trang.',
    '- Nút đang gửi: disabled + spinner, chặn bấm 2 lần.',
    '- Ảnh lỗi: hiển thị placeholder xám.',
    '- Focus bàn phím hiển thị rõ (outline primary 2px).',
    ...bp.design.notes.map((n) => `- ${n}`),
  ].join('\n');
}

/* ============================================================ STACK */
export function renderStack({ pack }: DocCtx): string {
  const rows: unknown[][] = [];
  rows.push(['Runtime', 'node', `${pack.toolchain.node}.x (.nvmrc)`]);
  rows.push(['Runtime', 'package manager', pack.toolchain.packageManager]);
  for (const [group, pkgs] of Object.entries(pack.versions)) {
    for (const [name, v] of Object.entries(pkgs)) rows.push([group, name, v]);
  }
  const notes = pack.layerManifests.flatMap((m) => m.versionNotes.map((n) => ({ ...n, layer: m.id })));
  return [
    '# STACK.md – Phiên bản đã chốt (Version Pinning)',
    '',
    `> Stack Pack \`${pack.id}\` phiên bản \`${pack.version}\` (${pack.combo}, Tier ${pack.tier}).`,
    `> Trạng thái kiểm chứng: **${pack.verified ? 'ĐÃ KIỂM CHỨNG' : 'CHƯA KIỂM CHỨNG bằng reference app'}** – ${pack.verificationNote}`,
    '> **Cài đúng phiên bản dưới đây** (`npm install <pkg>@<version> --save-exact`). Không nâng/hạ. Không thêm thư viện ngoài danh sách trừ khi ghi vào DECISIONS.md.',
    '',
    table(['Nhóm', 'Gói', 'Phiên bản'], rows),
    '',
    '## Lưu ý phiên bản (đúng / sai)',
    '',
    table(['Chủ đề', 'SAI (cú pháp cũ)', 'ĐÚNG (phiên bản đã chốt)'], notes.map((n) => [n.topic, n.wrong, n.right])),
    '',
    'Các mẫu sai được quét tự động bằng `npm run lint` (xem `forbidden-patterns.json`).',
  ].join('\n');
}

/* ============================================================ ARCHITECTURE */
/** Mẫu mặc định của bộ khung S1 khi Blueprint không có quyết định của Agent Kiến trúc (CLI, mẫu golden). */
const DEFAULT_ARCH = { label: 'Modular monolith', reasons: ['Mặc định của khung S1: 1 backend, chia module theo nghiệp vụ'] };

export function renderArchitecture({ bp, pack }: DocCtx): string {
  const tx = bp.modules.flatMap((m) => m.transactions.map((t) => `- \`${m.id}\`: ${t}`));
  const arch = bp.architecture ?? DEFAULT_ARCH;
  const c = bp.runtimeConfig;
  const out = [
    '# ARCHITECTURE.md – Kiến trúc hệ thống',
    '',
    '## 1. Tổng thể',
    '```',
    `Trình duyệt ──HTTP──► Frontend (SPA, :${pack.ports.frontend})`,
    '                           │  axios, Bearer token',
    '                           ▼',
    `                      Backend (REST, :${pack.ports.backend}, prefix /api)`,
    '                           │  ORM',
    '                           ▼',
    `                      Database (:${pack.ports.database}, Docker)`,
    '```',
    `- Mẫu kiến trúc: **${arch.label}**${bp.architecture ? ' (Agent Kiến trúc chọn, xem ADR trong `DECISIONS.md`)' : ''}.`,
    ...arch.reasons.map((r) => `  - ${r}`),
    ...(bp.architecture?.alternatives.length ? ['- Phương án đã xét:', ...bp.architecture.alternatives.map((a) => `  - ${a.label}: ${a.score} điểm${a.reasons.length ? ` (${a.reasons.join('; ')})` : ''}`)] : []),
    '- Giao tiếp: REST JSON. Contract duy nhất: `docs/API.md`.',
    '',
    '## 2. Backend – module',
    table(['Module', 'Thư mục', 'Trách nhiệm', 'Yêu cầu', 'Entity', 'Phụ thuộc'], bp.modules.map((m) => [code(m.id) + (m.internal ? ' (nội bộ)' : ''), code(`backend/src/modules/${m.id}/`), m.responsibility, m.requirements.join(', '), m.entities.join(', '), m.dependsOn.join(', ')])),
    '',
    '- Mỗi module một thư mục `backend/src/modules/<module>/`, đã đăng ký sẵn trong `backend/src/app.module.ts`. Module chỉ gọi module có trong cột Phụ thuộc (không có vòng).',
    '- **Phân tầng trong mỗi module:** controller (nhận request, DTO) → service (nghiệp vụ, transaction) → ORM. Không gọi ORM trong controller.',
    ...(tx.length ? ['', '**Transaction bắt buộc:**', ...tx] : []),
  ];
  if (bp.lifecycles.length) {
    out.push('', '### Vòng đời trạng thái', 'Mỗi vòng đời có hàm kiểm tra chuyển hợp lệ sinh sẵn; service gọi hàm này trước khi đổi trạng thái, chuyển không hợp lệ trả 409.', '');
    out.push(table(['Mã', 'Trường', 'File', 'Chuyển hợp lệ'], bp.lifecycles.map((l) => [l.code, `${l.entity}.${l.field}`, code(lifecycleFile(l)), l.transitions.map((t) => `${t.from} → ${t.to} (${t.by}, ${t.requirement})`).join('; ')])));
  }
  out.push(
    '',
    '## 3. Frontend – tổ chức',
    '- Router: route bảo vệ bằng `RequireAuth` và `RequireRole` theo cột quyền trong FRONTEND.md.',
    '- Dữ liệu server: TanStack Query (key theo resource); token lưu `localStorage`, interceptor tự refresh.',
    '- Trạng thái auth: `AuthProvider`.',
    `- Nhóm trang: ${[...new Set(bp.pages.map((p) => p.group))].map(code).join(', ')}.`,
    '',
    '## 4. Xác thực và vai trò',
    `1. Đăng nhập \`POST ${bp.auth.loginEndpoint}\` → \`{ ${bp.auth.tokenField}, refreshToken, user }\`. Access token hết hạn sau \`${c.jwtAccessTtl}\`, refresh token sau \`${c.jwtRefreshTtl}\`.`,
    '2. FE gắn `Authorization: Bearer <token>`.',
    '3. 401 → gọi refresh một lần → thành công thì gọi lại request, thất bại thì đăng xuất.',
    `4. Vai trò: ${bp.roles.map((r) => `${code(r.id)} ${r.name}${r.kind ? ` (${ROLE_KIND_LABEL[r.kind]})` : ''}`).join(', ')}. Mỗi vai trò có tài khoản dùng thử trong \`backend/prisma/seed-data.ts\`.`,
    '',
    '## 5. Xử lý lỗi',
    `- BE: exception chuẩn + global filter trả \`${bp.api.errorFormat}\`; lỗi validate trả 400 với \`errors\` theo field.`,
    '- FE: lỗi field hiển thị dưới input; lỗi chung hiển thị `toast-error` với `message` từ server.',
    '',
    '## 6. Cấu hình và yêu cầu phi chức năng',
    `Biến môi trường trong \`.env.example\` (backend đọc một chỗ ở \`backend/src/config/app-config.ts\`): ${Object.keys(envOf(bp, pack)).map(code).join(', ')}.`,
    '',
    table(['Cấu hình', 'Giá trị'], [
      ['Giới hạn tần suất', c.rateLimits.length ? c.rateLimits.map((r) => `${r.max} yêu cầu / ${r.windowSec} giây · ${r.path || 'mọi API'}${r.nfr ? ` (${r.nfr})` : ''}`).join('; ') : 'Không giới hạn'],
      ['Thời hạn JWT', `access ${c.jwtAccessTtl} · refresh ${c.jwtRefreshTtl}`],
      ['Phân trang mặc định', `${c.pageSize} bản ghi, tối đa ${c.pageSizeMax}`],
      ['CORS', [pack.env.CORS_ORIGIN ?? '', ...c.corsOrigins].filter(Boolean).join(', ')],
      ['Băm mật khẩu', `bcrypt ${c.bcryptRounds} vòng`],
      ['Ghi log', c.logLevel],
    ]),
  );
  if (bp.nfrTrace.length) {
    out.push('', '**Truy vết yêu cầu phi chức năng → cấu hình:**', '', table(['NFR', 'Yêu cầu', 'Số đo', 'Cấu hình', 'Giá trị / lý do'], bp.nfrTrace.map((t) => [t.id, t.statement, t.metric, t.setting ? code(t.setting) : '—', t.setting ? t.value : t.reason])));
  }
  if (bp.roadmap.length) {
    out.push(
      '',
      '## 7. Lộ trình mở rộng (chừa chỗ, FR-49)',
      'Chức năng giai đoạn sau chưa làm ở bản này: không tạo bảng, API, trang trước. Khi làm, thêm theo cột "Chỗ trong kiến trúc" và quy tắc thêm module trong ADR (`DECISIONS.md`).',
      '',
      table(['Chức năng', 'Mô tả', 'Chỗ trong kiến trúc'], bp.roadmap.map((r) => [r.name, r.description || '—', r.plan])),
    );
  }
  return out.join('\n');
}

/** File hàm kiểm tra vòng đời: backend/src/modules/orders/order-status.lifecycle.ts */
export function lifecycleFile(l: { entity: string; field: string; module: string }): string {
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  return `backend/src/modules/${l.module}/${kebab(l.entity)}-${kebab(l.field)}.lifecycle.ts`;
}

/** Biến môi trường của khung: của Stack Pack + cấu hình từ NFR (FR-48). */
export function envOf(bp: Blueprint, pack: ComposedPack): Record<string, string> {
  const c = bp.runtimeConfig;
  const cors = [pack.env.CORS_ORIGIN ?? '', ...c.corsOrigins].filter(Boolean).join(',');
  return {
    ...pack.env,
    CORS_ORIGIN: cors,
    JWT_ACCESS_TTL: c.jwtAccessTtl,
    JWT_REFRESH_TTL: c.jwtRefreshTtl,
    PAGE_SIZE: String(c.pageSize),
    PAGE_SIZE_MAX: String(c.pageSizeMax),
    BCRYPT_ROUNDS: String(c.bcryptRounds),
    LOG_LEVEL: c.logLevel,
  };
}

/* ============================================================ README + CLAUDE */
export function renderReadme({ bp, pack }: DocCtx): string {
  const accounts = table(['Vai trò', 'Email', 'Mật khẩu'], bp.seed.accounts.map((a) => [a.role, a.email, a.password]));
  return [
    `# ${bp.project.name}`,
    '',
    '> Khung project do **AIPSO** dựng từ yêu cầu của bạn. Báo cáo khung: `BAO-CAO-KHUNG.md`. Muốn build đủ chức năng: mở thư mục này bằng Claude Code rồi chạy nội dung `PROMPT.md`.',
    '',
    '## Giới thiệu',
    bp.project.summary,
    '',
    '## Công nghệ',
    ...pack.stackDescription.map((s) => `- ${s}`),
    '- Phiên bản chính xác: `docs/STACK.md`',
    '',
    '## Cài môi trường (chọn 1 cách)',
    '',
    '**Cách 1 – Một lệnh (khuyên dùng).** Tự cài/kiểm Node ' + pack.toolchain.node + ', Git, Claude Code, thư viện, Chromium cho test, bật database rồi chạy doctor:',
    '```powershell',
    '# Windows (PowerShell)',
    'powershell -ExecutionPolicy Bypass -File scripts/setup.ps1',
    '```',
    '```bash',
    '# macOS / Linux',
    'bash scripts/setup.sh',
    '```',
    '',
    '**Cách 2 – Dev Container (không cài gì lên máy ngoài Docker + VS Code).** Mở thư mục bằng VS Code → *Reopen in Container*. Node, Postgres, Chromium, Claude Code có sẵn trong container.',
    '',
    '**Cách 3 – Thủ công.** Cài Node ' + pack.toolchain.node + ' + Docker, rồi `npm run doctor -- --fix` (doctor tự sửa phần làm được, phần còn lại in đúng lệnh cho hệ điều hành của bạn).',
    '',
    '> Đường dẫn dự án nên **không dấu, không dấu cách** (vd. `D:\\projects\\' + bp.project.slug + '`).',
    '',
    '## Chạy dự án',
    '```bash',
    'npm run db:up               # database',
    'npm run db:reset            # migrate + seed',
    `npm run dev:all             # FE ${pack.urls.frontend} · BE ${pack.urls.api}`,
    '```',
    '',
    '## Đo chỉ số build',
    'Claude Code tự ghi mốc thời gian qua hook (`.claude/settings.json` → `scripts/metrics-hook.mjs`, chỉ ghi thời điểm, không ghi nội dung prompt). Sau khi build xong:',
    '```bash',
    'npm run metrics:report -- --checks',
    '```',
    'Báo cáo: thời gian (tổng / làm việc thực), token (vào, ra, cache – gồm cả subagent), số lần gọi công cụ, task xong, số lần phải nhắn thêm, lint/typecheck/build/test. File: `.metrics/build-report.json`.',
    '',
    '## Kiểm tra',
    '```bash',
    'npm run lint && npm run typecheck && npm run build   # L1',
    'npm run test                                          # L2 unit',
    'npm run acceptance                                    # L3–L5 nghiệm thu',
    '```',
    '',
    '## Tài khoản demo',
    accounts,
    '',
    '## Bản đồ tài liệu',
    table(['File', 'Nội dung'], [
      ['PROMPT.md', 'Prompt duy nhất để khởi chạy Coding Agent'],
      ['CLAUDE.md', 'Quy tắc tổng và bảng mặc định cho Agent'],
      ['PROCESS.md', 'Quy trình làm việc cho từng task'],
      ['DECISIONS.md', 'Sổ giả định / vướng mắc'],
      ['BAO-CAO-KHUNG.md', 'Báo cáo khung: mục, nội dung, Agent làm ra, số liệu'],
      ['blueprint.json', 'Nguồn sự thật (AIPSO)'],
      ['docs/REQUIREMENTS.md', 'Yêu cầu, edge case'],
      ['docs/ARCHITECTURE.md', 'Kiến trúc'],
      ['docs/STRUCTURE.md', 'Cây thư mục'],
      ['docs/STACK.md', 'Phiên bản đã chốt + lưu ý phiên bản'],
      ['docs/DATABASE.md', 'Schema + seed'],
      ['docs/API.md', 'Contract API'],
      ['docs/FRONTEND.md', 'Trang, route, testid, thông báo'],
      ['docs/DESIGN.md', 'Giao diện, design tokens'],
      ['docs/TESTING.md', 'Đặc tả test nghiệm thu'],
      ['docs/TASKS.md', 'Checklist triển khai'],
      ['rules/', 'Quy tắc code'],
      ['.claude/skills/', 'Kỹ năng theo nhiệm vụ'],
      ['acceptance/', 'Test nghiệm thu (KHÔNG sửa)'],
    ]),
  ].join('\n');
}

export function renderClaude({ bp, pack }: DocCtx): string {
  const defaults = { ...pack.defaults, ...bp.defaults };
  return [
    '# CLAUDE.md – Chỉ dẫn tổng cho Coding Agent',
    '',
    '> Với Codex / Cursor, nội dung tương đương được xuất dưới tên AGENTS.md (adapter theo nền tảng).',
    '',
    '## Dự án',
    `${bp.project.name} – ${bp.project.summary}`,
    '',
    '## Stack (ĐÃ KHÓA – KHÔNG thay đổi)',
    ...pack.stackDescription.map((s) => `- ${s}`),
    '- Phiên bản chính xác: `docs/STACK.md`',
    '',
    '## Bảng mặc định (dùng khi tài liệu không nói rõ)',
    table(['Nhóm', 'Mặc định'], Object.entries(defaults).map(([k, v]) => [k, v])),
    '',
    '## Quy tắc cốt lõi',
    '1. Làm theo `PROCESS.md` cho mọi task.',
    '2. Đọc `rules/` liên quan trước khi code phần đó.',
    '3. Dùng skill trong `.claude/skills/` khi task chỉ định; skill nói khác `rules/` hay `docs/` thì theo `rules/` và `docs/`.',
    '4. Gắn đúng `data-testid` theo `docs/FRONTEND.md`.',
    '5. Thông báo hiển thị dùng **nguyên văn** trong `docs/FRONTEND.md` / `docs/API.md`.',
    '6. Không commit secret; chỉ dùng biến trong `.env.example`.',
    '7. Không sửa `acceptance/`, `playwright.config.ts`, `docs/`, `rules/`.',
    '8. Mọi giả định → `DECISIONS.md`.',
    '',
    '## Lệnh chuẩn',
    table(['Lệnh', 'Tác dụng'], [
      ['npm run doctor', 'Kiểm môi trường (chạy đầu tiên); `npm run doctor -- --fix` tự sửa'],
      ['npm run db:up', 'Bật database (Docker) và chờ sẵn sàng'],
      ['npm run dev:all', 'Chạy FE + BE'],
      ['npm run db:reset', 'Xóa DB, migrate, seed – **chỉ người dùng chạy**, Agent dùng `db:migrate` + `db:reseed`'],
      ['npm run db:migrate', 'Áp migration (không xóa dữ liệu)'],
      ['npm run db:reseed', 'Truncate + seed, dùng khi chạy test (server vẫn bật)'],
      ['npm run lint / typecheck / build', 'Kiểm tra L1 (lint gồm quét forbidden-patterns)'],
      ['npm run test', 'Unit test'],
      ['npm run acceptance', 'Test nghiệm thu'],
      ['npx playwright test --grep "@R05"', 'Chạy test của 1 yêu cầu'],
    ]),
  ].join('\n');
}

export { endpointHeading, pageHeading };
