import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mergeSkillSection, type SkillSource } from '@aipso/core/team';
import { addSkillsToKhung, EXTRA_SKILLS_PATH, splitWishes, type AddSkillUi } from './add-skill.js';

let root: string;
const put = async (rel: string, data: unknown) => {
  const p = join(root, rel);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, typeof data === 'string' ? data : JSON.stringify(data));
};
const art = (data: unknown) => ({ meta: { kind: 'scaffold', owner: 'scaffold', schemaVersion: 1, inputs: {}, hash: 'a'.repeat(64), runId: 'r', producedAt: '2026-12-08T00:00:00.000Z' }, data });
const scaffold = { slug: 'quancafe', files: 100, counts: { requirements: 2, entities: 3, endpoints: 5, pages: 3, modules: 2 }, validator: { errors: 0, warnings: 0, issues: [] }, outDir: 'quancafe' };
const FIND = 'prisma/skills@prisma-postgres 459.7K installs\n└ https://skills.sh/prisma/skills/prisma-postgres\n\nwshobson/agents@postgresql-table-design 30.1K installs\n└ https://skills.sh/wshobson/agents/postgresql-table-design\n\nsomeone/x@crud-module 9K installs\n';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI skill '));
  await put('.aipso/project.json', { id: 'x' });
  await put('.aipso/design/scaffold.json', art(scaffold));
  await put('quancafe/CLAUDE.md', '# Quán cà phê\n\n## Quy tắc\n\n- Theo rules/\n');
  await put('quancafe/.claude/skills/crud-module/SKILL.md', '# có sẵn');
});
afterEach(async () => rm(root, { recursive: true, force: true }));

const source: SkillSource = {
  find: async () => FIND,
  fetch: async (c) => ({ files: new Map([['SKILL.md', `---\nname: ${c.skill}\n---\n`]]), hash: `h-${c.skill}` }),
};
const ui = (pick: (ids: string[]) => string[], wishes = ['tối ưu DB']): AddSkillUi & { shown: string[] } => {
  const shown: string[] = [];
  return {
    shown,
    askWishes: async () => wishes,
    pick: async (cands) => {
      shown.push(...cands.map((c) => c.id));
      const want = pick(cands.map((c) => c.id));
      return cands.filter((c) => want.includes(c.id));
    },
    progress: () => {},
  };
};

describe('Thêm skill cho khung đã dựng (menu … ở M0)', () => {
  it('tìm, bỏ skill trùng tên skill có sẵn, chép skill chọn vào .claude/skills/ của khung, ghi CLAUDE.md và .aipso', async () => {
    const u = ui((ids) => [ids[0]!]);
    const r = await addSkillsToKhung(root, u, source, new Date('2026-12-08T07:00:00Z'));
    expect(r.kind).toBe('done');
    expect(u.shown).toEqual(['prisma/skills@prisma-postgres', 'wshobson/agents@postgresql-table-design']);
    expect(await readFile(join(root, 'quancafe/.claude/skills/prisma-postgres/SKILL.md'), 'utf8')).toContain('name: prisma-postgres');
    const md = await readFile(join(root, 'quancafe/CLAUDE.md'), 'utf8');
    expect(md).toContain('## Skill thêm theo yêu cầu');
    expect(md).toContain('- `prisma-postgres` (prisma/skills): dùng khi tối ưu DB');
    const rec = JSON.parse(await readFile(join(root, '.aipso', EXTRA_SKILLS_PATH), 'utf8')) as { added: { id: string; ok: boolean; at: string }[] };
    expect(rec.added).toEqual([expect.objectContaining({ id: 'prisma/skills@prisma-postgres', ok: true, at: '2026-12-08T07:00:00.000Z' })]);
    // Thêm lần hai: skill đã cài không hiện lại, CLAUDE.md không lặp dòng.
    const u2 = ui((ids) => ids);
    await addSkillsToKhung(root, u2, source, new Date());
    expect(u2.shown).toEqual(['wshobson/agents@postgresql-table-design']);
    const md2 = await readFile(join(root, 'quancafe/CLAUDE.md'), 'utf8');
    expect(md2.match(/prisma-postgres`/g)).toHaveLength(1);
    expect(md2).toContain('postgresql-table-design');
  });

  it('chưa có khung, bỏ trống ý, mất mạng: không ghi gì', async () => {
    await rm(join(root, '.aipso/design/scaffold.json'));
    expect((await addSkillsToKhung(root, ui(() => []), source, new Date())).kind).toBe('no-khung');
    await put('.aipso/design/scaffold.json', art(scaffold));
    expect((await addSkillsToKhung(root, ui(() => [], []), source, new Date())).kind).toBe('cancelled');
    const offline = { ...source, find: async () => { throw new Error('ENOTFOUND skills.sh'); } };
    expect(await addSkillsToKhung(root, ui(() => []), offline, new Date())).toEqual({ kind: 'not-found', error: 'ENOTFOUND skills.sh' });
    expect(await readFile(join(root, 'quancafe/CLAUDE.md'), 'utf8')).not.toContain('Skill thêm');
  });

  it('tách ý: dấu phẩy, chấm phẩy, xuống dòng; bỏ trống và trùng', () => {
    expect(splitWishes('tối ưu DB, kiểm thử e2e; tối ưu DB\n x')).toEqual(['tối ưu DB', 'kiểm thử e2e']);
  });

  it('mục skill trong CLAUDE.md: chèn trước mục sau, giữ phần còn lại', () => {
    const md = '# A\n\n## Skill thêm theo yêu cầu\n\nGhi chú\n\n- `a` (o/r): dùng khi x\n\n## Khác\n\nnội dung\n';
    const out = mergeSkillSection(md, [{ skill: 'b', repo: 'o/r', wish: 'y' }, { skill: 'a', repo: 'o/r', wish: 'x' }]);
    expect(out).toBe('# A\n\n## Skill thêm theo yêu cầu\n\nGhi chú\n\n- `a` (o/r): dùng khi x\n- `b` (o/r): dùng khi y\n\n## Khác\n\nnội dung\n');
    expect(mergeSkillSection('# A\n', [])).toBe('# A\n');
  });
});
