import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assembleBlueprint, ecommerceFixture } from '@aipso/blueprint';
import type { G3Report } from '@aipso/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { BuildPart } from '../../assemble/modules';
import { generatePackage } from '../../generate';
import { applyApprovedTheme, approvedMockups, briefPath, buildBrief, readRefs, reqIds, sectionOf, taskBlockOf, writeBuildContext } from './build-context';
import { cleanupTemp, tempDir } from './temp-repo';

afterEach(cleanupTemp);

const TASKS = [
  '# TASKS.md',
  '',
  '## Nền tảng',
  '',
  '- [x] **T01 – Cài và kiểm khung có sẵn**',
  '  - Phụ thuộc: — · Yêu cầu: —',
  '  - Đọc: `docs/STACK.md`',
  '  - Kiểm tra: `npm install`',
  '',
  '## Module',
  '',
  '- [ ] **T04 – Module ordering · 1 trang**',
  '  - Phụ thuộc: T03 · Yêu cầu: R01, R02',
  '  - Vùng sở hữu: `backend/src/modules/ordering/**`',
  '  - Đọc: `docs/API.md#ordering`, `docs/REQUIREMENTS.md#r01--xem-menu`, `docs/REQUIREMENTS.md#r02--chọn-món`, `rules/backend.md`, `docs/BIG.md`, `docs/MISSING.md#x`',
  '  - Kiểm tra: `npm test`',
  '',
  '- [ ] **T05 – Module order-management**',
  '  - Phụ thuộc: T03 · Yêu cầu: R10',
  '  - Đọc: `docs/API.md#order-management`',
  '',
  '## Tích hợp',
].join('\n');

const REQ = [
  '# REQUIREMENTS.md',
  '## 3. Chi tiết',
  '',
  '### R01 – Xem menu',
  '- **Mô tả:** Khách xem món đang bán.',
  '- **Quy tắc nghiệp vụ:**',
  '  - `BR-01` Chỉ món đang bán được hiển thị.',
  '',
  '### R02 – Chọn món',
  '- **Mô tả:** Chọn size.',
  '```md',
  '### Không phải tiêu đề (trong khối code)',
  '```',
  '',
  '### R03 – Khác',
  '- **Mô tả:** Không thuộc T04.',
  '## 4. Phi chức năng',
].join('\n');

const API = ['# API.md', '## ordering', '- `GET /menu`', '### Lỗi', '- 400', '## order-management', '- `POST /auth/login`'].join('\n');

const files: Record<string, string> = {
  'docs/TASKS.md': TASKS,
  'docs/REQUIREMENTS.md': REQ,
  'docs/API.md': API,
  'rules/backend.md': '# Backend\n- Dùng DTO.',
  'docs/BIG.md': `# Big\n${'x'.repeat(7_000)}`,
};
const read = (p: string) => files[p] ?? null;

const part = (key: BuildPart['key'], taskIds: string[], moduleId: string | null = null): BuildPart => ({ key, moduleId, taskIds, dependsOn: [], zone: [], restricted: key.startsWith('mod:') });
const g3 = { status: 'passed', rounds: 0, steps: [{ id: 'install', ok: true, ms: 1, tail: '' }, { id: 'health', ok: true, ms: 1, tail: '' }], fixes: [], patchesApplied: [], designIssue: null } as unknown as G3Report;

