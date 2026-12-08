import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('đóng gói .vsix', () => {
  it('mọi file esbuild sinh ra (trừ .map) đều được đưa vào .vsix', () => {
    const outs = [...readFileSync(join(root, 'esbuild.mjs'), 'utf8').matchAll(/outfile: '([^']+)'/g)].map((m) => m[1]);
    expect(outs).toContain('dist/runner.cjs');
    const allowed = readFileSync(join(root, '.vscodeignore'), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('!')).map((l) => l.slice(1));
    for (const f of outs) expect(allowed, f).toContain(f);
  });
});

describe('gói skill thiết kế trong .vsix (FR-70, NFR-16)', () => {
  const skills = join(root, 'skills');
  const manifest = () => JSON.parse(readFileSync(join(skills, 'manifest.json'), 'utf8')) as { files: { path: string; sha256: string; skill: string }[]; skills: { id: string; license: string; author: string }[] };

  it('.vscodeignore đưa thư mục skills vào gói', () => {
    expect(readFileSync(join(root, '.vscodeignore'), 'utf8')).toMatch(/^!skills\/\*\*$/m);
  });

  it('có đủ file các bước cần, không có script gọi mạng hay Python', () => {
    const paths = manifest().files.map((f) => f.path);
    for (const p of ['taste/SKILL.md', 'taste/references/app-screens.md', 'taste/scripts/inspect.mjs', 'taste/scripts/draw.mjs', 'taste/scripts/lib/cdp.mjs', 'taste/library/app.json', 'frontend-design/SKILL.md', 'ui-ux-pro-max/data/products.csv', 'web-quality/accessibility/SKILL.md']) expect(paths, p).toContain(p);
    expect(paths.some((p) => /assets\.mjs$|\.py$/.test(p))).toBe(false);
  });

  it('mã băm trong manifest khớp file thật', async () => {
    const { createHash } = await import('node:crypto');
    for (const f of manifest().files) expect(createHash('sha256').update(readFileSync(join(skills, f.path))).digest('hex'), f.path).toBe(f.sha256);
  });

  it('script đóng gói không gọi mạng (ngoại lệ có lý do: inspect.mjs tự phục vụ file cục bộ)', () => {
    const ALLOW = new Set(['taste/scripts/inspect.mjs']);
    for (const f of manifest().files.filter((x) => /\.(mjs|js|cjs)$/.test(x.path) && !ALLOW.has(x.path))) {
      expect(readFileSync(join(skills, f.path), 'utf8'), f.path).not.toMatch(/\bfetch\(|https?\.request\(|new WebSocket\('ws[s]?:\/\/(?!127\.0\.0\.1|localhost)/);
    }
  });

  it('THIRD_PARTY_NOTICES có tác giả và giấy phép của mọi skill đóng gói', () => {
    const notices = readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    for (const s of manifest().skills) {
      expect(notices, s.id).toContain(s.author);
      expect(notices, s.id).toContain(s.license);
    }
  });
});

describe('prompt Agent UX/UI dựng được từ skill đã đóng gói', () => {
  it('mọi bước tìm thấy file skill thật; bước vẽ màn ứng dụng dưới 60k token (~4 ký tự/token)', async () => {
    const { uxSystem } = await import('@aipso/core/team');
    const o = { skillsDir: join(root, 'skills'), projectName: 'Quán cà phê Mộc', kb: '' };
    for (const step of ['direction', 'page', 'fix', 'revise'] as const) for (const kind of ['app', 'page'] as const) expect(() => uxSystem(step, { ...o, kind }), `${step}/${kind}`).not.toThrow();
    const page = uxSystem('page', { ...o, kind: 'app' });
    expect(page).toContain('# App screens');
    expect(page.length / 4).toBeLessThan(60_000);
  });
});
