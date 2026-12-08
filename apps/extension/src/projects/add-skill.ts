// "Thêm skill" cho khung đã dựng (menu … ở M0): nhập ý → tìm trên skills.sh → chọn → lấy, quét, chép vào .claude/skills/
// của khung và ghi vào CLAUDE.md của khung. Không dựng lại khung, không chạy đội Agent.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ARTIFACT_PATHS, ScaffoldReport, type SkillCandidate, type SkillInstall } from '@aipso/contracts';
import { fetchSkills, mergeSkillSection, parseFind, queryOf, rankFor, type SkillSource } from '@aipso/core/team';
import { AipsoStore } from '../store/aipso-store.js';
import { art } from './view.js';

/** Hỏi người dùng (hộp nhập, chọn nhiều) và báo tiến độ; tiêm vào để test không cần VS Code. */
export interface AddSkillUi {
  askWishes(): Promise<string[] | undefined>;
  pick(candidates: SkillCandidate[]): Promise<SkillCandidate[] | undefined>;
  progress(note: string): void;
}

export const EXTRA_SKILLS_PATH = 'design/skills-extra.json';

export type AddSkillResult =
  | { kind: 'cancelled' }
  | { kind: 'no-khung' }
  | { kind: 'not-found'; error: string | null }
  | { kind: 'done'; installs: SkillInstall[]; khungDir: string };

/** Tách ý người dùng gõ trong một ô: dấu phẩy, chấm phẩy hoặc xuống dòng; bỏ trống và trùng. */
export const splitWishes = (s: string) => [...new Set(s.split(/[,;\n]/).map((x) => x.trim().slice(0, 120)).filter((x) => x.length >= 2))].slice(0, 10);

export async function addSkillsToKhung(dir: string, ui: AddSkillUi, source: SkillSource, now: Date): Promise<AddSkillResult> {
  const store = new AipsoStore(dir);
  const report = (await art(store, ARTIFACT_PATHS.scaffold, ScaffoldReport))?.data ?? null;
  if (!report) return { kind: 'no-khung' };
  const khungDir = report.outDir === '.' ? dir : join(dir, report.outDir);
  const skillsDir = join(khungDir, '.claude', 'skills');
  const existing = new Set(await readdir(skillsDir).catch(() => [] as string[]));

  const wishes = await ui.askWishes();
  if (!wishes?.length) return { kind: 'cancelled' };
  const found: SkillCandidate[] = [];
  const taken = new Set<string>();
  let error: string | null = null;
  for (const wish of wishes) {
    const q = queryOf(wish);
    ui.progress(`Tìm skill: ${q}`);
    try {
      for (const c of rankFor(wish, parseFind(await source.find(q)), taken)) {
        if (existing.has(c.skill)) continue;
        taken.add(c.id);
        found.push(c);
      }
    } catch (e) {
      error = (e as Error).message.slice(0, 200);
      break;
    }
  }
  if (!found.length) return { kind: 'not-found', error };
  const picked = await ui.pick(found);
  if (!picked?.length) return { kind: 'cancelled' };

  ui.progress(`Lấy ${picked.length} skill và quét mẫu nguy hiểm`);
  const { files, installs } = await fetchSkills(picked, source, existing);
  for (const [p, c] of files) {
    const abs = join(khungDir, p);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, c);
  }
  const ok = installs.filter((x) => x.ok).map((x) => picked.find((c) => c.id === x.id)!);
  if (ok.length) {
    const md = join(khungDir, 'CLAUDE.md');
    const cur = await readFile(md, 'utf8').catch(() => '');
    if (cur) await writeFile(md, mergeSkillSection(cur, ok));
  }
  // Ghi lại để biết skill nào thêm sau khi dựng khung (dựng lại khung thì CLAUDE.md sinh lại, file skill vẫn còn).
  const prev = await readFile(join(store.root, EXTRA_SKILLS_PATH), 'utf8').then((s) => JSON.parse(s) as { added: unknown[] }).catch(() => ({ added: [] as unknown[] }));
  const added = [...prev.added, ...installs.map((x) => ({ ...x, wish: picked.find((c) => c.id === x.id)?.wish ?? '', at: now.toISOString() }))];
  await mkdir(join(store.root, 'design'), { recursive: true });
  await writeFile(join(store.root, EXTRA_SKILLS_PATH), `${JSON.stringify({ added }, null, 2)}\n`);
  return { kind: 'done', installs, khungDir };
}
