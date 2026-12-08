import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANTIGRAVITY_MODEL_PRESETS, GEMINI_MODEL_PRESETS, MODEL_PRESETS, type RunnerMessage } from '@aipso/contracts';
import { AiUnavailableError, type TeamTask } from '@aipso/core/team';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startRun } from './child.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI run ')); });
afterEach(() => rm(dir, { recursive: true, force: true }));

const cmd = () => ({ type: 'start' as const, projectDir: dir, untilStep: 'scaffold' as const, demo: true });

async function go() {
  const sent: RunnerMessage[] = [];
  await startRun(cmd(), { send: (m) => sent.push(m), control: { paused: false }, delayMs: 0 });
  return sent;
}

describe('startRun (bộ Agent giả)', () => {
  it('ghi run.json done, steps.jsonl có G1 G2a G2 G3, project.json đủ bước tới scaffold', async () => {
    const sent = await go();
    expect(sent.at(-1)).toEqual({ type: 'done', status: 'done' });
    const runId = (sent.find((m) => m.type === 'event') as Extract<RunnerMessage, { type: 'event' }>).event.runId;
    expect(runId).toMatch(/^\d{8}-\d{6}-[0-9a-f]{4}$/);
    const root = join(dir, '.aipso');
    const run = JSON.parse(await readFile(join(root, 'runs', runId, 'run.json'), 'utf8'));
    expect(run).toMatchObject({ id: runId, status: 'done', fromStep: 'analyze' });
    const gates = (await readFile(join(root, 'runs', runId, 'steps.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l).gate);
    expect(new Set(gates)).toEqual(new Set(['G1', 'G2a', 'G2', 'G3']));
    const project = JSON.parse(await readFile(join(root, 'project.json'), 'utf8'));
    expect(project.steps).toEqual({ analyze: 'done', design: 'done', scaffold: 'done', build: 'pending' });
    await expect(readFile(join(root, 'run.lock'))).rejects.toThrow();
  });

  it('dừng vì phiếu nghiêm trọng sau 2 vòng: run.json ghi lý do; bấm Chạy tiếp = chấp nhận phiếu còn lại, không chạy lại từ đầu', async () => {
    const Data = z.object({ v: z.number() });
    let specRuns = 0;
    const tasks = (): TeamTask[] => [
      { id: 'spec', agent: 'spec', step: 'analyze', inputs: [], output: { kind: 'spec', path: 'spec/spec.json', schema: Data }, run: async () => ({ v: ++specRuns }) },
      { id: 'critic', agent: 'critic', step: 'analyze', inputs: ['spec'], output: { kind: 'review', path: 'spec/review.json', schema: Data },
        run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'critical', title: 'thiếu', detail: '' }); return { v: 1 }; } },
    ] as TeamTask[];
    const first: RunnerMessage[] = [];
    await startRun(cmd(), { send: (m) => first.push(m), control: { paused: false }, tasks: tasks() });
    expect(first.at(-1)).toEqual({ type: 'done', status: 'paused' });
    const runId = (first.find((m) => m.type === 'event') as Extract<RunnerMessage, { type: 'event' }>).event.runId;
    expect(JSON.parse(await readFile(join(dir, '.aipso', 'runs', runId, 'run.json'), 'utf8'))).toMatchObject({ status: 'paused', pauseReason: 'tickets' });

    specRuns = 0;
    const again: RunnerMessage[] = [];
    await startRun(cmd(), { send: (m) => again.push(m), control: { paused: false }, tasks: tasks() });
    expect(again.at(-1)).toEqual({ type: 'done', status: 'done' });
    expect(specRuns).toBe(0);
    const t3 = JSON.parse(await readFile(join(dir, '.aipso', 'issues', 'T-003.json'), 'utf8'));
    expect(t3).toMatchObject({ status: 'closed', resolution: 'accepted' });
  });

  it('run.lock của PID đã chết không chặn startRun', async () => {
    await mkdir(join(dir, '.aipso'), { recursive: true });
    await writeFile(join(dir, '.aipso', 'run.lock'), JSON.stringify({ pid: 2147483646, startedAt: '2026-12-03T00:00:00.000Z' }));
    const sent = await go();
    expect(sent.at(-1)).toEqual({ type: 'done', status: 'done' });
  });

  it('lock của tiến trình còn sống → gửi error, không chạy', async () => {
    await mkdir(join(dir, '.aipso'), { recursive: true });
    await writeFile(join(dir, '.aipso', 'run.lock'), JSON.stringify({ pid: process.pid, startedAt: '2026-12-03T00:00:00.000Z' }));
    const sent = await go();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'error' });
  });
});