describe('áp giao diện M11 lúc build (Agent UX/UI chỉ vẽ, khung không dựng lại)', () => {
  const gen = generatePackage(assembleBlueprint({ ...ecommerceFixture, answers: {}, packVersion: '0.1.0' }));
  const meta = { kind: 'x', owner: 'ux', schemaVersion: 1, inputs: {}, hash: 'x', runId: 'r', producedAt: '2026-12-07T00:00:00.000Z' };
  function setup(final: boolean, css?: string) {
    const root = tempDir();
    const khung = join(root, 'khung');
    for (const p of ['blueprint.json', 'docs/DESIGN.md', 'frontend/src/styles/index.css']) {
      mkdirSync(join(khung, p, '..'), { recursive: true });
      writeFileSync(join(khung, p), p.endsWith('index.css') && css !== undefined ? css : gen.files.get(p)!);
    }
    const ui = join(root, '.aipso', 'design', 'ui');
    mkdirSync(ui, { recursive: true });
    const direction = { id: 'framed', name: 'Framed sheet', idea: 'Tờ phiếu trắng.', seed: 1, kind: 'app', tokens: { colors: { accent: '#1b6c80', ground: '#f9fbfc' }, font: 'IBM Plex Sans', radius: 8, gap: 24 } };
    writeFileSync(join(ui, 'ui.json'), JSON.stringify({ meta, data: { directions: [direction], recommended: 'framed', reason: 'r', pages: [], chosen: 'framed' } }));
    if (final) writeFileSync(join(ui, 'final.json'), JSON.stringify({ meta, data: { by: 'user', uiHash: 'h' } }));
    return { khung, aipso: join(root, '.aipso') };
  }

  it('đã duyệt: viết lại token ở index.css và DESIGN.md theo hướng đã chọn; phần khác của DESIGN.md giữ nguyên', () => {
    const s = setup(true);
    expect(applyApprovedTheme(s.khung, s.aipso)).toEqual(['frontend/src/styles/index.css', 'docs/DESIGN.md']);
    const css = readFileSync(join(s.khung, 'frontend/src/styles/index.css'), 'utf8');
    expect(css).toContain('--color-primary: #1B6C80;');
    expect(css).not.toContain('#F97316');
    const design = readFileSync(join(s.khung, 'docs/DESIGN.md'), 'utf8');
    expect(design).toContain('Framed sheet');
    expect(design).toContain('## 4. Wireframe dạng chữ');
  });

  it('chưa duyệt: không đụng khung; index.css người dùng tự viết (không có dấu AIPSO sinh): giữ nguyên', () => {
    const a = setup(false);
    expect(applyApprovedTheme(a.khung, a.aipso)).toEqual([]);
    expect(readFileSync(join(a.khung, 'frontend/src/styles/index.css'), 'utf8')).toContain('#F97316');
    const b = setup(true, ':root { --mine: red; }');
    expect(applyApprovedTheme(b.khung, b.aipso)).toEqual(['docs/DESIGN.md']);
    expect(readFileSync(join(b.khung, 'frontend/src/styles/index.css'), 'utf8')).toBe(':root { --mine: red; }');
  });
});

