import { artifactOf, type AgentId, type PipelineStep, type TeamEvent } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256, stableJson } from '../util';
import { levelFor, runTeam, type TeamOptions } from './engine';
import { MemoryStore } from './memory-store';
import { AiUnavailableError, AwaitUserError, RateLimitError, type AgentContext, type TeamTask } from './types';

const Data = z.object({ v: z.number() });

function fakeClock() {
  const c = { t: 0, now: () => c.t, sleep: async (ms: number) => { c.t += ms; } };
  return c;
}

type Run = (ctx: AgentContext) => Promise<unknown>;
function task(id: string, inputs: string[], over: Partial<TeamTask> & { run?: Run } = {}): TeamTask {
  return {
    id,
    agent: (over.agent ?? 'spec') as AgentId,
    step: (over.step ?? 'analyze') as PipelineStep,
    inputs,
    output: { kind: id, path: `a/${id}.json`, schema: Data as z.ZodType<unknown> },
    run: async () => ({ v: 1 }),
    ...over,
  } as TeamTask;
}

async function go(tasks: TeamTask[], extra: Partial<TeamOptions> = {}, store = new MemoryStore()) {
  const events: TeamEvent[] = [];
  const res = await runTeam({ runId: 'r1', tasks, store, clock: fakeClock(), onEvent: (e) => events.push(e), ...extra });
  return { res, events, store, kinds: events.map((e) => e.kind) };
}
const of = <K extends TeamEvent['kind']>(events: TeamEvent[], kind: K) => events.filter((e): e is Extract<TeamEvent, { kind: K }> => e.kind === kind);

describe('levelFor', () => {
  it('theo đúng nấc FR-43', () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(levelFor)).toEqual(['normal', 'fix-from-log', 'fix-from-log', 'root-cause', 'stronger-model', 'split', 'split']);
  });
});

