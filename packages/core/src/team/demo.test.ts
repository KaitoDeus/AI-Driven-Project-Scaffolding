import type { TeamEvent } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { demoTasks } from './demo';
import { checkProfiles } from './describe';
import { runTeam } from './engine';
import { MemoryStore } from './memory-store';

const clock = () => {
  const c = { t: 0, now: () => c.t, sleep: async (ms: number) => { c.t += ms; } };
  return c;
};

async function run(store = new MemoryStore()) {
  const events: TeamEvent[] = [];
  const res = await runTeam({ runId: 'd1', tasks: demoTasks({ delayMs: 0 }), store, clock: clock(), onEvent: (e) => events.push(e) });
  return { res, events, store };
}

describe('bộ Agent giả', () => {
  it('chạy tới scaffold: done, G1 G2a G2 G3 đạt, có ticket.route và retry, không chạy build', async () => {
    const { res, events } = await run();
    expect(res.status).toBe('done');
    const passedGates = new Set(events.flatMap((e) => (e.kind === 'gate' && e.passed && e.gateId ? [e.gateId] : [])));
    expect([...passedGates].sort()).toEqual(['G1', 'G2', 'G2a', 'G3']);
    const kinds = events.map((e) => e.kind);
    expect(kinds).toContain('ticket.route');
    expect(events.some((e) => e.kind === 'retry' && e.taskId === 'design-menu')).toBe(true);
    expect(events.some((e) => e.kind === 'task.start' && e.taskId === 'build')).toBe(false);
  });

  it('chạy lần 2 cùng store: mọi việc skip', async () => {
    const first = await run();
    const second = await run(first.store);
    expect(second.events.filter((e) => e.kind === 'task.start')).toHaveLength(0);
    expect(second.events.filter((e) => e.kind === 'task.skip')).toHaveLength(11);
    expect(second.res.status).toBe('done');
  });

  it('khớp hồ sơ Agent', () => {
    expect(checkProfiles(demoTasks())).toEqual([]);
  });
});