describe('startRun với AI', () => {
  const ai = () => ({ mode: 'subscription' as const, models: MODEL_PRESETS.balanced, cacheDir: join(dir, 'llm-cache') });
  const Out = z.object({ text: z.string() });
  const callTask = (run: TeamTask['run']): TeamTask => ({ id: 'spec', agent: 'spec', step: 'analyze', inputs: [], output: { kind: 'spec', path: 'spec/spec.json', schema: Out }, run }) as TeamTask;

  it('mỗi lời gọi AI ghi một dòng calls.jsonl (model, phiên bản prompt, token), không có nội dung prompt', async () => {
    const sent: RunnerMessage[] = [];
    const task = callTask(async (ctx) => ({ text: (await ctx.call({ promptVersion: 'spec.v1', system: 'BI-MAT-SYS', user: 'BI-MAT-USER' })).text }));
    const providerFor = (model: string) => ({ name: 'claude-code' as const, model, complete: async () => ({ text: 'xin chao', inputTokens: 12, outputTokens: 3 }) });
    await startRun({ ...cmd(), ai: ai() }, { send: (m) => sent.push(m), control: { paused: false }, tasks: [task], providerFor });
    expect(sent.at(-1)).toEqual({ type: 'done', status: 'done' });
    const runId = (sent.find((m) => m.type === 'event') as Extract<RunnerMessage, { type: 'event' }>).event.runId;
    const raw = await readFile(join(dir, '.aipso', 'runs', runId, 'calls.jsonl'), 'utf8');
    expect(raw).not.toMatch(/BI-MAT/);
    expect(JSON.parse(raw.trim())).toMatchObject({ agent: 'spec', model: 'claude-sonnet-5-5', promptVersion: 'spec.v1', tokensIn: 12, tokensOut: 3, cacheHit: false });
    const run = JSON.parse(await readFile(join(dir, '.aipso', 'runs', runId, 'run.json'), 'utf8'));
    expect(run).toMatchObject({ tokensIn: 12, tokensOut: 3 });
  });

  it('AI không dùng được → run paused, sự kiện pause có lời nhắn', async () => {
    const sent: RunnerMessage[] = [];
    const task = callTask(async () => { throw new AiUnavailableError('Claude Code chưa đăng nhập'); });
    await startRun({ ...cmd(), ai: ai() }, { send: (m) => sent.push(m), control: { paused: false }, tasks: [task] });
    expect(sent.at(-1)).toEqual({ type: 'done', status: 'paused' });
    const pause = sent.find((m) => m.type === 'event' && m.event.kind === 'pause') as Extract<RunnerMessage, { type: 'event' }>;
    expect(pause.event).toMatchObject({ reason: 'ai', detail: 'Claude Code chưa đăng nhập' });
  });
});

describe('startRun dọn lần chạy cũ', () => {
  it('keepRuns 1: chạy 2 lần chỉ còn thư mục của lần mới nhất', async () => {
    const run = async (day: string) => {
      const sent: RunnerMessage[] = [];
      await startRun({ ...cmd(), keepRuns: 1 }, { send: (m) => sent.push(m), control: { paused: false }, delayMs: 0, now: () => new Date(`${day}T00:00:00.000Z`) });
      return (sent.find((m) => m.type === 'event') as Extract<RunnerMessage, { type: 'event' }>).event.runId;
    };
    await run('2026-12-01');
    const second = await run('2026-12-02');
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(join(dir, '.aipso', 'runs'))).toEqual([second]);
  });
});

