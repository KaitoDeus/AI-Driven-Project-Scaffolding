import { ARTIFACT_PATHS, SkillCandidates, type SkillCandidate, type SkillInstall } from '@aipso/contracts';
import { parseFind, queryOf, rankFor, scanSkill, SKILL_ID, TRUSTED_OWNERS, type SkillSource } from '../runtime/skills';
import type { TeamTask } from '../types';
import type { TeamInput } from './analysis';

/**
 * Tìm skill cho khung theo ý người dùng nhập ở M1 (S2-24). Agent tổng làm bằng code, không gọi AI; chạy song song phân tích.
 * Không có ý nào thì không gọi mạng. Mất mạng hoặc chưa có Node: ghi lỗi, luồng chính không dừng.
 */
export function skillsFindTask(input: TeamInput, source: SkillSource): TeamTask<SkillCandidates> {
  const wishes = input.topic.skillWishes ?? [];
  return {
    id: 'skills-find',
    agent: 'orchestrator',
    step: 'analyze',
    version: 'skills-find.v1',
    userInput: { wishes },
    inputs: [],
    output: { kind: 'skillCandidates', path: ARTIFACT_PATHS.skills, schema: SkillCandidates },
    run: async (ctx) => {
      // Ý là mã skill cụ thể (người dùng chọn từ kết quả tìm ở M1): tìm theo tên skill để lấy lượt cài, giữ đúng skill đó.
      const queries = wishes.map((wish) => ({ wish, query: SKILL_ID.exec(wish)?.[3] ?? queryOf(wish) })).filter((q) => q.query.length >= 2);
      const candidates: SkillCandidate[] = [];
      const taken = new Set<string>();
      for (const q of queries) {
        ctx.progress(`tìm skill: ${q.query}`);
        try {
          const exact = SKILL_ID.exec(q.wish);
          if (exact) {
            const hit = parseFind(await source.find(q.query)).find((f) => f.id === q.wish);
            const owner = exact[1]!.toLowerCase();
            const c: SkillCandidate = { id: q.wish, repo: `${exact[1]}/${exact[2]}`, skill: exact[3]!, installs: hit?.installs ?? 0, url: hit?.url ?? `https://skills.sh/${exact[1]}/${exact[2]}/${exact[3]}`, wish: q.wish, trusted: (TRUSTED_OWNERS as readonly string[]).includes(owner), recommended: true };
            if (!taken.has(c.id)) { taken.add(c.id); candidates.push(c); }
            continue;
          }
          const found = rankFor(q.wish, parseFind(await source.find(q.query)), taken);
          for (const c of found) taken.add(c.id);
          candidates.push(...found);
        } catch (e) {
          return { queries, candidates, error: `Không tìm được skill (${(e as Error).message.slice(0, 160)}). Khung vẫn dùng bộ skill có sẵn.` };
        }
      }
      return { queries, candidates, error: null };
    },
  };
}

/** Skill sẽ cài: người dùng chọn ở M2; chưa chọn ("Agent tự quyết") thì lấy skill AIPSO đề xuất. */
export function chosenSkills(input: TeamInput, found: SkillCandidates | undefined): SkillCandidate[] {
  const all = found?.candidates ?? [];
  const picked = input.answers?.skills;
  return picked ? all.filter((c) => picked.includes(c.id)) : all.filter((c) => c.recommended);
}

const SECTION = '## Skill thêm theo yêu cầu';
const SECTION_NOTE = 'Skill lấy từ skills.sh (nguồn và mã băm trong `BAO-CAO-KHUNG.md` hoặc `.aipso/design/skills-extra.json`). Khác `rules/` hay `docs/` thì theo `rules/` và `docs/`.';

/**
 * Ghi mục "Skill thêm theo yêu cầu" vào CLAUDE.md của khung: thêm dòng cho skill mới, giữ dòng cũ, không trùng.
 * Dùng khi dựng khung và khi người dùng "Thêm skill" cho khung đã có (menu … ở M0).
 */
export function mergeSkillSection(claudeMd: string, items: { skill: string; repo: string; wish: string }[]): string {
  const line = (c: { skill: string; repo: string; wish: string }) => `- \`${c.skill}\` (${c.repo}): dùng khi ${c.wish}`;
  const start = claudeMd.indexOf(SECTION);
  if (start < 0) return items.length ? `${claudeMd.trimEnd()}\n\n${SECTION}\n\n${SECTION_NOTE}\n\n${items.map(line).join('\n')}\n` : claudeMd;
  const rest = claudeMd.slice(start);
  const next = rest.indexOf('\n## ', SECTION.length);
  const body = next < 0 ? rest : rest.slice(0, next);
  const have = new Set([...body.matchAll(/^- `([^`]+)`/gm)].map((m) => m[1]));
  const add = items.filter((c) => !have.has(c.skill)).map(line);
  if (!add.length) return claudeMd;
  const merged = `${body.trimEnd()}\n${add.join('\n')}\n`;
  return claudeMd.slice(0, start) + merged + (next < 0 ? '' : rest.slice(next));
}

/** Tối đa skill thêm vào một khung: nhiều skill làm Claude Code nạp nhiều ngữ cảnh. */
export const MAX_EXTRA_SKILLS = 8;

/**
 * Lấy skill đã chọn, quét mẫu nguy hiểm, trả file để Scaffold ghi vào `.claude/skills/<skill>/`.
 * Skill trùng tên skill của Stack Pack thì bỏ (không ghi đè skill của khung).
 */
export async function fetchSkills(list: SkillCandidate[], source: SkillSource, existing: Set<string>): Promise<{ files: Map<string, string>; installs: SkillInstall[] }> {
  const files = new Map<string, string>();
  const installs: SkillInstall[] = [];
  for (const c of list.slice(0, MAX_EXTRA_SKILLS)) {
    if (existing.has(c.skill)) {
      installs.push({ id: c.id, ok: false, files: 0, hash: '', problem: 'trùng tên skill có sẵn của khung' });
      continue;
    }
    const got = await source.fetch(c);
    if ('problem' in got) {
      installs.push({ id: c.id, ok: false, files: 0, hash: '', problem: got.problem });
      continue;
    }
    const danger = scanSkill(got.files);
    if (danger.length) {
      installs.push({ id: c.id, ok: false, files: 0, hash: got.hash, problem: `không cài vì có mẫu nguy hiểm: ${danger.slice(0, 3).join('; ')}` });
      continue;
    }
    for (const [p, content] of got.files) files.set(`.claude/skills/${c.skill}/${p}`, content);
    installs.push({ id: c.id, ok: true, files: got.files.size, hash: got.hash, problem: null });
  }
  return { files, installs };
}
