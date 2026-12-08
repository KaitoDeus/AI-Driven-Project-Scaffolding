import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ARTIFACT_PATHS, artifactOf, BuildPartResult, buildPartPath, ProjectFile, RunFile, ScaffoldReport, STORE_PATHS, type DashboardIssue, type DashboardProjectRow, type DashboardRun, type DashboardView } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';
import { costOf, readCalls } from '../usage/usage.js';

export type DashboardProject = { id: string; name: string; dir: string };

/** Số lần chạy gần nhất hiện trên Dashboard. */
export const DASHBOARD_RUNS = 12;
/** Lần dừng cần người dùng: duyệt, phiếu còn lại sau 2 vòng, bấm Tạm dừng. */
const NEEDS_YOU = new Set(['review', 'tickets', 'user']);
const PART: Record<string, string> = { _foundation: 'Nền tảng', _integration: 'Tích hợp' };
const TONE_ORDER = { neg: 0, warn: 1, blue: 2 } as const;
const when = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Việc cần xử lý từ lần chạy cuối của một dự án (đang chạy thì không có việc). */
function runIssue(p: { id: string; name: string }, r: RunFile): DashboardIssue | null {
  const base = { projectId: p.id, project: p.name };
  if (r.status === 'failed') return { ...base, tone: 'neg', title: 'Lần chạy lỗi', detail: `Bắt đầu ${when(r.startedAt)}; xem lỗi ở Đội Agent rồi chạy tiếp`, action: 'resume' };
  if (r.status !== 'paused') return null;
  switch (r.pauseReason) {
    case 'review': return { ...base, tone: 'blue', title: 'Chờ bạn duyệt', detail: 'Đội Agent dừng ở điểm duyệt', action: 'review' };
    case 'tickets': return { ...base, tone: 'warn', title: 'Còn phiếu sau 2 vòng sửa', detail: 'Xem phiếu đang mở, chạy tiếp để chấp nhận phần còn lại', action: 'review' };
    case 'ai': return { ...base, tone: 'warn', title: 'AI chưa sẵn sàng', detail: 'Đăng nhập Claude hoặc chờ gói mở lại rồi chạy tiếp', action: 'resume' };
    case 'budget': return { ...base, tone: 'warn', title: 'Chạm ngân sách lần chạy', detail: 'Nâng ngân sách ở Cấu hình rồi chạy tiếp', action: 'resume' };
    default: return { ...base, tone: 'blue', title: 'Đang tạm dừng', detail: `Từ ${when(r.finishedAt ?? r.startedAt)}`, action: 'resume' };
  }
}

const subdirs = (dir: string) => readdir(dir, { withFileTypes: true }).then((es) => es.filter((e) => e.isDirectory()).map((e) => e.name).sort(), () => [] as string[]);

/**
 * Dashboard (M8): đọc .aipso/ của các dự án (run.json, calls.jsonl, kết quả build từng phần) và docs/TASKS.md của khung.
 * Chỉ số thật, không có số minh họa; chưa đo được thì để null.
 */