describe('startRun đội Agent thật (POC)', () => {
  const ai = () => ({ mode: 'subscription' as const, models: MODEL_PRESETS.balanced, cacheDir: join(dir, 'llm-cache') });
  const realCmd = () => ({ type: 'start' as const, projectDir: dir, untilStep: 'scaffold' as const, demo: false });
  const seed = async (runMode: 'auto' | 'review') => {
    const root = join(dir, '.aipso');
    await mkdir(join(root, 'input'), { recursive: true });
    await writeFile(join(root, 'project.json'), JSON.stringify({ schemaVersion: 1, id: '00000000-0000-4000-8000-000000000001', name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', aipsoVersion: '0.0.0', createdAt: '2026-12-04T00:00:00.000Z', steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' } }));
    await writeFile(join(root, 'input', 'topic.json'), JSON.stringify({ name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'knowledge', system: 'Bán hàng' }, uiStyle: 'am-cung', autoUi: true }));
    await writeFile(join(root, 'input', 'run-options.json'), JSON.stringify({ runMode, budgetTokens: null, budgetMinutes: null, workers: 3, buildAfterScaffold: false }));
  };
  const proposal = {
    slug: 'quan-ca-phe', systemType: 'Bán hàng', summary: 'Web đặt món', goal: 'Khách tự đặt món',
    features: [{ id: 'F01', name: 'Đặt món', description: 'Khách đặt món', module: 'orders', priority: 'Must' }],
    roadmap: [], questions: [{ id: 'Q1', question: 'Có thanh toán online?', why: '', options: ['Có', 'Không'], suggested: 'Không' }],
  };

  it('chưa cấu hình AI → báo lỗi, không chạy', async () => {
    await seed('auto');
    const sent: RunnerMessage[] = [];
    await startRun(realCmd(), { send: (m) => sent.push(m), control: { paused: false } });
    expect(sent.at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('Chưa cấu hình AI') });
  });

  it('"Có điểm duyệt": Spec Agent đề xuất rồi tạm dừng chờ bạn ở M2', async () => {
    await seed('review');
    const sent: RunnerMessage[] = [];
    const providerFor = (model: string) => ({ name: 'claude-code' as const, model, complete: async () => ({ text: JSON.stringify(proposal), inputTokens: 100, outputTokens: 50 }) });
    await startRun({ ...realCmd(), ai: ai() }, { send: (m) => sent.push(m), control: { paused: false }, providerFor });
    expect(sent.at(-1)).toEqual({ type: 'done', status: 'paused' });
    const pause = sent.find((m) => m.type === 'event' && m.event.kind === 'pause') as Extract<RunnerMessage, { type: 'event' }>;
    expect(pause.event).toMatchObject({ reason: 'review', screen: 'M2' });
    const saved = JSON.parse(await readFile(join(dir, '.aipso', 'spec', 'proposal.json'), 'utf8'));
    expect(saved.data.features[0].name).toBe('Đặt món');
  });
});

describe('G3 chạy thật trong runner (UC-18, UC-24)', () => {
  it('runtime của G3: thư mục dự án, .aipso, model Agent sửa khung, model mạnh nhất khi leo thang', async () => {
    const { g3RuntimeFor } = await import('./child.js');
    const models = { ...MODEL_PRESETS.balanced, fix: 'claude-sonnet-5-5' };
    const rt = g3RuntimeFor('D:/du an/quancafe', 'D:/du an/quancafe/.aipso', { mode: 'subscription', models, cacheDir: 'D:/cache' });
    expect(rt.projectDir).toBe('D:/du an/quancafe');
    expect(rt.aipsoDir).toBe('D:/du an/quancafe/.aipso');
    expect(rt.fixModel).toBe('claude-sonnet-5-5');
    expect(rt.strongerModel).toBe(MODEL_PRESETS.strongest.fix);
    expect(rt.codeAgent).toBeDefined();
    expect(typeof rt.shell.run).toBe('function');
  });

  it('runtime của G3 khi dùng Gemini / Antigravity: giữ đúng nhà cung cấp', async () => {
    const { g3RuntimeFor } = await import('./child.js');
    const rt = g3RuntimeFor('D:/du an/quancafe', 'D:/du an/quancafe/.aipso', { mode: 'gemini', geminiApiKey: 'gk', models: GEMINI_MODEL_PRESETS.balanced, cacheDir: 'D:/cache' });
    expect(rt.fixModel).toBe('gemini-3.8-flash');
    expect(rt.strongerModel).toBe('gemini-4-hydrogen');
    expect(rt.codeAgent).toBeDefined();

    const agyRt = g3RuntimeFor(
      'D:/du an/quancafe',
      'D:/du an/quancafe/.aipso',
      { mode: 'antigravity', models: ANTIGRAVITY_MODEL_PRESETS.balanced, cacheDir: 'D:/cache' },
      async () => ({ type: 'lm.reply', id: '1', ok: true, text: 'OK' }),
    );
    expect(agyRt.fixModel).toBe('gemini-4-hydrogen');
    expect(agyRt.strongerModel).toBe('gemini-4-neon');
    expect(agyRt.codeAgent).toBeDefined();
  });
});

