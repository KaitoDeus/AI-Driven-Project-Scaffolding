import { DOMAIN_SKILL, domainModules } from '../render/domain-skill';
import type { Blueprint, Module, Page } from '@aipso/blueprint';
import type { ComposedPack } from '../packs';
import { pageAnchor } from '../render/docs';
import { anchor, grepTag, uniq } from '../util';
import { feZone, moduleLayout, pagesOf } from './modules';

export interface Task {
  id: string;
  key: string;
  phase: 'Nền tảng' | 'Module' | 'Tích hợp';
  title: string;
  deps: string[];
  scopes: string[];
  read: string[];
  skills: string[];
  done: string[];
  verify: string;
  /** Thư mục sở hữu của task module (glob); rỗng = không giới hạn ngoài danh sách cấm chung. */
  zone: string[];
}

/** Mục bắt buộc của docs/HDSD.md (task tích hợp viết, G4 kiểm). */
export const HDSD_SECTIONS = ['Cài đặt', 'Tài khoản dùng thử', 'Chức năng', 'Câu hỏi thường gặp'] as const;

/**
 * Prompt Fragment theo module (PROMPT-ASSEMBLY.md, R-SPEED): nền tảng T01–T03 → mỗi module một task làm cả BE và FE
 * trong vùng sở hữu, theo thứ tự phụ thuộc → tích hợp + HDSD. Cách chia lấy từ moduleLayout (dùng chung với Build Agent).
 */