describe('gói ngữ cảnh build (docs/build/<phần>.md)', () => {
  it('tách task, dòng Đọc, mã requirement; mục markdown theo anchor dừng ở tiêu đề cùng cấp, bỏ qua tiêu đề trong khối code', () => {
    const b = taskBlockOf(TASKS, 'T04')!;
    expect(b.startsWith('- [ ] **T04')).toBe(true);
    expect(b).not.toContain('T05');
    expect(taskBlockOf(TASKS, 'T01')!.startsWith('- [ ] **T01')).toBe(true);
    expect(taskBlockOf(TASKS, 'T99')).toBeNull();
    expect(readRefs(b)).toEqual(['docs/API.md#ordering', 'docs/REQUIREMENTS.md#r01--xem-menu', 'docs/REQUIREMENTS.md#r02--chọn-món', 'rules/backend.md', 'docs/BIG.md', 'docs/MISSING.md#x']);
    expect(reqIds(b)).toEqual(['R01', 'R02']);
    const r02 = sectionOf(REQ, 'r02--chọn-món')!;
    expect(r02).toContain('Chọn size');
    expect(r02).toContain('Không phải tiêu đề');
    expect(r02).not.toContain('R03');
    expect(sectionOf(API, 'ordering')).toContain('### Lỗi');
    expect(sectionOf(API, 'ordering')).not.toContain('POST /auth/login');
    expect(sectionOf(API, 'khong-co')).toBeNull();
  });

  it('module: chép đúng mục cần đọc (gồm quy tắc BR), file nhỏ chép cả, file dài và mục không có thì trỏ tới; chỉ trang mẫu của module', () => {
    const md = buildBrief({
      part: part('mod:ordering', ['T04'], 'ordering'),
      tasksMd: TASKS,
      read,
      g3,
      mockups: [
        { path: 'docs/mockups/menu.html', name: 'Xem menu', requirements: ['R01'] },
        { path: 'docs/mockups/admin.html', name: 'Quản trị đơn', requirements: ['R10'] },
      ],
    });
    expect(md).toContain('# Ngữ cảnh build: T04');
    expect(md).toContain('`BR-01` Chỉ món đang bán được hiển thị.');
    expect(md).toContain('- `GET /menu`');
    expect(md).not.toContain('POST /auth/login');
    expect(md).toContain('Dùng DTO.');
    expect(md).not.toContain('xxxxxxxxxx');
    expect(md).toMatch(/Đọc thêm khi cần[\s\S]*`docs\/BIG\.md`/);
    // File không có trong khung: bỏ qua, không trỏ tới chỗ không tồn tại.
    expect(md).not.toContain('- `docs/MISSING.md#x`');
    expect(md).toContain('docs/mockups/menu.html');
    expect(md).not.toContain('docs/mockups/admin.html');
    // Tiêu đề trong phần trích hạ cấp, không chen vào cấu trúc gói; không nói về G3 ở phần module.
    expect(md).toContain('#### R01 – Xem menu');
    // Khung cũ chưa có BR trong REQUIREMENTS.md: lấy từ Mô hình nghiệp vụ, đúng quy tắc của phần này, không lặp quy tắc đã có.
    const rules = [
      { code: 'BR-01', statement: 'Chỉ món đang bán được hiển thị.', requirements: ['R01'] },
      { code: 'BR-07', statement: 'Mỗi dòng tối đa 10 ly.', requirements: ['R02'] },
      { code: 'BR-09', statement: 'Chỉ quản trị đổi trạng thái.', requirements: ['R10'] },
    ];
    const withRules = buildBrief({ part: part('mod:ordering', ['T04'], 'ordering'), tasksMd: TASKS, read, rules });
    expect(withRules).toContain('## Quy tắc nghiệp vụ (Mô hình nghiệp vụ)');
    expect(withRules).toContain('- `BR-07` Mỗi dòng tối đa 10 ly. (R02)');
    expect(withRules).not.toContain('BR-09');
    expect(withRules.match(/BR-01/g)).toHaveLength(1);
    expect(md).not.toContain('Khung đã chạy được');
    // Tất định.
    expect(buildBrief({ part: part('mod:ordering', ['T04'], 'ordering'), tasksMd: TASKS, read, g3, mockups: [] })).toBe(buildBrief({ part: part('mod:ordering', ['T04'], 'ordering'), tasksMd: TASKS, read, g3, mockups: [] }));
  });

  it('nền tảng: báo khung đã qua G3, không cài lại; mọi trang mẫu', () => {
    const md = buildBrief({ part: part('foundation', ['T01']), tasksMd: TASKS, read, g3, mockups: [{ path: 'docs/mockups/admin.html', name: 'Quản trị', requirements: ['R10'] }] });
    expect(md).toContain('Khung đã chạy được (G3 đạt)');
    expect(md).toContain('install, health đều đạt');
    expect(md).toContain('KHÔNG cài lại');
    expect(md).toContain('docs/mockups/admin.html');
    expect(buildBrief({ part: part('foundation', ['T01']), tasksMd: TASKS, read, g3: { ...g3, status: 'failed' } })).not.toContain('G3 đạt');
  });

  it('writeBuildContext: chép trang mẫu của hướng đã duyệt (cả khi chưa duyệt thì không), ghi gói từng phần', () => {
    const root = tempDir();
    const khung = join(root, 'khung');
    const aipso = join(root, '.aipso');
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(join(khung, p, '..'), { recursive: true });
      writeFileSync(join(khung, p), c);
    }
    const ui = join(aipso, 'design', 'ui');
    mkdirSync(join(ui, 'mockups', 'framed'), { recursive: true });
    mkdirSync(join(ui, 'mockups', 'other'), { recursive: true });
    writeFileSync(join(ui, 'mockups', 'framed', 'menu.html'), '<main>menu</main>');
    writeFileSync(join(ui, 'mockups', 'other', 'menu.html'), '<main>khác</main>');
    const meta = { kind: 'ui', owner: 'ux', schemaVersion: 1, inputs: {}, hash: 'x', runId: 'r', producedAt: '2026-12-07T00:00:00.000Z' };
    writeFileSync(join(ui, 'ui.json'), JSON.stringify({ meta, data: { chosen: 'framed', pages: [
      { id: 'menu', name: 'Xem menu', direction: 'framed', html: 'mockups/framed/menu.html' },
      { id: 'menu', name: 'Xem menu', direction: 'other', html: 'mockups/other/menu.html' },
      { id: 'evil', name: 'x', direction: 'framed', html: '../../../secret.html' },
    ] } }));
    writeFileSync(join(ui, 'brief.json'), JSON.stringify({ meta, data: { pages: [{ id: 'menu', name: 'Xem menu', requirements: ['R01'] }] } }));
    // Chưa duyệt (chưa có final.json): không chép.
    expect(approvedMockups(aipso)).toEqual([]);
    writeFileSync(join(ui, 'final.json'), JSON.stringify({ meta, data: { by: 'user', uiHash: 'h' } }));
    const parts = [{ part: part('foundation', ['T01']), dir: '_foundation' }, { part: part('mod:ordering', ['T04'], 'ordering'), dir: 'ordering' }];
    const written = writeBuildContext({ khung, aipsoDir: aipso, parts, g3 });
    expect(written).toEqual(['docs/mockups/menu.html', briefPath('_foundation'), briefPath('ordering')]);
    expect(readFileSync(join(khung, 'docs/mockups/menu.html'), 'utf8')).toBe('<main>menu</main>');
    expect(readFileSync(join(khung, 'docs/build/ordering.md'), 'utf8')).toContain('docs/mockups/menu.html` : Xem menu (R01)'.replace('` :', '`:'));
  });
});