describe('startRun: bước build (pha 2)', () => {
  const Data = z.object({ v: z.number() });
  const scaffoldStub = (): TeamTask => ({ id: 'scaffold', agent: 'scaffold', step: 'scaffold', inputs: [], output: { kind: 'scaffold', path: 'design/scaffold.json', schema: Data }, run: async () => ({ v: 1 }) }) as TeamTask;
  const buildStub = (ran: string[]): TeamTask => ({ id: 'build-foundation', agent: 'build', step: 'build', inputs: ['scaffold'], output: { kind: 'build:foundation', path: 'modules/_foundation/module.json', schema: Data }, run: async () => { ran.push('build'); return { v: 2 }; } }) as TeamTask;
  const events = (sent: RunnerMessage[]) => sent.filter((m): m is Extract<RunnerMessage, { type: 'event' }> => m.type === 'event').map((m) => m.event);

  it('có input/build.json song song: sau khung chạy pha 2 tới build, số việc cùng lúc = số worker', async () => {
    await mkdir(join(dir, '.aipso', 'input'), { recursive: true });
    await writeFile(join(dir, '.aipso', 'input', 'build.json'), JSON.stringify({ mode: 'parallel', workers: 3, requestedAt: '2026-12-06T00:00:00.000Z' }));
    const ran: string[] = [];
    const sent: RunnerMessage[] = [];
    await startRun(cmd(), { send: (m) => sent.push(m), control: { paused: false }, tasks: [scaffoldStub()], buildTasks: () => [buildStub(ran)] });
    expect(ran).toEqual(['build']);
    const ev = events(sent);
    expect(ev.filter((e) => e.kind === 'run.start').map((e) => (e as { untilStep: string }).untilStep)).toEqual(['scaffold', 'build']);
    expect(ev.filter((e) => e.kind === 'plan').map((e) => (e as { concurrency: number }).concurrency).at(-1)).toBe(3);
    const project = JSON.parse(await readFile(join(dir, '.aipso', 'project.json'), 'utf8'));
    expect(project.steps.build).toBe('done');
    expect(sent.at(-1)).toEqual({ type: 'done', status: 'done' });
  });

  it('không yêu cầu build: chỉ một pha, dừng ở khung', async () => {
    const ran: string[] = [];
    const sent: RunnerMessage[] = [];
    await startRun(cmd(), { send: (m) => sent.push(m), control: { paused: false }, tasks: [scaffoldStub()], buildTasks: () => [buildStub(ran)] });
    expect(ran).toEqual([]);
    expect(events(sent).filter((e) => e.kind === 'run.start')).toHaveLength(1);
  });

  it('runtime của Build Agent: khung, model build, model mạnh nhất khi leo thang', async () => {
    const { buildRuntimeFor } = await import('./child.js');
    const models = { ...MODEL_PRESETS.balanced, build: 'claude-sonnet-5-5' };
    const rt = buildRuntimeFor('D:/du an/quancafe', 'D:/du an/quancafe/.aipso', 'D:/du an/quancafe/quan-ca-phe', { mode: 'subscription', models, cacheDir: 'D:/cache' });
    expect(rt.khungDir).toBe('D:/du an/quancafe/quan-ca-phe');
    expect(rt.model).toBe('claude-sonnet-5-5');
    expect(rt.strongerModel).toBe(MODEL_PRESETS.strongest.build);
    const geminiRt = buildRuntimeFor('D:/du an/quancafe', 'D:/du an/quancafe/.aipso', 'D:/du an/quancafe/quan-ca-phe', { mode: 'gemini', geminiApiKey: 'gk', models: GEMINI_MODEL_PRESETS.balanced, cacheDir: 'D:/cache' });
    expect(geminiRt.model).toBe('gemini-3.8-flash');
    expect(geminiRt.strongerModel).toBe('gemini-4-hydrogen');
  });
});

describe('ngân sách pha 2 (build) là phần còn lại sau pha 1', () => {
  it('trừ token đã dùng và thời gian đã chạy; không đặt thì vẫn không giới hạn', async () => {
    const { remainingBudget } = await import('./child.js');
    expect(remainingBudget({ maxTokens: 1000, maxMs: 60_000, maxAttemptsPerTask: 4 }, 300, 20_000)).toEqual({ maxTokens: 700, maxMs: 40_000, maxAttemptsPerTask: 4 });
    expect(remainingBudget({ maxTokens: 100 }, 300, 0)).toEqual({ maxTokens: 0 });
    expect(remainingBudget(undefined, 300, 10)).toBeUndefined();
    expect(remainingBudget({ maxAttemptsPerTask: 4 }, 300, 10)).toEqual({ maxAttemptsPerTask: 4 });
  });
});
