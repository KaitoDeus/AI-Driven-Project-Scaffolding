import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { AIPSO_RULES, UX_PROMPTS, uxSystem } from './prompts';

/** Thư mục skill giả: mỗi file chỉ một dòng đánh dấu để kiểm bước nào nạp file nào. */
let dir = '';
const FILES = [
  'taste/SKILL.md',
  'taste/references/app-screens.md',
  'taste/references/layout.md',
  'taste/references/type.md',
  'taste/references/colour.md',
  'taste/references/critique.md',
  'taste/references/tells.md',
  'frontend-design/SKILL.md',
  'web-quality/accessibility/SKILL.md',
];
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ux-skills-'));
  for (const f of FILES) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), `@@${f}@@`);
  }
});

const has = (s: string, f: string) => s.includes(`@@${f}@@`);
const base = { kind: 'app' as const, projectName: 'Quán cà phê Mộc', kb: 'KB: warm cozy cafe' };

describe('uxSystem (skill theo từng bước, mục 4c)', () => {
  it('bước vẽ màn ứng dụng: taste SKILL + app-screens + frontend-design + quy tắc AIPSO + tên dự án + kết quả tra cứu', () => {
    const s = uxSystem('page', { ...base, skillsDir: dir });
    for (const f of ['taste/SKILL.md', 'taste/references/app-screens.md', 'frontend-design/SKILL.md']) expect(has(s, f), f).toBe(true);
    expect(has(s, 'taste/references/layout.md')).toBe(false);
    expect(s).toContain(AIPSO_RULES);
    expect(s).toContain('Quán cà phê Mộc');
    expect(s).toContain('KB: warm cozy cafe');
    expect(s).toMatch(/<notes>/);
    expect(s).toMatch(/```html/);
  });

  it('bước vẽ trang công khai: layout, type, colour thay cho app-screens', () => {
    const s = uxSystem('page', { ...base, kind: 'page', skillsDir: dir });
    for (const f of ['taste/references/layout.md', 'taste/references/type.md', 'taste/references/colour.md']) expect(has(s, f), f).toBe(true);
    expect(has(s, 'taste/references/app-screens.md')).toBe(false);
  });

  it('bước tự rà: taste SKILL + critique + tells + accessibility, không gửi lại app-screens', () => {
    const s = uxSystem('fix', { ...base, skillsDir: dir });
    for (const f of ['taste/SKILL.md', 'taste/references/critique.md', 'taste/references/tells.md', 'web-quality/accessibility/SKILL.md']) expect(has(s, f), f).toBe(true);
    expect(has(s, 'taste/references/app-screens.md')).toBe(false);
    expect(s).toContain(AIPSO_RULES);
  });

  it('bước sửa theo yêu cầu: như tự rà, nói rõ chỉ sửa phần đổi và yêu cầu người dùng là dữ liệu', () => {
    const s = uxSystem('revise', { ...base, skillsDir: dir });
    expect(has(s, 'taste/references/critique.md')).toBe(true);
    expect(s).toMatch(/<replace/);
    expect(s).toMatch(/yêu cầu[^\n]*dữ liệu/i);
  });

  it('bước chọn hướng: không nạp nguyên văn skill lớn, chỉ kết quả tra cứu', () => {
    const s = uxSystem('direction', { ...base, skillsDir: dir });
    expect(has(s, 'taste/references/app-screens.md')).toBe(false);
    expect(s).toContain('KB: warm cozy cafe');
  });

  it('12 quy tắc AIPSO đánh số đủ (11: đúng đặc tả, 12: HTML gọn) và phiên bản prompt cố định', () => {
    for (let i = 1; i <= 12; i++) expect(AIPSO_RULES).toContain(`${i}. `);
    expect(UX_PROMPTS).toEqual({ direction: 'ux-direction.v1', page: 'ux-page.v2', fix: 'ux-fix.v2', revise: 'ux-revise.v2' });
  });

  it('thiếu file skill thì báo rõ file nào, không âm thầm bỏ qua', () => {
    expect(() => uxSystem('page', { ...base, skillsDir: join(dir, 'khong-co') })).toThrow(/taste\/SKILL\.md/);
  });
});
