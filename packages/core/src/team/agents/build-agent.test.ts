import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { G3Report, type BuildRequest, type TeamEvent } from '@aipso/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildPart } from '../../assemble/modules';
import { runTeam } from '../engine';
import { MemoryStore } from '../memory-store';
import { validatePlan } from '../plan';
import { fakeAgent } from '../runtime/build-fakes';
import { fakeShell } from '../runtime/fake-shell';
import { gitAt } from '../runtime/git';
import { cleanupTemp, tempDir, tempRepo } from '../runtime/temp-repo';
import { AwaitUserError, type TeamTask } from '../types';
import { buildTeamTasks, type BuildRuntime } from './build-agent';

vi.setConfig({ testTimeout: 180_000 });
afterEach(cleanupTemp);

const mod = (id: string, t: string, deps: string[] = []): BuildPart => ({ key: `mod:${id}`, moduleId: id, taskIds: [t], dependsOn: deps, zone: [`backend/src/modules/${id}/**`], restricted: true });
const PLAN = {
  foundation: { key: 'foundation', moduleId: 'auth', taskIds: ['T01', 'T02', 'T03'], dependsOn: [], zone: ['backend/src/modules/auth/**'], restricted: false } as BuildPart,
  modules: [mod('menu', 'T04'), mod('orders', 'T05', ['menu']), mod('reports', 'T06')],
  integration: { key: 'integration', moduleId: null, taskIds: ['T07'], dependsOn: ['menu', 'orders', 'reports'], zone: [], restricted: false } as BuildPart,
};
const TASKS = ['T01 – Cài', 'T02 – Dữ liệu', 'T03 – Đăng nhập', 'T04 – Module menu', 'T05 – Module orders', 'T06 – Module reports', 'T07 – Tích hợp'].map((x) => `- [ ] **${x}**\n  - Đạt khi: ${x}\n`).join('');
const HDSD = '# HDSD\n## Cài đặt\n## Tài khoản dùng thử\n## Chức năng\n## Câu hỏi thường gặp\n';
const TASK_OF: Record<string, string> = { T04: 'menu', T05: 'orders', T06: 'reports' };

/** Việc G3 giả: khung đã qua G3. */
const g3Stub: TeamTask = {
  id: 'g3', agent: 'validator', step: 'scaffold', inputs: [],
  output: { kind: 'g3', path: 'design/g3.json', schema: G3Report },
  run: async () => ({ status: 'passed', rounds: 0, steps: [], fixes: [], patchesApplied: [], designIssue: null }),
};

async function setup(mode: BuildRequest['mode'], onCall?: (task: string) => void) {
  const khung = await tempRepo({ '.gitignore': 'node_modules/\n', 'docs/TASKS.md': TASKS, 'DECISIONS.md': '## Giả định\n| ID | Task | Vấn đề | Quyết định | Căn cứ |\n|---|---|---|---|---|\n', 'a.txt': 'a\n' });
  const project = join(khung, '..');
  const aipso = join(project, '.aipso');
  const { agent, calls } = fakeAgent([(cwd, o) => {
    const t = /(?:task|Tiếp tục) (T\d+)/.exec(o.prompt)?.[1] ?? '';
    onCall?.(t);
    if (t === 'T07') {
      mkdirSync(join(cwd, 'docs'), { recursive: true });
      writeFileSync(join(cwd, 'docs', 'HDSD.md'), HDSD);
    } else if (TASK_OF[t]) {
      mkdirSync(join(cwd, 'backend/src/modules', TASK_OF[t]!), { recursive: true });
      writeFileSync(join(cwd, 'backend/src/modules', TASK_OF[t]!, `${Date.now()}-${Math.random()}.ts`), 'x\n');
    } else {
      mkdirSync(join(cwd, 'backend/src/common'), { recursive: true });
      writeFileSync(join(cwd, 'backend/src/common', `${Date.now()}.ts`), 'f\n');
    }
  }]);
  const rt: BuildRuntime = {
    shell: fakeShell(), codeAgent: agent, projectDir: project, aipsoDir: aipso, khungDir: khung,
    sys: { freeDiskGb: async () => 50, freeRamGb: async () => 8 },
    prepare: async () => undefined,
  };
  const request: BuildRequest = { mode, workers: 2, requestedAt: '2026-12-06T00:00:00.000Z', rescaffoldOk: false };
  const tasks = () => [g3Stub, ...buildTeamTasks({ request, plan: PLAN, rt, runMode: 'review' })];
  return { khung, rt, calls, tasks, git: gitAt(khung) };
}

