import type { Blueprint } from '@aipso/blueprint';
import type { Task } from './assemble/tasks';
import type { ComposedPack } from './packs';
import { anchor } from './util';

export interface Issue {
  severity: 'error' | 'warning';
  check: string;
  message: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: number;
  warnings: number;
  issues: Issue[];
  stats: Record<string, number>;
}

/** Ghép path endpoint có tham số (:code) thành regex để đối chiếu đường dẫn test. */
function pathRegex(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[a-zA-Z]+/g, '[^/?]+')}(?:\\?.*)?$`);
}

/* ------------------------------------------------------------ 1. Blueprint nhất quán */
export function validateBlueprint(bp: Blueprint): Issue[] {
  const issues: Issue[] = [];
  const err = (check: string, message: string) => issues.push({ severity: 'error', check, message });
  const warn = (check: string, message: string) => issues.push({ severity: 'warning', check, message });

  const reqIds = new Set(bp.requirements.map((r) => r.id));
  const scopeOk = (s: string) => s === 'SEC' || reqIds.has(s);
  const modIds = new Set(bp.modules.map((m) => m.id));
  const entIds = new Set(bp.entities.map((e) => e.name));
  const enumIds = new Set(bp.enums.map((e) => e.name));
  const epIds = new Set(bp.endpoints.map((e) => e.id));

  const dupe = (label: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) { if (seen.has(id)) err('trùng-id', `${label} trùng: ${id}`); seen.add(id); }
  };
  dupe('Yêu cầu', bp.requirements.map((r) => r.id));
  dupe('Endpoint', bp.endpoints.map((e) => e.id));
  dupe('Endpoint (method+path)', bp.endpoints.map((e) => `${e.method} ${e.path}`));
  dupe('Route', bp.pages.map((p) => p.route));
  dupe('Test', bp.tests.map((t) => t.id));
  dupe('Entity', bp.entities.map((e) => e.name));
  dupe('Bảng', bp.entities.map((e) => e.table));

  for (const m of bp.modules) {
    m.requirements.filter((r) => !scopeOk(r)).forEach((r) => err('tham-chiếu', `Module ${m.id} trỏ yêu cầu không tồn tại ${r}`));
    m.entities.filter((e) => !entIds.has(e)).forEach((e) => err('tham-chiếu', `Module ${m.id} trỏ entity không tồn tại ${e}`));
    m.dependsOn.filter((d) => !modIds.has(d)).forEach((d) => err('tham-chiếu', `Module ${m.id} phụ thuộc module không tồn tại ${d}`));
  }
  for (const e of bp.entities) {
    dupe(`Trường của ${e.name}`, e.fields.map((f) => f.name));
    dupe(`Cột của ${e.name}`, e.fields.map((f) => f.column ?? f.name));
    for (const f of e.fields) {
      if (f.type === 'ref' && (!f.ref || !entIds.has(f.ref.entity))) err('tham-chiếu', `${e.name}.${f.name} trỏ entity không tồn tại`);
      if (f.type === 'enum' && (!f.enum || !enumIds.has(f.enum))) err('tham-chiếu', `${e.name}.${f.name} trỏ enum không tồn tại`);
      if (f.type === 'string' && !f.max) err('đặc-tả-đủ', `${e.name}.${f.name} (string) thiếu độ dài tối đa`);
    }
    if (!e.fields.some((f) => f.type === 'id')) err('đặc-tả-đủ', `${e.name} thiếu khóa chính`);
  }
  const roleIds = new Set(bp.roles.map((r) => r.id));
  const unknownRoles = (auth: string) => (['public', 'auth', 'guest'].includes(auth) ? [] : auth.split(',').filter((r) => !roleIds.has(r)));
  for (const ep of bp.endpoints) unknownRoles(ep.auth).forEach((r) => err('tham-chiếu', `Endpoint ${ep.id} cho quyền vai trò không tồn tại ${r}`));
  for (const p of bp.pages) unknownRoles(p.auth).forEach((r) => err('tham-chiếu', `Trang ${p.route} cho quyền vai trò không tồn tại ${r}`));
  for (const ep of bp.endpoints) {
    if (!modIds.has(ep.module)) err('tham-chiếu', `Endpoint ${ep.id} thuộc module không tồn tại ${ep.module}`);
    ep.requirements.filter((r) => !scopeOk(r)).forEach((r) => err('tham-chiếu', `Endpoint ${ep.id} trỏ yêu cầu không tồn tại ${r}`));
    if (ep.paged && ep.method !== 'GET') warn('đặc-tả-đủ', `Endpoint ${ep.id} phân trang nhưng không phải GET`);
  }
  const allTestids = new Set([...bp.ui.testids.map((t) => t.id), ...bp.pages.flatMap((p) => p.testids.map((t) => t.id))]);
  for (const p of bp.pages) {
    p.apis.filter((a) => !epIds.has(a)).forEach((a) => err('tham-chiếu', `Trang ${p.route} gọi endpoint không tồn tại ${a}`));
    p.requirements.filter((r) => !scopeOk(r)).forEach((r) => err('tham-chiếu', `Trang ${p.route} trỏ yêu cầu không tồn tại ${r}`));
  }
  const routes = bp.pages.map((p) => p.route).filter((r) => r !== '*').map(pathRegex);
  const accounts = new Set(bp.seed.accounts.map((a) => a.email));
  for (const a of Object.values(bp.auth.actors)) if (!accounts.has(a.email)) err('tham-chiếu', `Tài khoản test ${a.email} không có trong seed`);
  if (!bp.endpoints.some((e) => e.method === 'POST' && e.path === bp.auth.loginEndpoint)) err('tham-chiếu', `Không có endpoint đăng nhập ${bp.auth.loginEndpoint}`);
  // Đăng ký chỉ bắt buộc khi đề có khách tự tạo tài khoản (vai trò customer) hoặc test cần tài khoản mới. Đề mà tài khoản
  // do quán cấp sẵn (seed) thì không có đăng ký; trước đây bắt buộc nên AI bịa trang "Tạo tài khoản nhân viên".
  const selfSignup = bp.roles.some((r) => r.kind === undefined || r.kind === 'customer') || bp.tests.some((t) => t.steps.some((s) => 'as' in s && s.as === 'new'));
  if (selfSignup && !bp.endpoints.some((e) => e.method === 'POST' && e.path === bp.auth.registerEndpoint)) err('tham-chiếu', `Không có endpoint đăng ký ${bp.auth.registerEndpoint}`);
  for (const id of Object.values(bp.auth.loginTestids)) if (!allTestids.has(id)) err('tham-chiếu', `testid đăng nhập ${id} không có trong FRONTEND`);

  /* test ↔ tài liệu */
  for (const t of bp.tests) {
    if (!scopeOk(t.scope)) err('tham-chiếu', `${t.id} trỏ yêu cầu không tồn tại ${t.scope}`);
    if (!t.id.startsWith(`AT-${t.scope}-`)) err('đặt-tên', `${t.id} không khớp scope ${t.scope}`);
    for (const s of t.steps) {
      if (s.do === 'request') {
        const path = s.path.replace(/\{\{[^}]+\}\}/g, 'x');
        if (!bp.endpoints.some((e) => e.method === s.method && pathRegex(e.path).test(path))) err('test-khớp-api', `${t.id}: ${s.method} ${s.path} không có trong API.md`);
      } else if ('testid' in s) {
        if (!allTestids.has(s.testid)) err('test-khớp-ui', `${t.id}: testid "${s.testid}" không có trong FRONTEND.md`);
      } else if (s.do === 'goto' || s.do === 'expectUrl') {
        const path = s.path.replace(/\{\{[^}]+\}\}/g, 'x');
        if (!routes.some((r) => r.test(path))) err('test-khớp-ui', `${t.id}: route ${s.path} không có trong FRONTEND.md`);
      }
    }
    if (t.level === 'e2e' && !t.steps.some((s) => s.do !== 'request')) warn('test', `${t.id} là e2e nhưng không có bước giao diện`);
    if (t.level !== 'e2e' && t.steps.some((s) => s.do !== 'request')) err('test', `${t.id} là ${t.level} nhưng có bước giao diện`);
  }

  /* ma trận phủ (ACCEPTANCE-TESTS mục 5) – bỏ qua khi Test Agent đang tắt (không có test nào) */
  if (!bp.tests.length) return issues;
  for (const r of bp.requirements) {
    const ts = bp.tests.filter((t) => t.scope === r.id);
    if (!ts.length) err('phủ-yêu-cầu', `${r.id} chưa có test nghiệm thu`);
    else {
      if (!ts.some((t) => t.polarity === 'happy')) warn('phủ-yêu-cầu', `${r.id} thiếu test luồng đúng`);
      if (!ts.some((t) => t.polarity === 'negative')) warn('phủ-yêu-cầu', `${r.id} thiếu test luồng lỗi`);
    }
  }
  const testedPaths = bp.tests.flatMap((t) => t.steps.filter((s) => s.do === 'request').map((s) => `${s.method} ${s.path.replace(/\{\{[^}]+\}\}/g, 'x')}`));
  for (const e of bp.endpoints) {
    if (!testedPaths.some((tp) => tp.startsWith(`${e.method} `) && pathRegex(e.path).test(tp.slice(e.method.length + 1)))) {
      warn('phủ-endpoint', `Endpoint ${e.method} ${e.path} chưa được test nào gọi trực tiếp`);
    }
  }
  const secStatuses = bp.tests.flatMap((t) => t.steps.filter((s) => s.do === 'request').map((s) => s.expect?.status));
  if (!secStatuses.includes(401)) warn('bảo-mật', 'Chưa có test 401 (không token)');
  if (!secStatuses.includes(403)) warn('bảo-mật', 'Chưa có test 403 (sai role)');
  return issues;
}

/* ------------------------------------------------------------ 2. Gói đầu ra */
/** Chữ mơ hồ bị cấm trong tài liệu gói (Zero-Question). Đội Agent extension dùng lại để chặn ngay tại Agent viết ra. */
export const AMBIGUOUS = /\bTBD\b|\bTODO\b|tùy chọn|nếu cần|v\.v\./i;
const SECRETS: Array<[string, RegExp]> = [
  ['openai/anthropic key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bghp_[A-Za-z0-9]{36}\b/],
  ['private key', /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/],
];

function headingsOf(md: string): Set<string> {
  return new Set(md.split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => anchor(l.replace(/^#+ /, ''))));
}

/** File Coding Agent tạo trong lúc build (task tích hợp): tài liệu được nhắc tới trước khi có. */
const AGENT_CREATED = new Set(['docs/HDSD.md', 'docs/evidence', 'docs/mockups']);

export function validatePackage(files: Map<string, string>, tasks: Task[], bp: Blueprint, pack: ComposedPack): Issue[] {
  const issues: Issue[] = [];
  const err = (check: string, message: string) => issues.push({ severity: 'error', check, message });
  const warn = (check: string, message: string) => issues.push({ severity: 'warning', check, message });

  /* Prompt Validator: mọi tham chiếu file + anchor tồn tại */
  const refDocs = ['PROMPT.md', 'docs/TASKS.md', 'PROCESS.md', 'CLAUDE.md', 'README.md', ...[...files.keys()].filter((k) => (k.startsWith('rules/') || k.startsWith('.claude/skills/')) && k.endsWith('.md'))];
  for (const doc of refDocs) {
    const text = files.get(doc);
    if (!text) { err('prompt', `Thiếu ${doc}`); continue; }
    for (const m of text.matchAll(/`((?:docs|rules|acceptance|scripts|\.claude)\/[^`\s#]*|[A-Z]+\.md|blueprint\.json|\.env\.example|playwright\.config\.ts)(?:#([^`\s]+))?`/g)) {
      const path = m[1]!.replace(/\/$/, '');
      const exists = files.has(path) || [...AGENT_CREATED].some((a) => path === a || path.startsWith(`${a}/`)) || [...files.keys()].some((k) => k.startsWith(`${path}/`));
      if (!exists) { err('prompt-tham-chiếu', `${doc} tham chiếu ${path} không tồn tại`); continue; }
      if (m[2] && path.endsWith('.md')) {
        if (!headingsOf(files.get(path)!).has(m[2])) err('prompt-anchor', `${doc} tham chiếu ${path}#${m[2]} – không có tiêu đề tương ứng`);
      }
    }
  }
  const ids = new Set<string>();
  for (const t of tasks) {
    t.deps.forEach((d) => { if (!ids.has(d)) err('task-phụ-thuộc', `${t.id} phụ thuộc ${d} chưa đứng trước`); });
    ids.add(t.id);
    for (const sk of t.skills) if (!files.has(`.claude/skills/${sk}/SKILL.md`)) err('task-skill', `${t.id} dùng skill ${sk} không có trong gói`);
    if (!t.verify) err('task', `${t.id} thiếu lệnh kiểm tra`);
    if (!t.done.length) err('task', `${t.id} thiếu điều kiện đạt`);
  }
  for (const r of bp.requirements) {
    if (!tasks.some((t) => t.key !== 'final' && t.scopes.includes(r.id))) err('task-phủ', `${r.id} không thuộc task nào`);
  }
  const promptTokens = Math.ceil((files.get('PROMPT.md') ?? '').length / 3.5);
  if (promptTokens > 1500) warn('prompt-kích-thước', `PROMPT.md ~${promptTokens} token (> 1500)`);

  /* Zero-Question: từ mơ hồ trong đặc tả */
  for (const doc of ['docs/REQUIREMENTS.md', 'docs/API.md', 'docs/FRONTEND.md', 'docs/DATABASE.md']) {
    const lines = (files.get(doc) ?? '').split('\n');
    lines.forEach((l, i) => { if (AMBIGUOUS.test(l)) err('mơ-hồ', `${doc}:${i + 1} chứa từ mơ hồ: "${l.trim().slice(0, 80)}"`); });
  }

  /* forbidden-patterns trên file mã sinh ra */
  for (const [path, text] of files) {
    for (const fp of pack.forbiddenPatterns) {
      if (!fp.files.some((ext) => path.endsWith(ext))) continue;
      if (new RegExp(fp.pattern, 'm').test(text)) err('forbidden-pattern', `${path}: [${fp.id}] ${fp.message}`);
    }
  }

  /* secret */
  for (const [path, text] of files) {
    for (const [name, re] of SECRETS) if (re.test(text)) err('secret', `${path} có thể chứa ${name}`);
  }

  /* bắt buộc */
  for (const must of ['PROMPT.md', 'CLAUDE.md', 'PROCESS.md', 'docs/TASKS.md', 'docs/TESTING.md', 'acceptance/.lock', 'playwright.config.ts', '.claude/settings.json', 'blueprint.json']) {
    if (!files.has(must)) err('bắt-buộc', `Thiếu ${must}`);
  }
  /* tên chỉ khác hoa/thường (R-GEN-2) */
  const lower = new Map<string, string>();
  for (const p of files.keys()) {
    const k = p.toLowerCase();
    if (lower.has(k) && lower.get(k) !== p) err('tên-file', `${p} và ${lower.get(k)} chỉ khác hoa/thường`);
    lower.set(k, p);
  }
  return issues;
}

export function summarize(issues: Issue[], stats: Record<string, number>): ValidationReport {
  const errors = issues.filter((i) => i.severity === 'error').length;
  return { ok: errors === 0, errors, warnings: issues.length - errors, issues, stats };
}