export async function readDashboard(projects: DashboardProject[], selected: string | null): Promise<DashboardView> {
  const pick = selected ? projects.filter((p) => p.id === selected) : projects;
  const kpi = { tasksDone: 0, tasksTotal: 0, g4Passed: 0, g4Total: 0, minutes: null as number | null, tokens: 0, usd: null as number | null, retries: 0, interventions: 0 };
  const byAgent = new Map<string, number>();
  const add = (agent: string, n: number) => byAgent.set(agent, (byAgent.get(agent) ?? 0) + n);
  const runs: DashboardRun[] = [];
  const perProject: DashboardProjectRow[] = [];
  const issues: DashboardIssue[] = [];
  const runStats = { done: 0, paused: 0, failed: 0, running: 0, byReason: {} as Record<string, number> };

  for (const p of pick) {
    const store = new AipsoStore(p.dir);
    const pf = await store.readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
    const row: DashboardProjectRow = { id: p.id, name: p.name, steps: pf?.steps ?? { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' }, runs: 0, tokens: 0, minutes: null, tasksDone: 0, tasksTotal: 0, g4Passed: 0, g4Total: 0, lastRunAt: null, lastStatus: null };
    let last: RunFile | null = null;
    for (const id of await subdirs(join(store.root, 'runs'))) {
      const r = await store.readJson(STORE_PATHS.run(id), RunFile).catch(() => null);
      if (!r) continue;
      const minutes = r.finishedAt ? Math.max(0, (Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 60_000) : null;
      if (minutes !== null) kpi.minutes = (kpi.minutes ?? 0) + minutes;
      kpi.tokens += r.tokensIn + r.tokensOut;
      if (r.pauseReason && NEEDS_YOU.has(r.pauseReason)) kpi.interventions++;
      row.runs++;
      row.tokens += r.tokensIn + r.tokensOut;
      if (minutes !== null) row.minutes = (row.minutes ?? 0) + minutes;
      runStats[r.status]++;
      if (r.status === 'paused' && r.pauseReason) runStats.byReason[r.pauseReason] = (runStats.byReason[r.pauseReason] ?? 0) + 1;
      if (!last || r.startedAt > last.startedAt) last = r;
      runs.push({ project: p.name, runId: r.id, startedAt: r.startedAt, status: r.status, minutes: minutes === null ? null : Math.round(minutes * 10) / 10, tokens: r.tokensIn + r.tokensOut, pauseReason: r.pauseReason ?? null });
    }
    for (const part of await subdirs(join(store.root, 'modules'))) {
      const a = await store.readJson(buildPartPath(part), artifactOf(BuildPartResult)).catch(() => null);
      if (!a) continue;
      kpi.g4Total++;
      row.g4Total++;
      if (a.data.g4.passed) {
        kpi.g4Passed++;
        row.g4Passed++;
      } else issues.push({ tone: 'neg', title: `${PART[a.data.part] ?? `Module ${a.data.part}`} trượt G4`, detail: `Sau ${a.data.rounds} vòng sửa; bấm Build tiếp ở Tổng quan để làm lại`, projectId: p.id, project: p.name, action: 'build' });
      kpi.retries += a.data.rounds;
      // Token mới (không tính phần đọc lại từ cache, giá khoảng 1/10), cùng cách đếm với các Agent khác (ngân sách).
      add('build', a.data.tokensIn - (a.data.cacheReadTokens ?? 0) + a.data.tokensOut);
    }
    const sc = await store.readJson(ARTIFACT_PATHS.scaffold, artifactOf(ScaffoldReport)).catch(() => null);
    if (sc) {
      const md = await readFile(join(p.dir, sc.data.outDir, 'docs', 'TASKS.md'), 'utf8').catch(() => '');
      row.tasksTotal = (md.match(/^- \[[ xX]\] \*\*T\d+/gm) ?? []).length;
      row.tasksDone = (md.match(/^- \[[xX]\] \*\*T\d+/gm) ?? []).length;
      kpi.tasksTotal += row.tasksTotal;
      kpi.tasksDone += row.tasksDone;
    }
    if (last) {
      row.lastRunAt = last.startedAt;
      row.lastStatus = last.status;
      const i = runIssue(p, last);
      if (i) issues.push(i);
    }
    if (row.minutes !== null) row.minutes = Math.round(row.minutes * 10) / 10;
    perProject.push(row);
  }
  for (const { rec } of await readCalls(pick.map((p) => ({ name: p.name, dir: p.dir })))) {
    add(rec.agent, rec.tokensIn + rec.tokensOut);
    const usd = costOf(rec);
    if (usd !== null) kpi.usd = (kpi.usd ?? 0) + usd;
  }
  if (kpi.minutes !== null) kpi.minutes = Math.round(kpi.minutes * 10) / 10;

  return {
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
    selected: pick.length === projects.length && !selected ? null : selected,
    kpi,
    byAgent: [...byAgent].map(([agent, tokens]) => ({ agent, tokens })).filter((x) => x.tokens > 0).sort((a, b) => b.tokens - a.tokens || a.agent.localeCompare(b.agent)),
    runs: runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, DASHBOARD_RUNS),
    perProject: perProject.sort((a, b) => (b.lastRunAt ?? '').localeCompare(a.lastRunAt ?? '')),
    issues: issues.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]),
    runStats,
    health: null,
  };
}
