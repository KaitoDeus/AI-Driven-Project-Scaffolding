import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LlmCallRecord } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AipsoStore } from '../store/aipso-store.js';
import { aggregateUsage, readCalls, type UsageLimits } from './usage.js';

const rec = (over: Partial<LlmCallRecord>): LlmCallRecord => ({
  at: '2026-12-04T03:00:00.000Z', taskId: 'spec', agent: 'spec', provider: 'claude-code', model: 'claude-sonnet-5-5', promptVersion: 'spec.v1',
  tokensIn: 1000, tokensOut: 200, cacheHit: false, durationMs: 900, ...over,
});
const none: UsageLimits = { monthlyTokens: 0, monthlyUsd: 0, warnPercent: 80, onLimit: 'pause', perRunTokens: 0 };
const now = new Date('2026-12-04T05:00:00.000Z');

describe('aggregateUsage', () => {
  it('tổng tháng chỉ tính lời gọi trong tháng này; cache đếm riêng', () => {
    const r = aggregateUsage([
      { project: 'A', rec: rec({}) },
      { project: 'A', rec: rec({ tokensIn: 0, tokensOut: 0, cacheHit: true }) },
      { project: 'A', rec: rec({ at: '2026-11-30T03:00:00.000Z' }) },
    ], now, none);
    expect(r.month).toMatchObject({ tokensIn: 1000, tokensOut: 200, tokens: 1200, calls: 2, cacheHits: 1 });
  });

  it('chi phí: chỉ tính lời gọi qua API key (Anthropic & Gemini) theo giá LLM_MODELS; toàn gói Claude thì null', () => {
    const sub = aggregateUsage([{ project: 'A', rec: rec({}) }], now, none);
    expect(sub.month.usd).toBeNull();
    expect(sub.sources).toEqual({ subscription: true, apiKey: false });
    const api = aggregateUsage([{ project: 'A', rec: rec({ provider: 'anthropic', tokensIn: 1_000_000, tokensOut: 100_000 }) }], now, none);
    expect(api.month.usd).toBeCloseTo(2 + 1, 5);
    expect(api.byModel[0]).toMatchObject({ model: 'claude-sonnet-5-5', tokens: 1_100_000 });
    const gemini = aggregateUsage([{ project: 'A', rec: rec({ provider: 'gemini', model: 'gemini-4-hydrogen', tokensIn: 1_000_000, tokensOut: 100_000 }) }], now, none);
    expect(gemini.month.usd).toBeCloseTo(1.5 + 0.75, 5);
    expect(gemini.sources).toEqual({ subscription: false, apiKey: true });
  });

  it('theo ngày đủ 31 ngày gần nhất (kể cả ngày 0 token), theo model, Agent, dự án sắp giảm dần', () => {
    const r = aggregateUsage([
      { project: 'A', rec: rec({ agent: 'build', model: 'claude-opus-5-5', tokensIn: 5000, tokensOut: 0 }) },
      { project: 'B', rec: rec({ at: '2026-12-02T03:00:00.000Z' }) },
    ], now, none);
    expect(r.days).toHaveLength(31);
    expect(r.days.at(-1)).toEqual({ date: '2026-12-04', tokens: 5000 });
    expect(r.days.at(-3)).toEqual({ date: '2026-12-02', tokens: 1200 });
    expect(r.days.at(-2)).toEqual({ date: '2026-12-03', tokens: 0 });
    expect(r.byAgent.map((a) => a.agent)).toEqual(['build', 'spec']);
    expect(r.byProject).toEqual([{ project: 'A', tokens: 5000 }, { project: 'B', tokens: 1200 }]);
  });

  it('hạn mức: không đặt → none; dưới ngưỡng → ok; chạm ngưỡng → warn; hết → over (lấy mức cao hơn giữa token và USD)', () => {
    const rows = [{ project: 'A', rec: rec({ tokensIn: 800, tokensOut: 0 }) }];
    expect(aggregateUsage(rows, now, none).limit).toMatchObject({ level: 'none', percent: null });
    expect(aggregateUsage(rows, now, { ...none, monthlyTokens: 10_000 }).limit).toMatchObject({ level: 'ok', percent: 8 });
    expect(aggregateUsage(rows, now, { ...none, monthlyTokens: 1000 }).limit).toMatchObject({ level: 'warn', percent: 80 });
    expect(aggregateUsage(rows, now, { ...none, monthlyTokens: 800 }).limit).toMatchObject({ level: 'over', percent: 100 });
    expect(aggregateUsage(rows, now, { ...none, monthlyTokens: 1000, warnPercent: 0 }).limit.level).toBe('ok');
  });
});

describe('readCalls', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI usage ')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('đọc calls.jsonl của mọi lần chạy, bỏ dòng hỏng, thiếu thư mục thì bỏ qua', async () => {
    const s = new AipsoStore(dir);
    await s.appendJsonl('runs/r1/calls.jsonl', rec({}));
    await s.appendJsonl('runs/r2/calls.jsonl', rec({ agent: 'critic' }));
    await s.appendJsonl('runs/r2/calls.jsonl', { hong: true });
    const rows = await readCalls([{ name: 'A', dir }, { name: 'Mất', dir: join(dir, 'khong-co') }]);
    expect(rows.map((r) => [r.project, r.rec.agent])).toEqual([['A', 'spec'], ['A', 'critic']]);
  });
});
