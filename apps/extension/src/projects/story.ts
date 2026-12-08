import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ARTIFACT_PATHS, artifactOf, BuildPartResult, buildPartPath, ProjectFile, RunFile, ScaffoldReport, STEP_LABEL, StepRecord, STORE_PATHS, type StoryEvent, type StoryRun, type StoryView } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';
import { readDashboard } from './dashboard.js';

/** Số mốc tối đa trên Story. */
export const STORY_MAX = 60;
/** Lần dừng cần người dùng: duyệt, phiếu còn lại sau 2 vòng, bấm Tạm dừng. */
const NEEDS_YOU = new Set(['review', 'tickets', 'user']);
const PAUSE: Record<string, string> = { review: 'chờ bạn duyệt', tickets: 'còn phiếu sau 2 vòng sửa', user: 'bạn bấm Tạm dừng', ai: 'AI chưa sẵn sàng hoặc hết hạn mức', budget: 'chạm ngân sách' };
const PART: Record<string, string> = { _foundation: 'Nền tảng', _integration: 'Tích hợp' };
/** Dòng ví dụ có sẵn trong DECISIONS.md mẫu của stack pack: không phải giả định thật của Agent. */
const TEMPLATE_EXAMPLE = 'Tài liệu không nói sắp xếp mặc định danh sách sản phẩm';

const subdirs = (dir: string) => readdir(dir, { withFileTypes: true }).then((es) => es.filter((e) => e.isDirectory()).map((e) => e.name).sort(), () => [] as string[]);
const range = (ts: string[]) => (ts.length > 1 ? `${ts[0]}–${ts.at(-1)}` : (ts[0] ?? ''));
const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Giả định thật trong bảng "Giả định" của DECISIONS.md: "vấn đề: quyết định". */
export function assumptionsOf(md: string): string[] {
  const out: string[] = [];
  for (const line of md.split('\n')) {
    const cols = line.split('|').map((c) => c.trim());
    // | Dxxx | Txx | vấn đề | quyết định | căn cứ |
    if (cols.length < 6 || !/^D\d+$/.test(cols[1] ?? '')) continue;
    const [issue, decision] = [cols[3] ?? '', cols[4] ?? ''];
    if (!issue || issue === TEMPLATE_EXAMPLE) continue;
    out.push(decision ? `${issue}: ${decision}` : issue);
  }
  return out;
}

/** Story (M6) của một dự án: mốc thật đọc từ .aipso/ (run.json, steps.jsonl, kết quả build); null khi không có dự án. */
export async function readStory(dir: string): Promise<StoryView | null> {
  const store = new AipsoStore(dir);
  const project = await store.readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
  if (!project) return null;
  const events: StoryEvent[] = [];
  const runs: StoryRun[] = [];
  const ev = (e: Omit<StoryEvent, 'runId' | 'needsYou'> & Partial<Pick<StoryEvent, 'runId' | 'needsYou'>>) => events.push({ runId: null, needsYou: false, ...e });
  for (const id of await subdirs(join(store.root, 'runs'))) {
    const r = await store.readJson(STORE_PATHS.run(id), RunFile).catch(() => null);
    if (!r) continue;
    const minutes = r.finishedAt ? Math.max(0, (Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 60_000) : null;
    runs.push({ id: r.id, n: 0, startedAt: r.startedAt, finishedAt: r.finishedAt ?? null, status: r.status, pauseReason: r.pauseReason ?? null, minutes: minutes === null ? null : Math.round(minutes * 10) / 10, tokens: r.tokensIn + r.tokensOut });
    ev({ at: r.startedAt, kind: 'run', title: 'Bắt đầu', detail: `Từ bước ${STEP_LABEL[r.fromStep]}`, tone: 'muted', runId: r.id });
    if (r.finishedAt && minutes !== null) {
      const spent = `${num(minutes)} phút · ${num(r.tokensIn + r.tokensOut)} token`;
      if (r.status === 'done') ev({ at: r.finishedAt, kind: 'run', title: 'Lần chạy xong', detail: spent, tone: 'pos', runId: r.id });
      else if (r.status === 'paused') ev({ at: r.finishedAt, kind: 'pause', title: `Tạm dừng: ${PAUSE[r.pauseReason ?? ''] ?? 'đội Agent dừng'}`, detail: spent, tone: 'warn', runId: r.id, needsYou: NEEDS_YOU.has(r.pauseReason ?? '') });
      else if (r.status === 'failed') ev({ at: r.finishedAt, kind: 'pause', title: 'Lần chạy lỗi', detail: spent, tone: 'neg', runId: r.id });
    }
    const steps = await readFile(join(store.root, STORE_PATHS.steps(id)), 'utf8').catch(() => '');
    for (const line of steps.split('\n')) {
      if (!line.trim()) continue;
      const s = (() => {
        try {
          return StepRecord.safeParse(JSON.parse(line));
        } catch {
          return null;
        }
      })();
      if (!s?.success || !s.data.gate) continue;
      const g = s.data;
      ev({ at: g.at, kind: 'gate', title: `Cổng ${g.gate} ${g.passed ? 'đạt' : 'trượt'}`, detail: [STEP_LABEL[g.step], g.note.slice(0, 160)].filter(Boolean).join(' · '), tone: g.passed ? 'pos' : 'neg', runId: r.id });
    }
  }
  for (const part of await subdirs(join(store.root, 'modules'))) {
    const a = await store.readJson(buildPartPath(part), artifactOf(BuildPartResult)).catch(() => null);
    if (!a) continue;
    const p = a.data;
    const name = PART[p.part] ?? `Module ${p.part}`;
    const detail = [range(p.tasks), `commit ${p.commit.slice(0, 7)}`, p.branch ? `nhánh ${p.branch}` : '', `${p.rounds} vòng sửa`, p.reverted.length ? `hoàn tác ${p.reverted.length} file ngoài vùng` : ''].filter(Boolean).join(' · ');
    ev({ at: a.meta.producedAt, kind: 'build', title: `${name} ${p.g4.passed ? 'đạt' : 'trượt'} G4`, detail, tone: p.g4.passed ? 'pos' : 'neg' });
  }
  // Lần chạy theo thứ tự bắt đầu; mốc build (không ghi runId) gắn vào lần chạy có khoảng thời gian chứa nó.
  runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt)).forEach((r, i) => { r.n = i + 1; });
  for (const e of events) {
    if (e.runId) continue;
    e.runId = [...runs].reverse().find((r) => r.startedAt <= e.at && (!r.finishedAt || e.at <= r.finishedAt))?.id ?? null;
  }
  events.sort((x, y) => y.at.localeCompare(x.at));

  const sc = await store.readJson(ARTIFACT_PATHS.scaffold, artifactOf(ScaffoldReport)).catch(() => null);
  const decisions = sc ? await readFile(join(dir, sc.data.outDir, 'DECISIONS.md'), 'utf8').catch(() => '') : '';
  const dash = await readDashboard([{ id: project.id, name: project.name, dir }], null);
  return { project: project.name, summary: dash.kpi, events: events.slice(0, STORY_MAX), assumptions: assumptionsOf(decisions), runs: runs.reverse() };
}