async function go(tasks: TeamTask[], store: MemoryStore, control = { paused: false }, concurrency = 1) {
  const events: TeamEvent[] = [];
  const res = await runTeam({ runId: 'r', tasks, store, clock: { now: () => Date.now(), sleep: async () => undefined }, untilStep: 'build', concurrency, control, onEvent: (e) => events.push(e) });
  const ids = (k: TeamEvent['kind']) => events.filter((e) => e.kind === k).map((e) => (e as { taskId: string }).taskId);
  return { res, events, started: ids('task.start'), skipped: ids('task.skip') };
}

describe('Build Agent trong Agent tổng', () => {
  it('kế hoạch hợp lệ; lần lượt là chuỗi thẳng; song song theo phụ thuộc module', async () => {
    const seq = (await setup('sequential')).tasks();
    expect(() => validatePlan(seq)).not.toThrow();
    const by = (ts: TeamTask[], id: string) => ts.find((t) => t.id === id)!;
    // Dựng lại khung → G3 chạy lại → nền tảng (và mọi phần sau) build lại, kể cả khi kết quả chuẩn bị y hệt.
    expect(by(seq, 'build-foundation').inputs).toEqual(['buildPreflight', 'g3']);
    expect(by(seq, 'build-module:menu').inputs).toEqual(['build:foundation']);
    expect(by(seq, 'build-module:orders').inputs).toEqual(['build:menu']);
    expect(by(seq, 'build-module:reports').inputs).toEqual(['build:orders']);
    expect(by(seq, 'build-integration').inputs).toEqual(['build:reports']);
    const par = (await setup('parallel')).tasks();
    expect(() => validatePlan(par)).not.toThrow();
    expect(by(par, 'build-module:reports').inputs).toEqual(['build:foundation']);
    expect(by(par, 'build-module:orders').inputs).toEqual(['build:foundation', 'build:menu']);
    expect(by(par, 'build-integration').inputs).toEqual(['build:menu', 'build:orders', 'build:reports']);
    for (const t of par.filter((x) => x.id.startsWith('build'))) expect(t.step).toBe('build');
  });

  it('bước kiểm trước khi build ghi gói ngữ cảnh từng phần vào khung (đã commit); phiên build trỏ tới đúng gói của mình', async () => {
    const s = await setup('sequential');
    const r = await go(s.tasks(), new MemoryStore());
    expect(r.res.status).toBe('done');
    for (const f of ['_foundation', 'menu', 'orders', 'reports', '_integration']) expect(readFileSync(join(s.khung, `docs/build/${f}.md`), 'utf8')).toContain('# Ngữ cảnh build:');
    expect((await s.git.raw(['log', '--format=%s', '--', 'docs/build/menu.md'])).trim()).toBe('chore: khung trước khi build');
    const menuCall = s.calls.find((c) => c.prompt.includes('T04'))!;
    expect(menuCall.prompt).toContain('Đọc `docs/build/menu.md` trước');
    expect(menuCall.appendSystemPrompt).toContain('Build Agent của AIPSO');
  });

  it('lần lượt: tạm dừng sau module thứ 2 → chạy tiếp bỏ qua phần đã xong; git reset mất commit → build lại module đó', async () => {
    const control = { paused: false };
    const s = await setup('sequential', (t) => {
      if (t === 'T05') control.paused = true;
    });
    const store = new MemoryStore();
    const first = await go(s.tasks(), store, control);
    expect(first.res.status).toBe('paused');
    expect(first.started).toEqual(['g3', 'build-preflight', 'build-foundation', 'build-module:menu', 'build-module:orders']);

    control.paused = false;
    const second = await go(s.tasks(), store, control);
    expect(second.res.status).toBe('done');
    expect(second.skipped).toEqual(expect.arrayContaining(['build-foundation', 'build-module:menu', 'build-module:orders']));
    expect(second.started).toEqual(['build-module:reports', 'build-integration']);
    const tasksMd = readFileSync(join(s.khung, 'docs/TASKS.md'), 'utf8');
    expect(tasksMd.match(/- \[x\]/g)).toHaveLength(7);
    const subjects = (await s.git.raw(['log', '--format=%s'])).split('\n');
    expect(subjects.filter((x) => /^feat\(/.test(x))).toHaveLength(5);

    // Người dùng reset về trước commit của module orders: chạy lại build lại orders (và phần sau).
    const ordersCommit = (await s.git.raw(['log', '--format=%H', '--grep=T05'])).trim().split('\n')[0]!;
    await s.git.resetHard(`${ordersCommit}~1`);
    const third = await go(s.tasks(), store, control);
    expect(third.started).toContain('build-module:orders');
    expect(third.skipped).toContain('build-module:menu');
  });

  it('song song 2 worker: mọi module ghép vào nhánh chính, tích hợp chạy sau cùng', async () => {
    const s = await setup('parallel');
    const r = await go(s.tasks(), new MemoryStore(), { paused: false }, 2);
    expect(r.res.status).toBe('done');
    const merges = (await s.git.raw(['log', '--merges', '--format=%s'])).split('\n').filter(Boolean);
    expect(merges.sort()).toEqual(['merge: module menu (T04)', 'merge: module orders (T05)', 'merge: module reports (T06)']);
    expect(r.started.at(-1)).toBe('build-integration');
    expect(readFileSync(join(s.khung, 'docs/TASKS.md'), 'utf8').match(/- \[x\]/g)).toHaveLength(7);
  });

  it('preflight: ổ đĩa < 3 GB thì dừng chờ người dùng (M4)', async () => {
    const s = await setup('sequential');
    s.rt.sys = { freeDiskGb: async () => 1, freeRamGb: async () => 8 };
    const pre = s.tasks().find((t) => t.id === 'build-preflight')!;
    await expect(pre.run({ inputs: { g3: { status: 'passed' } }, runId: 'r', progress: () => undefined } as never)).rejects.toBeInstanceOf(AwaitUserError);
  });

  it('preflight: khung chưa là repo git thì git init + commit khung', async () => {
    const s = await setup('sequential');
    const plain = join(tempDir(), 'khung');
    mkdirSync(plain);
    writeFileSync(join(plain, 'a.txt'), 'a\n');
    const pre = buildTeamTasks({ request: { mode: 'sequential', workers: 1, requestedAt: '2026-12-06T00:00:00.000Z', rescaffoldOk: false }, plan: PLAN, rt: { ...s.rt, khungDir: plain }, runMode: 'review' })[0]!;
    const r = (await pre.run({ inputs: { g3: { status: 'passed' } }, runId: 'r', progress: () => undefined } as never)) as { gitInitialized: boolean };
    expect(r.gitInitialized).toBe(true);
    expect(await gitAt(plain).dirty()).toBe(false);
  });
});

describe('chặn dựng lại khung khi đã build (spec mục 7.2)', () => {
  it('đã build mà chưa xác nhận: dừng hỏi ở M4, không ghi khung; đã xác nhận thì chạy', async () => {
    const { scaffoldTask } = await import('./build');
    let wrote = 0;
    const writer = { write: async () => { wrote++; return { written: 0, skipped: [] }; } };
    const input = { topic: { name: 'Cà Phê Mộc' } } as never;
    const blocked = scaffoldTask(input, writer, undefined, { buildStarted: true, rescaffoldOk: false });
    await expect(blocked.run({ inputs: {} } as never)).rejects.toBeInstanceOf(AwaitUserError);
    expect(wrote).toBe(0);
    const ok = scaffoldTask(input, writer, undefined, { buildStarted: true, rescaffoldOk: true });
    await expect(ok.run({ inputs: {} } as never)).rejects.not.toBeInstanceOf(AwaitUserError);
  });
});

describe('hồ sơ Build Agent', () => {
  it('việc build thật khớp hồ sơ (đọc, ghi)', async () => {
    const { checkProfiles } = await import('../describe');
    const s = await setup('parallel');
    expect(checkProfiles(s.tasks().filter((t) => t.agent === 'build'))).toEqual([]);
  });
});

describe('sửa theo review: quyền và .aipso trong khung', () => {
  it('C3: không cho npm ci, uninstall, update, prune (worktree nối node_modules của nhánh chính)', async () => {
    const { buildPermissions } = await import('./build-agent');
    const s = await setup('parallel');
    writeFileSync(join(s.khung, '.claude-settings-tam'), '');
    mkdirSync(join(s.khung, '.claude'), { recursive: true });
    writeFileSync(join(s.khung, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm ci:*)', 'Bash(npm run:*)'], deny: [] } }));
    const p = buildPermissions(s.khung, 'parallel', PLAN.modules[0]!);
    expect(p.allow).not.toContain('Bash(npm ci:*)');
    for (const d of ['Bash(npm ci:*)', 'Bash(npm uninstall:*)', 'Bash(npm update:*)', 'Bash(npm prune:*)', 'Bash(npm run db:reset:*)']) expect(p.deny).toContain(d);
  });

  it('C2: khung nằm ngay thư mục dự án: chuẩn bị loại .aipso/ khỏi git của khung trước khi commit', async () => {
    const s = await setup('sequential');
    mkdirSync(join(s.khung, '.aipso', 'input'), { recursive: true });
    writeFileSync(join(s.khung, '.aipso', 'input', 'topic.json'), '{}');
    const pre = buildTeamTasks({ request: { mode: 'sequential', workers: 1, requestedAt: '2026-12-06T00:00:00.000Z', rescaffoldOk: false }, plan: PLAN, rt: { ...s.rt, projectDir: s.khung, aipsoDir: join(s.khung, '.aipso') }, runMode: 'review' })[0]!;
    await pre.run({ inputs: { g3: { status: 'passed' } }, runId: 'r', progress: () => undefined } as never);
    expect(readFileSync(join(s.khung, '.git', 'info', 'exclude'), 'utf8')).toMatch(/^\/\.aipso\/$/m);
    expect((await s.git.raw(['ls-files', '.aipso'])).trim()).toBe('');
  });
});

describe('lỗi nhỏ sau review', () => {
  it('song song cấm docker (DB dùng chung giữa các worker)', async () => {
    const { buildPermissions } = await import('./build-agent');
    const s = await setup('parallel');
    const p = buildPermissions(s.khung, 'parallel', PLAN.modules[0]!);
    expect(p.deny).toEqual(expect.arrayContaining(['Bash(docker:*)', 'Bash(docker compose:*)']));
  });

  it('lần lượt: lần ghép dở trên nhánh chính (từ lần chạy song song trước) được hủy trước khi build, không bị commit lẫn', async () => {
    const s = await setup('sequential');
    const base = await s.git.head();
    const wt = join(tempDir(), 'tam');
    await s.git.worktreeAdd(wt, 'tam', base);
    writeFileSync(join(wt, 'la.txt'), 'lạ\n');
    await gitAt(wt).commitAll('feat: lạ');
    await s.git.raw(['merge', '--no-ff', '--no-commit', 'tam']);
    const r = await go(s.tasks(), new MemoryStore());
    expect(r.res.status).toBe('done');
    expect(await s.git.mergeInProgress()).toBe(false);
    expect((await s.git.raw(['log', '--merges', '--format=%s'])).trim()).toBe('');
  });
});
