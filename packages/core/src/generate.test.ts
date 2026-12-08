import { assembleBlueprint, ecommerceFixture } from '@aipso/blueprint';
import { MockProvider } from '@aipso/llm';
import { describe, expect, it } from 'vitest';
import { generatePackage } from './generate';
import { analyzeProject, buildPackage, designProject, mockResponses } from './pipeline';
import { sha256 } from './util';
import { validateBlueprint, validatePackage } from './validate';

const bp = assembleBlueprint({ ...ecommerceFixture, answers: {}, packVersion: '0.1.0' });

describe('golden: web bán hàng (S1)', () => {
  const result = generatePackage(bp);

  it('validator không có lỗi', () => {
    expect(result.report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(result.report.ok).toBe(true);
  });

  it('tất định – sinh 2 lần ra cùng nội dung', () => {
    const again = generatePackage(bp);
    expect([...again.files.entries()]).toEqual([...result.files.entries()]);
  });

  it('checksum .lock khớp từng file test', () => {
    const lock = JSON.parse(result.files.get('acceptance/.lock')!) as { files: Record<string, string> };
    expect(Object.keys(lock.files)).toContain('playwright.config.ts');
    for (const [p, h] of Object.entries(lock.files)) expect(sha256(result.files.get(p)!)).toBe(h);
  });

  it('task được sắp theo phụ thuộc và phủ mọi yêu cầu', () => {
    const ids = result.tasks.map((t) => t.id);
    expect(ids[0]).toBe('T01');
    for (const r of bp.requirements) expect(result.tasks.some((t) => t.scopes.includes(r.id))).toBe(true);
  });

  it('TASKS.md, PROMPT.md theo module: có vùng sở hữu, không còn làn và subagent backend/frontend', () => {
    const tasksMd = result.files.get('docs/TASKS.md')!;
    expect(tasksMd).toContain('Vùng sở hữu');
    expect(tasksMd).not.toMatch(/Làn/);
    const prompt = result.files.get('PROMPT.md')!;
    expect(prompt).not.toMatch(/backend-dev|frontend-dev|làn/i);
    expect(prompt).toContain('module-dev');
    expect(result.files.has('.claude/agents/module-dev.md')).toBe(true);
    expect(result.files.has('.claude/agents/backend-dev.md')).toBe(false);
    expect(result.files.get('PROCESS.md')).not.toMatch(/Hoàn thành backend|Hoàn thành frontend/);
  });

  it('PROMPT.md ngắn và trỏ tới TASKS', () => {
    const prompt = result.files.get('PROMPT.md')!;
    expect(prompt).toContain('docs/TASKS.md');
    expect(result.report.stats.promptTokensApprox).toBeLessThan(1500);
  });

  it('cài đặt một lệnh (R-ENV-6): setup.ps1 có BOM, setup.sh, devcontainer, deny hợp lệ', () => {
    expect(result.files.get('scripts/setup.ps1')!.charCodeAt(0)).toBe(0xfeff);
    expect(result.files.get('scripts/setup.sh')!.startsWith('#!/usr/bin/env bash')).toBe(true);
    const dc = JSON.parse(result.files.get('.devcontainer/devcontainer.json')!) as { containerEnv: Record<string, string> };
    expect(dc.containerEnv.AIPSO_DEVCONTAINER).toBe('1');
    const settings = JSON.parse(result.files.get('.claude/settings.json')!) as { permissions: { deny: string[] } };
    expect(settings.permissions.deny.some((d) => d.startsWith('Write('))).toBe(false);
    expect(JSON.parse(result.files.get('package.json')!).scripts['db:up']).toBe('node scripts/db-up.mjs');
    expect(result.files.get('PROMPT.md')).toContain('npm run doctor -- --fix');
  });

  it('frontend đọc .env ở gốc khung (VITE_API_URL): vite.config có envDir ".."', () => {
    expect(result.files.get('frontend/vite.config.ts')).toMatch(/envDir: '\.\.'/);
    expect(result.files.get('.env.example')).toContain('VITE_API_URL=');
  });

  it('giao diện duyệt ở M11 thay token preset ở DESIGN.md và index.css; quy tắc BR vào REQUIREMENTS.md; validator vẫn sạch', () => {
    const r1 = bp.requirements[0]!.id;
    const custom = assembleBlueprint({
      ...ecommerceFixture,
      answers: {},
      packVersion: '0.1.0',
      theme: { name: 'Framed sheet', idea: 'Tờ phiếu trắng, một màu nhấn xanh.', colors: { ground: '#f9fbfc', surface: '#ffffff', border: '#e8eaec', text: '#131416', muted: '#5d5f60', accent: '#1b6c80', positive: '#1e7b4f', negative: '#c4242a' }, font: 'IBM Plex Sans', radius: 8 },
      extra: { businessRules: [{ code: 'BR-01', statement: 'Chỉ món đang bán được hiển thị.', requirements: [r1] }] },
    });
    const g = generatePackage(custom);
    expect(g.report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const css = g.files.get('frontend/src/styles/index.css')!;
    expect(css).toContain('--color-primary: #1B6C80;');
    expect(css).toContain('--color-primary-hover: #185F71;');
    expect(css).toContain('--font-sans: IBM Plex Sans;');
    // Agent UX/UI không đặt warning: lấy màu của preset, token luôn đủ.
    expect(css).toMatch(/--color-warning: #[0-9A-F]{6};/);
    const design = g.files.get('docs/DESIGN.md')!;
    expect(design).toContain('Framed sheet');
    expect(design).toContain('docs/mockups/');
    expect(design).not.toContain('#F97316');
    const req = g.files.get('docs/REQUIREMENTS.md')!;
    expect(req).toContain('`BR-01` Chỉ món đang bán được hiển thị.');
    expect(req).toContain('## 4b. Quy tắc nghiệp vụ');
    // Gói CLI (không có theme, không BR) giữ nguyên: preset, không mục quy tắc.
    expect(result.files.get('docs/REQUIREMENTS.md')).not.toContain('Quy tắc nghiệp vụ');
    expect(result.files.get('frontend/src/styles/index.css')).toContain('#F97316');
  });

  it('chèn lưu ý phiên bản vào skill', () => {
    expect(result.files.get('.claude/skills/crud-module/SKILL.md')).toContain('Prisma 7');
    expect(result.files.get('.claude/skills/crud-module/SKILL.md')).not.toContain('VERSION_NOTES');
  });

  it('validator bắt tham chiếu anchor sai', () => {
    const broken = new Map(result.files);
    broken.set('PROMPT.md', `${broken.get('PROMPT.md')}\nXem \`docs/API.md#khong-co\`\n`);
    const issues = validatePackage(broken, result.tasks, bp, result.pack);
    expect(issues.some((i) => i.check === 'prompt-anchor')).toBe(true);
  });

  it('đề không có module auth (quán cà phê không đăng nhập): mẫu không tham chiếu anchor không tồn tại (lỗi L-03)', () => {
    const ren = (id: string) => (id === 'auth' ? 'tai-khoan' : id);
    const noAuth = { ...bp, modules: bp.modules.map((m) => ({ ...m, id: ren(m.id) })), endpoints: bp.endpoints.map((e) => ({ ...e, module: ren(e.module) })) };
    const anchors = generatePackage(noAuth).report.issues.filter((i) => i.check === 'prompt-anchor');
    expect(anchors).toEqual([]);
  });

  it('từ chối stack chưa khóa (R-LOCK)', () => {
    expect(() => generatePackage({ ...bp, stack: { ...bp.stack, locked: false } })).toThrow(/khóa/);
  });
});

describe('pipeline mock end-to-end', () => {
  it('analyze → design → build không lỗi', async () => {
    const deps = { provider: new MockProvider(mockResponses('ecommerce')) };
    const analysis = await analyzeProject(deps, ecommerceFixture.input);
    const design = await designProject(deps, { input: ecommerceFixture.input, analysis, answers: { Q1: 'Mock (luôn thành công)' } });
    expect(design.blueprint.stack.locked).toBe(true);
    const out = await buildPackage(design.blueprint);
    expect(out.report.ok).toBe(true);
  });

  it('tắt Test Agent: không gọi test, gói vẫn 0 lỗi, PROMPT/TASKS không đòi chạy nghiệm thu', async () => {
    const provider = new MockProvider(mockResponses('ecommerce'));
    const agents: string[] = [];
    const deps = { provider, onStep: (s: { agent: string }) => { agents.push(s.agent); } };
    const analysis = await analyzeProject(deps, ecommerceFixture.input);
    const design = await designProject(deps, { input: ecommerceFixture.input, analysis, answers: {} }, { testAgent: false });
    expect(agents.some((a) => a.startsWith('test'))).toBe(false);
    expect(design.blueprint.tests).toEqual([]);
    const out = await buildPackage(design.blueprint);
    expect(out.report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const prompt = out.files.get('PROMPT.md')!;
    const tasks = out.files.get('docs/TASKS.md')!;
    expect(prompt).not.toMatch(/npm run acceptance/);
    expect(tasks).not.toMatch(/playwright test|npm run acceptance/);
    expect(out.files.get('docs/TESTING.md')).toMatch(/Test Agent đang tắt/);
  });
});

describe('đăng ký tài khoản chỉ bắt buộc khi đề có khách tự tạo tài khoản', () => {
  const noRegister = (b: typeof bp) => ({
    ...b,
    endpoints: b.endpoints.filter((e) => e.path !== b.auth.registerEndpoint),
    tests: b.tests.filter((t) => !t.steps.some((s) => 'as' in s && s.as === 'new')),
  });
  const registerIssue = (b: typeof bp) => validateBlueprint(b).filter((i) => i.message.includes('endpoint đăng ký'));

  it('đề chỉ có nhân viên được quán cấp tài khoản (Cà Phê Mộc): không đòi POST /auth/register', () => {
    const staffOnly = noRegister({ ...bp, roles: [{ id: 'STAFF', name: 'Nhân viên quầy', description: '', kind: 'staff' as const }] });
    expect(registerIssue(staffOnly)).toEqual([]);
  });

  it('đề có vai trò khách hàng có tài khoản: vẫn đòi', () => {
    expect(registerIssue(noRegister(bp))).toHaveLength(1);
  });
});

describe('health check kiểm PostgreSQL (G3 chạy thật)', () => {
  const files = generatePackage(bp).files;
  it('health kiểm PostgreSQL bằng SELECT 1, DB lỗi thì 503', () => {
    const ctrl = files.get('backend/src/health/health.controller.ts')!;
    expect(files.get('backend/src/health/health.service.ts')).toContain('SELECT 1');
    expect(files.get('backend/src/app.module.ts')).toContain('providers: [HealthService]');
    expect(ctrl).toContain('ServiceUnavailableException');
    const spec = files.get('backend/src/health/health.controller.spec.ts')!;
    expect(spec).toContain("db: 'ok'");
    expect(spec).toContain("db: 'down'");
  });

  it('Jest của backend hiểu import đuôi .js của Prisma Client 7 (test service dùng PrismaService)', () => {
    const jest = JSON.parse(files.get('backend/package.json')!).jest;
    expect(jest.moduleNameMapper).toEqual({ '^(\\.{1,2}/.*)\\.js$': '$1' });
  });

  it('validateBlueprint bắt trùng tên trường hoặc tên cột trong cùng một entity', () => {
    const dup = structuredClone(bp);
    const user = dup.entities[0]!;
    user.fields.push({ ...user.fields[1]!, column: 'other_col' });
    expect(validateBlueprint(dup).some((i) => i.severity === 'error' && i.check === 'trùng-id' && i.message.includes(`Trường của ${user.name}`))).toBe(true);
    user.fields[user.fields.length - 1] = { ...user.fields[1]!, name: 'altField', column: user.fields[1]!.column ?? user.fields[1]!.name };
    expect(validateBlueprint(dup).some((i) => i.severity === 'error' && i.check === 'trùng-id' && i.message.includes(`Cột của ${user.name}`))).toBe(true);
  });
});