export function buildTasks(bp: Blueprint, pack: ComposedPack): Task[] {
  const tasks: Omit<Task, 'id'>[] = [];
  const allScopes = bp.requirements.map((r) => r.id);
  const reqAnchor = (id: string) => {
    const r = bp.requirements.find((x) => x.id === id);
    return r ? `docs/REQUIREMENTS.md#${anchor(`${r.id} – ${r.title}`)}` : 'docs/REQUIREMENTS.md';
  };
  const layout = moduleLayout(bp);
  const hasTests = bp.tests.length > 0;
  const scaffolded = Boolean(pack.scaffold);
  const withAttached = (m: Module) => [m, ...(layout.attach.get(m.id) ?? [])];
  // Mỗi scope gán test API cho phần CUỐI (theo thứ tự) có scope đó; SEC chạm mọi module → chạy ở tích hợp.
  const apiScopes = new Set(bp.tests.filter((t) => t.level !== 'e2e' && t.scope !== 'SEC').map((t) => t.scope));
  const pagesFor = (id: string | null) => [...(id === null ? bp.pages.filter((p) => p.group === 'core') : []), ...pagesOf(bp, layout, id)];
  const scopesOf = (mods: Module[], pages: Page[]) => uniq([...mods.flatMap((m) => m.requirements), ...pages.flatMap((p) => p.requirements)]);
  const lastOf = new Map<string, string>();
  const auth = layout.auth;
  for (const s of scopesOf(auth ? withAttached(auth) : [], pagesFor(null))) lastOf.set(s, 'auth');
  for (const m of layout.ordered) for (const s of scopesOf(withAttached(m), pagesFor(m.id))) lastOf.set(s, `mod:${m.id}`);
  const apiGrep = (key: string, scopes: string[]) => scopes.filter((s) => lastOf.get(s) === key && apiScopes.has(s));

  const beDone = (mods: Module[]) => {
    const eps = bp.endpoints.filter((e) => mods.some((m) => m.id === e.module));
    return [
      ...(eps.length ? [`Endpoint: ${eps.map((e) => `\`${e.method} ${e.path}\``).join(', ')}`] : []),
      ...mods.filter((m) => m.internal).map((x) => `Module nội bộ \`${x.id}\`: ${x.responsibility}`),
      ...mods.flatMap((m) => m.transactions).map((t) => `Transaction: ${t}`),
      'Mọi lỗi trong API.md đúng mã + nguyên văn; unit test service cho mỗi edge case',
    ];
  };
  const feDone = (pages: Page[]) => {
    const apis = uniq(pages.flatMap((p) => p.apis));
    return [
      ...pages.map((p) => `\`${p.route}\` – ${p.name}: đủ testid, thông báo nguyên văn, 4 trạng thái`),
      ...(apis.length ? [`Gọi API đúng hợp đồng: ${apis.map((a) => `\`${a}\``).join(', ')}`] : []),
    ];
  };
  const zoneOf = (mods: Module[], id: string | null) => [...mods.map((m) => `backend/src/modules/${m.id}/**`), ...feZone(bp, layout, id, mods[0]?.id ?? null)];
  const moduleVerify = (grep: string[]) => `${pack.taskCommands.beModule} && ${pack.taskCommands.feShell}${grep.length ? ` && npx playwright test acceptance/api --grep "${grepTag(grep)}"` : ''}`;

  /* ---------------- Nền tảng */
  tasks.push({
    key: 'init', phase: 'Nền tảng', title: scaffolded ? 'Cài và kiểm khung có sẵn' : 'Khởi tạo monorepo', deps: [], scopes: [],
    read: ['docs/STRUCTURE.md', 'docs/STACK.md', 'rules/general.md'], skills: [],
    done: scaffolded
      ? [
        '`npm install` thành công (không `--force` / `--legacy-peer-deps`); không đổi phiên bản trong các `package.json`',
        `\`.env\` từ \`.env.example\`; \`npm run db:up\` bật được DB; \`npx playwright install chromium\` đã chạy`,
        `\`npm run dev:all\`: FE :${pack.ports.frontend} hiển thị trang rỗng; BE :${pack.ports.backend} trả \`GET /api/health\` → \`{ "status": "ok" }\``,
        ...(pack.taskHints.init ? [pack.taskHints.init] : []),
        'Commit `package-lock.json` ngay sau task này',
      ]
      : [
        'npm workspaces `frontend`, `backend`; cài **đúng** phiên bản `docs/STACK.md` (`--save-exact`)',
        'Mỗi workspace có script `dev`, `build`, `lint`, `typecheck`' + ' (backend thêm `test`, `db:reset`, `db:reseed`) – root `package.json` đã gọi sẵn các script này',
        `\`.env\` từ \`.env.example\`; \`npm run db:up\` bật được DB; \`npx playwright install chromium\` đã chạy`,
        `FE trống chạy :${pack.ports.frontend}; BE trống chạy :${pack.ports.backend} trả \`GET /api/health\` → \`{ "status": "ok" }\``,
        ...(pack.taskHints.init ? [pack.taskHints.init] : []),
        'Commit lockfile ngay sau task này',
      ],
    verify: pack.taskCommands.init,
    zone: [],
  });
  tasks.push({
    key: 'data', phase: 'Nền tảng', title: scaffolded ? 'Migration đầu tiên + seed' : 'Schema + migration + seed', deps: ['init'], scopes: allScopes,
    read: [
      `docs/DATABASE.md#${anchor('2. Bảng')}`,
      `docs/DATABASE.md#${anchor('4. Seed (BẮT BUỘC đúng – test nghiệm thu phụ thuộc)')}`,
      'rules/database.md',
      `docs/STACK.md#${anchor('Lưu ý phiên bản (đúng / sai)')}`,
    ],
    skills: ['postgres-performance'],
    done: [
      `Đủ ${bp.entities.length} model (${bp.entities.map((e) => e.name).join(', ')}) và ${bp.enums.length} enum đúng tuyệt đối DATABASE.md`,
      ...(pack.taskHints.schema ? [pack.taskHints.schema] : []),
      'Migration đầu tiên tạo được',
      'Seed đúng tuyệt đối mục Seed (cả id), có dữ liệu mẫu để dùng thử',
      ...(pack.taskHints.seed ? [pack.taskHints.seed] : []),
      'Có cả `db:reset` và `db:reseed`; chạy lại nhiều lần ra cùng dữ liệu, cùng id. **Không tự chạy `db:reset`** (Prisma chặn AI agent; không điền hộ sự đồng ý) – kiểm bằng `db:migrate` + `db:reseed`',
    ],
    verify: `${pack.taskCommands.schema} && ${pack.taskCommands.seed}`,
    zone: [],
  });
  const core = bp.pages.filter((p) => p.group === 'core');
  const authMods = auth ? withAttached(auth) : [];
  const authScopes = scopesOf(authMods, pagesFor(null));
  tasks.push({
    key: 'auth', phase: 'Nền tảng', title: auth ? `Đăng nhập (module ${auth.id}) + khung frontend` : 'Khung frontend', deps: ['data'],
    scopes: authScopes,
    read: uniq([
      ...(auth ? [`docs/API.md#${anchor(auth.id)}`, ...auth.requirements.filter((r) => r !== 'SEC').map(reqAnchor), 'rules/backend.md', 'rules/security.md'] : []),
      'docs/DESIGN.md', `docs/FRONTEND.md#${anchor('1. Thành phần chung')}`, `docs/FRONTEND.md#${anchor('2. Route')}`, 'rules/frontend.md',
      ...pagesOf(bp, layout, null).map((p) => `docs/FRONTEND.md#${pageAnchor(p)}`),
    ]),
    skills: [...(auth ? ['auth-jwt'] : []), 'frontend-page', 'react-performance'],
    done: [
      ...(auth ? beDone(authMods) : []),
      'Token `@theme` theo DESIGN.md; đủ component `ui/` trong DESIGN.md mục 3; layout shop/admin/auth',
      'Header + toast + hộp xác nhận + EmptyState đúng testid ở FRONTEND.md mục 1',
      ...(scaffolded
        ? [
          '`src/router.tsx` + trang rỗng đã có sẵn: hoàn thiện `auth/Guard.tsx` (kiểm quyền theo FRONTEND.md mục 1 + bọc layout) và AuthProvider/useAuth',
          '`lib/api.ts` đã có instance + `apiError`: thêm interceptor refresh 1 lần; `lib/format.ts` đã có `formatVND`, `formatDate` – dùng lại, không viết lại',
        ]
        : [
          'Router khai báo **đủ mọi route** trong FRONTEND.md mục 2 với guard `RequireAuth`/`RequireRole` (trang chưa làm hiển thị khung trống có tiêu đề)',
          'Client API + interceptor refresh; `formatVND`, `formatDate`',
        ]),
      ...core.map((p) => `Trang \`${p.route}\`: ${p.name}`),
      ...feDone(pagesOf(bp, layout, null)),
      'Thành phần dùng chung (`components/`, `lib/`, `auth/`) làm xong ở task này: task module sau chỉ dùng lại, không sửa',
    ],
    verify: moduleVerify(apiGrep('auth', authScopes)),
    zone: zoneOf(authMods, null),
  });

  /* ---------------- Module: mỗi module một task, BE + FE trong vùng sở hữu */
  // Module có quy tắc nghiệp vụ hoặc vòng đời trạng thái dùng thêm skill nghiệp vụ của đề.
  const domain = domainModules(bp);
  const ids = new Set(layout.ordered.map((m) => m.id));
  for (const m of layout.ordered) {
    const mods = withAttached(m);
    const pages = pagesOf(bp, layout, m.id);
    const scopes = scopesOf(mods, pages);
    const extra = mods.slice(1);
    tasks.push({
      key: `mod:${m.id}`, phase: 'Module',
      title: `Module ${m.id}${extra.length ? ` (+ ${extra.map((x) => x.id).join(', ')})` : ''}${pages.length ? ` · ${pages.length} trang` : ''}`,
      deps: uniq(['auth', ...m.dependsOn.filter((d) => ids.has(d)).map((d) => `mod:${d}`)]),
      scopes,
      read: uniq([
        `docs/API.md#${anchor(m.id)}`,
        ...m.requirements.filter((r) => r !== 'SEC').map(reqAnchor),
        'rules/backend.md',
        ...(m.requirements.includes('SEC') ? ['rules/security.md'] : []),
        ...(pages.length ? ['rules/frontend.md', ...pages.map((p) => `docs/FRONTEND.md#${pageAnchor(p)}`)] : []),
      ]),
      skills: ['crud-module', 'postgres-performance', ...(mods.some((x) => domain.has(x.id)) ? [DOMAIN_SKILL] : []), ...(pages.length ? ['frontend-page', 'react-performance', 'browser-check'] : [])],
      done: [...beDone(mods), ...feDone(pages), ...(pages.length ? ['Skill `browser-check`: mở các trang của module trên web đang chạy, bấm thử luồng của module, đúng testid, không lỗi console; lỗi thấy được thì sửa ngay'] : [])],
      verify: moduleVerify(apiGrep(`mod:${m.id}`, scopes)),
      zone: zoneOf(mods, m.id),
    });
  }

  /* ---------------- Tích hợp: chạy web, e2e, HDSD, nghiệm thu cuối */
  tasks.push({
    key: 'final', phase: 'Tích hợp', title: 'Tích hợp, hướng dẫn sử dụng, nghiệm thu cuối', deps: [], scopes: [...allScopes, 'SEC'],
    read: ['docs/TESTING.md', 'rules/testing.md', 'PROMPT.md', 'DECISIONS.md'], skills: ['run-acceptance', 'browser-check', 'verification-before-completion'],
    done: [
      `\`npm run dev:all\` chạy được; luồng chính theo FRONTEND.md đi được từ trang chủ (không lỗi console, không 404/500)`,
      'Skill `browser-check`: tự mở web, đi hết luồng chính, lỗi thấy được thì sửa; ảnh từng bước ở `docs/evidence/` (máy không có trình duyệt thì ghi "chưa chạy" vào HDSD)',
      ...(hasTests
        ? [
          '`npx playwright test acceptance/e2e` và `npx playwright test acceptance/security` pass; test fail → sửa code FE/BE (không sửa test)',
        ]
        : ['Lỗi do lệch hợp đồng → sửa phía sai so với docs/API.md']),
      `\`docs/HDSD.md\` (cùng ảnh \`docs/evidence/\` là thứ duy nhất được tạo trong docs/), dẫn ảnh theo từng bước: mục ${HDSD_SECTIONS.map((s) => `"${s}"`).join(', ')} (tài khoản lấy từ seed, mỗi chức năng một mục)`,
      'Cập nhật `PROCESS.md` (nếu đổi cách làm), `HISTORY.md`, `DECISIONS.md`; xử lý xong mọi `BLOCKED`',
      'Definition of Done trong `PROMPT.md` đạt hết; README chạy đúng từ đầu trên DB trống',
    ],
    verify: `npm run lint && npm run typecheck && npm run build && npm run test${hasTests ? ' && npm run acceptance' : ''}`,
    zone: [],
  });

  // Đánh số theo thứ tự (đã là thứ tự phụ thuộc). Task cuối phụ thuộc tất cả task trước (ghi "tất cả task trước").
  const idOf = new Map(tasks.map((t, i) => [t.key, `T${String(i + 1).padStart(2, '0')}`]));
  return tasks.map((t) => ({ ...t, id: idOf.get(t.key)!, deps: t.deps.map((d) => idOf.get(d)!).filter(Boolean) }));
}
