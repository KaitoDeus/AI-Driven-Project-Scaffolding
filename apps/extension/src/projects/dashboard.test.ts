import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDashboard } from './dashboard.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI dash '));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const put = async (p: string, data: unknown) => {
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, typeof data === 'string' ? data : JSON.stringify(data));
};
const art = (data: unknown) => ({ meta: { kind: 'x', owner: 'build', schemaVersion: 1, inputs: {}, hash: 'a'.repeat(64), runId: 'r', producedAt: '2026-12-06T00:00:00.000Z' }, data });
const g4 = (passed: boolean) => ({ passed, steps: [], hdsdMissing: [] });
const part = (p: string, tasks: string[], o: Record<string, unknown> = {}) => ({ part: p, tasks, commit: 'abc', rounds: 0, g4: g4(true), mode: 'sequential', branch: null, reverted: [], assumptions: [], tokensIn: 1000, tokensOut: 200, ...o });
const call = (agent: string, tin: number, tout: number) => JSON.stringify({ at: '2026-12-06T00:00:00.000Z', taskId: 't', agent, provider: 'claude-code', model: 'claude-sonnet-5-5', promptVersion: 'v1', tokensIn: tin, tokensOut: tout, cacheHit: false, durationMs: 1 });

async function project(name: string) {
  const dir = join(root, name);
  const a = join(dir, '.aipso');
  await put(join(a, 'design', 'scaffold.json'), art({ slug: name, files: 1, counts: { requirements: 1, entities: 1, endpoints: 1, pages: 1, modules: 1 }, validator: { errors: 0, warnings: 0, issues: [] }, outDir: 'khung' }));
  await put(join(dir, 'khung', 'docs', 'TASKS.md'), '- [x] **T01 – a**\n- [x] **T02 – b**\n- [ ] **T03 – c**\n');
  await put(join(a, 'runs', '20261206-010000-aaaa', 'run.json'), { id: '20261206-010000-aaaa', startedAt: '2026-12-06T01:00:00.000Z', finishedAt: '2026-12-06T01:10:00.000Z', status: 'paused', fromStep: 'analyze', tokensIn: 500, tokensOut: 100, pauseReason: 'review' });
  await put(join(a, 'runs', '20261206-020000-bbbb', 'run.json'), { id: '20261206-020000-bbbb', startedAt: '2026-12-06T02:00:00.000Z', finishedAt: '2026-12-06T02:30:00.000Z', status: 'done', fromStep: 'design', tokensIn: 3000, tokensOut: 400 });
  await put(join(a, 'runs', '20261206-020000-bbbb', 'calls.jsonl'), [call('spec', 300, 50), call('design', 700, 100)].join('\n'));
  await put(join(a, 'modules', '_foundation', 'module.json'), art(part('_foundation', ['T01', 'T02'], { rounds: 1 })));
  await put(join(a, 'modules', 'orders', 'module.json'), art(part('orders', ['T03'], { g4: g4(false), tokensIn: 5000, tokensOut: 500, cacheReadTokens: 4000 })));
  return { id: `id-${name}`, name, dir };
}

describe('Dashboard (M8): số liệu thật từ .aipso', () => {
  it('gộp task, G4, thời gian, token, làm lại, can thiệp, token theo Agent, các lần chạy (mới nhất trước)', async () => {
    const p = await project('cafe');
    const v = await readDashboard([p], null);
    expect(v.kpi).toEqual({ tasksDone: 2, tasksTotal: 3, g4Passed: 1, g4Total: 2, minutes: 40, tokens: 4000, usd: null, retries: 1, interventions: 1 });
    // Build: token mới, bỏ 4.000 token đọc lại từ cache (1.200 + 5.500 − 4.000).
    expect(v.byAgent).toEqual([{ agent: 'build', tokens: 2700 }, { agent: 'design', tokens: 800 }, { agent: 'spec', tokens: 350 }]);
    expect(v.runs.map((r) => r.runId)).toEqual(['20261206-020000-bbbb', '20261206-010000-aaaa']);
    expect(v.runs[0]).toMatchObject({ project: 'cafe', status: 'done', minutes: 30, tokens: 3400, pauseReason: null });
    // Theo dự án: task, G4, lần chạy cuối; kết quả các lần chạy; việc cần xử lý (G4 trượt).
    expect(v.perProject).toEqual([{ id: 'id-cafe', name: 'cafe', steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' }, runs: 2, tokens: 4000, minutes: 40, tasksDone: 2, tasksTotal: 3, g4Passed: 1, g4Total: 2, lastRunAt: '2026-12-06T02:00:00.000Z', lastStatus: 'done' }]);
    expect(v.runStats).toEqual({ done: 1, paused: 1, failed: 0, running: 0, byReason: { review: 1 } });
    expect(v.issues).toEqual([{ tone: 'neg', title: 'Module orders trượt G4', detail: 'Sau 0 vòng sửa; bấm Build tiếp ở Tổng quan để làm lại', projectId: 'id-cafe', project: 'cafe', action: 'build' }]);
  });

  it('lần chạy cuối lỗi hoặc dừng chờ duyệt thành việc cần xử lý, lỗi xếp trước', async () => {
    const a = await project('cafe');
    await put(join(a.dir, '.aipso', 'runs', '20261206-030000-cccc', 'run.json'), { id: '20261206-030000-cccc', startedAt: '2026-12-06T03:00:00.000Z', finishedAt: '2026-12-06T03:01:00.000Z', status: 'paused', fromStep: 'design', tokensIn: 1, tokensOut: 1, pauseReason: 'review' });
    const v = await readDashboard([a], null);
    expect(v.issues.map((i) => [i.tone, i.title, i.action])).toEqual([['neg', 'Module orders trượt G4', 'build'], ['blue', 'Chờ bạn duyệt', 'review']]);
  });

  it('chọn một dự án thì chỉ tính dự án đó; dự án chưa chạy thì số liệu rỗng, thời gian null', async () => {
    const a = await project('cafe');
    const empty = { id: 'id-moi', name: 'moi', dir: join(root, 'moi') };
    await mkdir(join(empty.dir, '.aipso'), { recursive: true });
    const all = await readDashboard([a, empty], null);
    expect(all.projects).toEqual([{ id: 'id-cafe', name: 'cafe' }, { id: 'id-moi', name: 'moi' }]);
    const only = await readDashboard([a, empty], 'id-moi');
    expect(only.selected).toBe('id-moi');
    expect(only.kpi).toEqual({ tasksDone: 0, tasksTotal: 0, g4Passed: 0, g4Total: 0, minutes: null, tokens: 0, usd: null, retries: 0, interventions: 0 });
    expect(only.runs).toEqual([]);
  });
});