describe('runTeam', () => {
  it('chạy đủ việc theo phụ thuộc, ghi {meta,data} có hash và owner đúng', async () => {
    const seen: string[] = [];
    const mk = (id: string, ins: string[], agent: AgentId) => task(id, ins, { agent, run: async (ctx) => { seen.push(id); return { v: Object.keys(ctx.inputs).length }; } });
    const { res, store } = await go([mk('b', ['a'], 'domain'), mk('a', [], 'spec')]);
    expect(res.status).toBe('done');
    expect(seen).toEqual(['a', 'b']);
    const art = await store.read('a/b.json', artifactOf(Data));
    expect(art?.data).toEqual({ v: 1 });
    expect(art?.meta.owner).toBe('domain');
    expect(art?.meta.hash).toBe(sha256(stableJson({ v: 1 })));
    const a = await store.read('a/a.json', artifactOf(Data));
    expect(art?.meta.inputs).toEqual({ a: a?.meta.hash });
  });

  it('không chạy quá concurrency việc cùng lúc', async () => {
    let now = 0;
    let max = 0;
    const slow = (id: string) => task(id, [], { run: async () => { now++; max = Math.max(max, now); await new Promise((r) => setTimeout(r, 5)); now--; return { v: 1 }; } });
    await go(['a', 'b', 'c', 'd', 'e'].map(slow), { concurrency: 2 });
    expect(max).toBe(2);
  });

  it('chạy lại cùng store: mọi việc task.skip, run() không bị gọi', async () => {
    let calls = 0;
    const tasks = () => [task('a', [], { run: async () => { calls++; return { v: 1 }; } }), task('b', ['a'], { run: async () => { calls++; return { v: 2 }; } })];
    const first = await go(tasks());
    calls = 0;
    const second = await go(tasks(), {}, first.store);
    expect(calls).toBe(0);
    expect(of(second.events, 'task.skip').map((e) => e.taskId).sort()).toEqual(['a', 'b']);
    expect(second.res.status).toBe('done');
  });

  it('stillValid trả false (vd. commit của module bị reset mất): việc chạy lại dù checkpoint khớp', async () => {
    let calls = 0;
    let valid = true;
    const tasks = () => [task('a', [], { run: async () => { calls++; return { v: 1 }; }, stillValid: async () => valid })];
    const first = await go(tasks());
    calls = 0;
    const kept = await go(tasks(), {}, first.store);
    expect(calls).toBe(0);
    expect(of(kept.events, 'task.skip')).toHaveLength(1);
    valid = false;
    const again = await go(tasks(), {}, first.store);
    expect(calls).toBe(1);
    expect(of(again.events, 'task.skip')).toHaveLength(0);
  });

  it('ctx.usage (token của Claude Code có công cụ) cộng vào tổng và tính ngân sách', async () => {
    const { res, events } = await go([task('a', [], { run: async (ctx) => { ctx.usage(700, 400); return { v: 1 }; } }), task('b', ['a'])], { budget: { maxTokens: 1000 } });
    expect(of(events, 'call')).toEqual([expect.objectContaining({ taskId: 'a', tokensIn: 700, tokensOut: 400 })]);
    expect(res.tokensIn + res.tokensOut).toBe(1100);
    expect(res.pauseReason).toBe('budget');
  });

  it('ctx.progress phát task.progress cho M3', async () => {
    const { events } = await go([task('a', [], { run: async (ctx) => { ctx.progress('mod/a · vòng 1'); return { v: 1 }; } })]);
    expect(of(events, 'task.progress')).toEqual([expect.objectContaining({ taskId: 'a', note: 'mod/a · vòng 1' })]);
  });

  it('đầu vào đổi thì việc phía sau chạy lại', async () => {
    let v = 1;
    let bRuns = 0;
    const tasks = () => [task('a', [], { run: async () => ({ v }) }), task('b', ['a'], { run: async () => { bRuns++; return { v: 9 }; } })];
    const first = await go(tasks());
    await first.store.write('a/a.json', { meta: { ...(await first.store.read('a/a.json', artifactOf(Data)))!.meta, inputs: { x: 'f'.repeat(64) } }, data: { v: 1 } });
    v = 2;
    await go(tasks(), {}, first.store);
    expect(bRuns).toBe(2);
  });

  it('artifact bị sửa tay (hash lệch) thì chạy lại việc đó', async () => {
    let aRuns = 0;
    const tasks = () => [task('a', [], { run: async () => { aRuns++; return { v: 1 }; } })];
    const first = await go(tasks());
    const art = (await first.store.read('a/a.json', artifactOf(Data)))!;
    await first.store.write('a/a.json', { ...art, data: { v: 999 } });
    await go(tasks(), {}, first.store);
    expect(aRuns).toBe(2);
  });

  it('schema sai → retry, feedback lần sau chứa lỗi cổng', async () => {
    const fb: string[][] = [];
    const { res, events } = await go([task('a', [], { run: async (ctx) => { fb.push(ctx.feedback); return ctx.attempt === 1 ? { v: 'x' } : { v: 1 }; } })]);
    expect(res.status).toBe('done');
    expect(of(events, 'retry')).toMatchObject([{ taskId: 'a', attempt: 2, level: 'fix-from-log' }]);
    expect(fb[1]?.join(' ')).toMatch(/v/);
    expect(of(events, 'gate').map((g) => g.passed)).toEqual([false, true]);
  });

  it('gate riêng trả lỗi → trượt; đạt thì ghi gateId', async () => {
    const { events } = await go([task('a', [], { gateId: 'G1', gate: (d) => ((d as { v: number }).v < 2 ? ['điểm thấp'] : []), run: async (ctx) => ({ v: ctx.attempt }) })]);
    expect(of(events, 'gate')).toMatchObject([{ gateId: 'G1', passed: false, problems: ['điểm thấp'] }, { gateId: 'G1', passed: true }]);
  });

  it('run() ném Error thường → cổng trượt, problems có message, vẫn làm lại', async () => {
    const { res, events } = await go([task('a', [], { run: async (ctx) => { if (ctx.attempt === 1) throw new Error('JSON hỏng'); return { v: 1 }; } })]);
    expect(res.status).toBe('done');
    expect(of(events, 'gate')[0]).toMatchObject({ passed: false, problems: ['JSON hỏng'] });
  });

  it('không đặt ngân sách: việc trượt 8 lần rồi đạt → done', async () => {
    const { res, events } = await go([task('a', [], { run: async (ctx) => (ctx.attempt < 9 ? { v: 'x' } : { v: 1 }) })]);
    expect(res.status).toBe('done');
    expect(of(events, 'retry')).toHaveLength(8);
    expect(of(events, 'retry').at(-1)?.level).toBe('split');
  });

  it('có maxAttemptsPerTask 3 → paused budget sau lần 3', async () => {
    let runs = 0;
    const { res, events } = await go([task('a', [], { run: async () => { runs++; return { v: 'x' }; } })], { budget: { maxAttemptsPerTask: 3 } });
    expect(runs).toBe(3);
    expect(res).toMatchObject({ status: 'paused', pauseReason: 'budget' });
    expect(of(events, 'pause')).toMatchObject([{ reason: 'budget' }]);
  });

  it('có maxTokens → vượt thì paused budget', async () => {
    const llm = async () => ({ text: '{}', tokensIn: 60, tokensOut: 50, cacheHit: false });
    const callTask = (id: string, ins: string[]) => task(id, ins, { run: async (ctx) => { await ctx.call({ model: 'm', promptVersion: 'p.v1', system: 's', user: 'u' }); return { v: 1 }; } });
    const { res, events } = await go([callTask('a', []), callTask('b', ['a'])], { llm, budget: { maxTokens: 100 } });
    expect(res).toMatchObject({ status: 'paused', pauseReason: 'budget', tokensIn: 60, tokensOut: 50 });
    expect(of(events, 'call')).toHaveLength(1);
  });

  it('phiếu: critic mở phiếu cho spec → spec chạy lại với feedback, phiếu closed, critic chạy lại', async () => {
    const specFb: string[][] = [];
    let criticRuns = 0;
    const spec = task('spec', [], { agent: 'spec', run: async (ctx) => { specFb.push(ctx.feedback); return { v: ctx.feedback.length ? 2 : 1 }; } });
    const critic = task('review', ['spec'], {
      agent: 'critic',
      run: async (ctx) => {
        criticRuns++;
        if ((ctx.inputs.spec as { v: number }).v === 1) ctx.openTicket({ artifact: 'spec', severity: 'major', title: 'R07 mâu thuẫn R12', detail: 'hủy đơn' });
        return { v: 1 };
      },
    });
    const { res, events, store } = await go([spec, critic]);
    expect(res.status).toBe('done');
    expect(specFb[1]).toEqual(['[major] R07 mâu thuẫn R12: hủy đơn']);
    expect(criticRuns).toBe(2);
    expect(of(events, 'ticket.route')).toMatchObject([{ ticketId: 'T-001', toTask: 'spec' }]);
    expect(of(events, 'ticket.close')).toMatchObject([{ ticketId: 'T-001' }]);
    expect(JSON.parse(store.files.get('issues/T-001.json')!)).toMatchObject({ status: 'closed', fromAgent: 'critic', toAgent: 'spec', scope: 'agent' });
  });

  it('phiếu do việc trượt cổng mở ra vẫn được chuyển cho Agent sở hữu', async () => {
    const spec = task('spec', [], { run: async (ctx) => ({ v: ctx.feedback.length ? 2 : 1 }) });
    const critic = task('review', ['spec'], {
      agent: 'critic',
      gate: (d) => ((d as { v: number }).v < 1 ? ['điểm thấp'] : []),
      run: async (ctx) => {
        if ((ctx.inputs.spec as { v: number }).v === 1) {
          ctx.openTicket({ artifact: 'spec', severity: 'major', title: 'mâu thuẫn', detail: '' });
          return { v: 0 };
        }
        return { v: 1 };
      },
    });
    const { res, events } = await go([spec, critic], { budget: { maxAttemptsPerTask: 5 } });
    expect(res.status).toBe('done');
    expect(of(events, 'ticket.route')).toMatchObject([{ toTask: 'spec' }]);
  });

  it('phiếu critical quá 2 vòng → paused tickets', async () => {
    let n = 0;
    const spec = task('spec', [], { run: async () => ({ v: n++ }) });
    const critic = task('review', ['spec'], { agent: 'critic', run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'critical', title: 'thiếu', detail: '' }); return { v: 1 }; } });
    const { res, events } = await go([spec, critic]);
    expect(res).toMatchObject({ status: 'paused', pauseReason: 'tickets' });
    expect(of(events, 'ticket.route')).toHaveLength(2);
  });

  it('phiếu critical quá 2 vòng thì không chạy thêm việc phía sau', async () => {
    let n = 0;
    let after = 0;
    const spec = task('spec', [], { run: async () => ({ v: n++ }) });
    const critic = task('review', ['spec'], { agent: 'critic', run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'critical', title: 'thiếu', detail: '' }); return { v: 1 }; } });
    const arch = task('arch', ['review'], { step: 'design', run: async () => { after++; return { v: 1 }; } });
    const { res } = await go([spec, critic, arch], { concurrency: 1 });
    expect(res).toMatchObject({ status: 'paused', pauseReason: 'tickets' });
    expect(after).toBe(0);
  });

  it('ctx.pass đếm số lần việc đã xong trong lần chạy này (0 là lần đầu)', async () => {
    const passes: number[] = [];
    const spec = task('spec', [], { run: async (ctx) => ({ v: ctx.feedback.length ? 2 : 1 }) });
    const critic = task('review', ['spec'], {
      agent: 'critic',
      run: async (ctx) => {
        passes.push(ctx.pass);
        if ((ctx.inputs.spec as { v: number }).v === 1) ctx.openTicket({ artifact: 'spec', severity: 'major', title: 'thiếu', detail: '' });
        return { v: 1 };
      },
    });
    await go([spec, critic]);
    expect(passes).toEqual([0, 1]);
  });

  it('phiếu thường hết vòng: đóng với resolution accepted, không để mở kéo việc chạy lại lần sau', async () => {
    let n = 0;
    const spec = task('spec', [], { run: async () => ({ v: n++ }) });
    const critic = task('review', ['spec'], { agent: 'critic', run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'major', title: 'thiếu', detail: '' }); return { v: 1 }; } });
    const { res, store } = await go([spec, critic]);
    expect(res.status).toBe('done');
    const left = [...store.files.entries()].filter(([k]) => k.startsWith('issues/')).map(([, v]) => JSON.parse(v));
    expect(left.every((t) => t.status === 'closed')).toBe(true);
    expect(left.at(-1)).toMatchObject({ status: 'closed', resolution: 'accepted' });
  });

  it('leftoverTickets accept (Agent tự quyết): phiếu critical hết vòng được ghi nhận, chạy tiếp tới cuối', async () => {
    let n = 0;
    let after = 0;
    const spec = task('spec', [], { run: async () => ({ v: n++ }) });
    const critic = task('review', ['spec'], { agent: 'critic', run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'critical', title: 'thiếu', detail: '' }); return { v: 1 }; } });
    const arch = task('arch', ['review'], { step: 'design', run: async () => { after++; return { v: 1 }; } });
    const { res } = await go([spec, critic, arch], { leftoverTickets: 'accept' });
    expect(res.status).toBe('done');
    expect(after).toBe(1);
  });

  it('chạy tiếp: vòng phiếu đã dùng ở lần trước (từ ticketsSince) vẫn tính, không mở thêm 2 vòng mới', async () => {
    // Lần 1: Phản biện mở phiếu (vòng 1), Spec sửa thì hết hạn mức AI → tạm dừng, phiếu còn mở.
    const store = new MemoryStore();
    let specRuns = 0;
    let limited = true;
    let v = 0;
    const tasks = () => [
      task('spec', [], { run: async () => { specRuns++; if (specRuns === 2 && limited) throw new AiUnavailableError('Hết hạn mức'); return { v: ++v }; } }),
      task('review', ['spec'], { agent: 'critic', run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'major', title: 'thiếu', detail: '' }); return { v: 1 }; } }),
    ];
    const first = await go(tasks(), { ticketsSince: '1970-01-01T00:00:00.000Z' }, store);
    expect(first.res).toMatchObject({ status: 'paused', pauseReason: 'ai' });
    // Lần 2: chỉ còn 1 vòng (vòng 2), không phải 2 vòng mới.
    limited = false;
    specRuns = 0;
    const again = await go(tasks(), { ticketsSince: '1970-01-01T00:00:00.000Z' }, store);
    expect(again.res.status).toBe('done');
    expect(specRuns).toBe(2);
  });

  it('optionalInputs: không có việc làm ra thì undefined; có thì chờ và đưa hash vào checkpoint', async () => {
    const seen: unknown[] = [];
    const b = (): TeamTask => ({ ...task('b', ['a'], { run: async (ctx) => { seen.push(ctx.inputs.c); return { v: 1 }; } }), optionalInputs: ['c'] });
    const without = await go([task('a', []), b()]);
    expect(without.res.status).toBe('done');
    expect(seen).toEqual([undefined]);
    const withC = await go([task('a', []), task('c', [], { run: async () => ({ v: 7 }) }), b()], { concurrency: 1 });
    expect(seen.at(-1)).toEqual({ v: 7 });
    expect(JSON.parse(withC.store.files.get('a/b.json')!).meta.inputs).toHaveProperty('c');
  });

  it('version (phiên bản prompt) đổi thì chạy lại, giữ nguyên thì bỏ qua', async () => {
    let runs = 0;
    const mk = (version: string): TeamTask => ({ ...task('a', [], { run: async () => { runs++; return { v: 1 }; } }), version });
    const first = await go([mk('p.v1')]);
    await go([mk('p.v1')], {}, first.store);
    expect(runs).toBe(1);
    await go([mk('p.v2')], {}, first.store);
    expect(runs).toBe(2);
  });

  it('phiếu maxRounds 1: chỉ chuyển 1 vòng', async () => {
    let n = 0;
    const spec = task('spec', [], { run: async () => ({ v: n++ }) });
    const critic = task('review', ['spec'], { agent: 'critic', run: async (ctx) => { ctx.openTicket({ artifact: 'spec', severity: 'major', title: 'thiếu', detail: '', maxRounds: 1 }); return { v: 1 }; } });
    const { res, events } = await go([spec, critic]);
    expect(res.status).toBe('done');
    expect(of(events, 'ticket.route')).toHaveLength(1);
  });

  it('trượt cổng có mở phiếu: không tự làm lại, chờ Agent sở hữu sửa rồi chạy lại và đạt', async () => {
    const spec = task('spec', [], { run: async (ctx) => ({ v: ctx.feedback.length ? 2 : 1 }) });
    let qRuns = 0;
    const quality = task('review', ['spec'], {
      agent: 'orchestrator',
      gate: (d) => ((d as { v: number }).v < 2 ? ['dưới ngưỡng'] : []),
      run: async (ctx) => {
        qRuns++;
        const v = (ctx.inputs.spec as { v: number }).v;
        if (v < 2) ctx.openTicket({ artifact: 'spec', severity: 'critical', title: 'dưới ngưỡng', detail: '', maxRounds: 1 });
        return { v };
      },
    });
    const { res, events } = await go([spec, quality]);
    expect(res.status).toBe('done');
    expect(of(events, 'retry')).toHaveLength(0);
    expect(qRuns).toBe(2);
  });

  it('trượt cổng có phiếu, hết vòng, Agent tự quyết: ghi nhận, ghi artifact, không lặp', async () => {
    let qRuns = 0;
    let n = 0;
    const spec = task('spec', [], { run: async () => ({ v: n++ }) });
    const quality = task('review', ['spec'], {
      agent: 'orchestrator',
      gate: () => ['dưới ngưỡng'],
      run: async (ctx) => { qRuns++; ctx.openTicket({ artifact: 'spec', severity: 'critical', title: 'dưới ngưỡng', detail: '', maxRounds: 1 }); return { v: 1 }; },
    });
    const after = task('arch', ['review'], { step: 'design' });
    const { res, store } = await go([spec, quality, after], { leftoverTickets: 'accept' });
    expect(res.status).toBe('done');
    expect(qRuns).toBe(2);
    expect(store.files.has('a/review.json')).toBe(true);
    expect(store.files.has('a/arch.json')).toBe(true);
  });

  it('hết hạn mức có giờ mở lại: sự kiện pause mang resumeAt; mất mạng thì không tính lần thử', async () => {
    const a = task('a', [], { run: async () => { throw new AiUnavailableError('Hết hạn mức', '2026-12-05T06:40:00.000Z'); } });
    const { res, events } = await go([a]);
    expect(res).toMatchObject({ status: 'paused', pauseReason: 'ai' });
    expect(of(events, 'pause')).toMatchObject([{ reason: 'ai', detail: 'Hết hạn mức', resumeAt: '2026-12-05T06:40:00.000Z' }]);
    expect(of(events, 'retry')).toHaveLength(0);
  });

  it('AwaitUserError: tạm dừng chờ người dùng, không tính lần thử, chạy tiếp được', async () => {
    const store = new MemoryStore();
    let ok = false;
    const a = task('a', [], { run: async () => { if (!ok) throw new AwaitUserError('M2', 'Chờ bạn xác nhận chức năng'); return { v: 1 }; } });
    const first = await go([a, task('b', ['a'])], {}, store);
    expect(first.res).toMatchObject({ status: 'paused', pauseReason: 'review' });
    expect(of(first.events, 'pause')).toMatchObject([{ reason: 'review', detail: 'Chờ bạn xác nhận chức năng', screen: 'M2' }]);
    expect(of(first.events, 'retry')).toHaveLength(0);
    ok = true;
    const again = await go([a, task('b', ['a'])], {}, store);
    expect(again.res.status).toBe('done');
  });

  it('RateLimitError: chờ retryAfterMs, giảm concurrency, attempt không tăng', async () => {
    const clock = fakeClock();
    let n = 0;
    const attempts: number[] = [];
    const a = task('a', [], { run: async (ctx) => { attempts.push(ctx.attempt); if (n++ === 0) throw new RateLimitError(5000); return { v: 1 }; } });
    const { res, events } = await go([a, task('b', [])], { clock, concurrency: 3 });
    expect(res.status).toBe('done');
    expect(attempts).toEqual([1, 1]);
    expect(of(events, 'ratelimit')).toMatchObject([{ taskId: 'a', waitMs: 5000 }]);
    expect(of(events, 'concurrency')).toMatchObject([{ from: 3, to: 2 }]);
    expect(clock.t).toBeGreaterThanOrEqual(5000);
    expect(of(events, 'retry')).toHaveLength(0);
  });

  it('AI không dùng được → tạm dừng ngay lý do ai kèm lời nhắn, không làm lại, chạy lại thì làm tiếp', async () => {
    let calls = 0;
    const store = new MemoryStore();
    const a = task('a', [], { run: async () => { calls++; throw new AiUnavailableError('Claude Code chưa đăng nhập'); } });
    const first = await go([a, task('b', [])], { concurrency: 1 }, store);
    expect(calls).toBe(1);
    expect(first.res).toMatchObject({ status: 'paused', pauseReason: 'ai' });
    expect(of(first.events, 'pause')).toMatchObject([{ reason: 'ai', detail: 'Claude Code chưa đăng nhập' }]);
    expect(of(first.events, 'retry')).toHaveLength(0);
    const again = await go([task('a', []), task('b', [])], {}, store);
    expect(again.res.status).toBe('done');
  });

  it('llm nhận Agent, việc và nấc làm lại của lời gọi; lời gọi trúng cache không cộng token', async () => {
    const seen: unknown[] = [];
    const llm: TeamOptions['llm'] = async (req, who) => {
      seen.push({ promptVersion: req.promptVersion, ...who });
      return { text: '{}', tokensIn: 0, tokensOut: 0, cacheHit: true };
    };
    const a = task('a', [], { agent: 'critic', run: async (ctx) => { await ctx.call({ promptVersion: 'critic.v1', system: 's', user: 'u' }); return { v: 1 }; } });
    const { res, events } = await go([a], { llm });
    expect(seen).toEqual([{ promptVersion: 'critic.v1', agent: 'critic', taskId: 'a', level: 'normal' }]);
    expect(of(events, 'call')).toMatchObject([{ cacheHit: true, tokensIn: 0 }]);
    expect(res.tokensIn).toBe(0);
  });

  it('control.paused giữa chừng → paused user; chạy lần 2 không chạy lại việc đã done', async () => {
    const control = { paused: false };
    const ran: string[] = [];
    const tasks = () => [
      task('a', [], { run: async () => { ran.push('a'); control.paused = true; return { v: 1 }; } }),
      task('b', ['a'], { run: async () => { ran.push('b'); return { v: 1 }; } }),
    ];
    const first = await go(tasks(), { control });
    expect(first.res).toMatchObject({ status: 'paused', pauseReason: 'user' });
    expect(ran).toEqual(['a']);
    // Bước đang dở được ghi là tạm dừng, không để "đang làm".
    expect(of(first.events, 'step').map((e) => `${e.step}:${e.state}`)).toEqual(['analyze:running', 'analyze:paused']);
    control.paused = false;
    const second = await go(tasks(), { control }, first.store);
    expect(second.res.status).toBe('done');
    expect(ran).toEqual(['a', 'b']);
  });

  it('untilStep scaffold không chạy việc build; step running/done; seq liên tục 1..n', async () => {
    const { events, kinds } = await go([task('a', [], { step: 'analyze' }), task('s', ['a'], { step: 'scaffold' }), task('b', ['s'], { step: 'build' })]);
    expect(of(events, 'task.start').map((e) => e.taskId)).toEqual(['a', 's']);
    expect(of(events, 'step').map((e) => `${e.step}:${e.state}`)).toEqual(['analyze:running', 'analyze:done', 'scaffold:running', 'scaffold:done']);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(kinds[0]).toBe('run.start');
    expect(kinds.at(-1)).toBe('run.end');
  });

  it('kế hoạch sai → failed, có task.fail và run.end failed', async () => {
    const { res, events } = await go([task('a', ['zzz'])]);
    expect(res.status).toBe('failed');
    expect(of(events, 'run.end')).toMatchObject([{ status: 'failed' }]);
  });

  it('userInput (dữ liệu người dùng ngoài artifact) đổi thì việc và phần phía sau chạy lại, giữ nguyên thì bỏ qua', async () => {
    const store = new MemoryStore();
    const seen: string[] = [];
    const tasks = (choice: string) => [
      { ...task('pick', [], { run: async () => { seen.push(`pick:${choice}`); return { v: choice.length }; } }), userInput: { choice } } as TeamTask,
      task('draw', ['pick'], { run: async () => { seen.push('draw'); return { v: 1 }; } }),
    ];
    await go(tasks('a'), {}, store);
    await go(tasks('a'), {}, store);
    expect(seen).toEqual(['pick:a', 'draw']);
    await go(tasks('bb'), {}, store);
    expect(seen).toEqual(['pick:a', 'draw', 'pick:bb', 'draw']);
  });

  it('dự án cũ (artifact chưa có @input): việc dùng AI (có version) giữ kết quả, việc chạy bằng code thì kiểm lại (L-01)', async () => {
    const store = new MemoryStore();
    const seen: string[] = [];
    const ai = (): TeamTask => ({ ...task('spec', [], { run: async () => { seen.push('spec'); return { v: 1 }; } }), version: 'p.v1', userInput: { ten: 'Quán' } });
    const code = (choice: string): TeamTask => ({ ...task('approve', ['spec'], { agent: 'orchestrator', run: async () => { seen.push(`approve:${choice}`); return { v: choice.length }; } }), userInput: { choice } });
    await go([ai(), code('a')], {}, store);
    // Giả lập artifact ghi bởi bản trước L-01: meta.inputs không có @input.
    for (const k of ['a/spec.json', 'a/approve.json']) {
      const art = JSON.parse(store.files.get(k)!);
      delete art.meta.inputs['@input'];
      store.files.set(k, JSON.stringify(art));
    }
    seen.length = 0;
    await go([ai(), code('bb')], {}, store);
    expect(seen).toEqual(['approve:bb']);
  });

  it('Chạy tiếp sau khi chấp nhận phiếu: việc mở lại phiếu y hệt thì phiếu được ghi nhận ngay, không dừng lặp', async () => {
    const store = new MemoryStore();
    const tasks = () => [
      task('design', [], { run: async () => ({ v: 1 }) }),
      task('scaffold', ['design'], {
        step: 'scaffold',
        run: async (ctx) => { ctx.openTicket({ artifact: 'design', severity: 'critical', title: 'Khung chưa qua Validator: 1 lỗi', detail: '[prompt-anchor] x' }); return { v: 1 }; },
        gate: () => ['[prompt-anchor] x'],
      }),
    ];
    const since = '1970-01-01T00:00:00.000Z';
    const first = await go(tasks(), { ticketsSince: since }, store);
    expect(first.res).toMatchObject({ status: 'paused', pauseReason: 'tickets' });
    // Bộ chạy (acceptLeftoverTickets) ghi nhận phiếu còn mở trước khi chạy tiếp.
    for (const [k, v] of store.files) if (k.startsWith('issues/')) {
      const t = JSON.parse(v);
      if (t.status === 'open') store.files.set(k, JSON.stringify({ ...t, status: 'closed', resolution: 'accepted', closedAt: '1970-01-01T00:00:01.000Z' }));
    }
    // Lần 2 (bấm Chạy tiếp): phiếu hết vòng được chấp nhận; khung chạy lại mở phiếu y hệt → ghi nhận luôn, đi tiếp tới cuối.
    const again = await go(tasks(), { ticketsSince: since }, store);
    expect(again.res.status).toBe('done');
    const left = [...store.files.entries()].filter(([k]) => k.startsWith('issues/')).map(([, v]) => JSON.parse(v));
    expect(left.filter((t) => t.status === 'open')).toEqual([]);
    // Lần 3: không mở thêm phiếu mới, không dừng.
    const third = await go(tasks(), { ticketsSince: since }, store);
    expect(third.res.status).toBe('done');
  });

  it('việc có cổng được bỏ qua (đã đạt lần trước) vẫn báo cổng đạt, M3 không hiện "chưa" (L-05)', async () => {
    const store = new MemoryStore();
    const tasks = () => [task('review', [], { gateId: 'G1' })];
    await go(tasks(), {}, store);
    const again = await go(tasks(), {}, store);
    expect(of(again.events, 'task.skip')).toHaveLength(1);
    expect(of(again.events, 'gate')).toMatchObject([{ taskId: 'review', gateId: 'G1', passed: true }]);
  });

  it('bỏ qua bản được ghi nhờ chấp nhận phiếu (cổng còn lỗi): vẫn báo cổng trượt, không báo đạt sai (L-05)', async () => {
    const store = new MemoryStore();
    const tasks = () => [task('design', []), task('scaffold', ['design'], { gateId: 'G3', run: async (ctx) => { ctx.openTicket({ artifact: 'design', severity: 'critical', title: 't', detail: 'd' }); return { v: 1 }; }, gate: () => ['lỗi mẫu'] })];
    await go(tasks(), { leftoverTickets: 'accept' }, store);
    const again = await go(tasks(), { leftoverTickets: 'accept' }, store);
    expect(of(again.events, 'task.skip').map((e) => e.taskId)).toContain('scaffold');
    expect(of(again.events, 'gate').filter((g) => g.gateId === 'G3').at(-1)).toMatchObject({ passed: false, problems: ['lỗi mẫu'] });
  });

  it('Agent nhận phiếu chạy lại mà kết quả y hệt: không đánh dấu "Đã sửa", không tốn thêm vòng (L-06)', async () => {
    let designRuns = 0;
    const design = task('design', [], { run: async () => { designRuns++; return { v: 1 }; } });
    const scaffold = task('scaffold', ['design'], {
      step: 'scaffold',
      run: async (ctx) => { ctx.openTicket({ artifact: 'design', severity: 'critical', title: 'Khung chưa qua Validator: 1 lỗi', detail: 'x' }); return { v: 1 }; },
      gate: () => ['x'],
    });
    const { res, store } = await go([design, scaffold]);
    expect(res).toMatchObject({ status: 'paused', pauseReason: 'tickets' });
    // Lần đầu + đúng 1 lần sửa (không phải 2): lần sửa không đổi gì thì dừng hỏi người dùng ngay.
    expect(designRuns).toBe(2);
    const left = [...store.files.entries()].filter(([k]) => k.startsWith('issues/')).map(([, v]) => JSON.parse(v));
    expect(left.some((t) => t.resolution === 'fixed')).toBe(false);
  });
});

describe('tạm dừng hủy việc đang chạy lệnh dài (G3, Build)', () => {
  it('tín hiệu hủy của control đi tới ctx.signal', async () => {
    const ac = new AbortController();
    let seen: AbortSignal | undefined;
    await go([task('a', [], { run: async (ctx: AgentContext) => ((seen = ctx.signal), { v: 1 }) })], { control: { paused: false, signal: ac.signal } });
    expect(seen).toBe(ac.signal);
  });
});
