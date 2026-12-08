import { MODEL_PRESETS, type LlmCallRecord } from '@aipso/contracts';
import { LlmRateLimitError, LlmUnavailableError, MemoryCache, type CompletionRequest, type LlmProvider } from '@aipso/llm';
import { describe, expect, it } from 'vitest';
import { createTeamLlm } from './llm-bridge';
import { AiUnavailableError, RateLimitError, type CallerInfo } from './types';

function fakeProviders(reply: (model: string, req: CompletionRequest) => Promise<{ text: string; inputTokens: number; outputTokens: number; truncated?: boolean }>) {
  const calls: { model: string; req: CompletionRequest }[] = [];
  const providerFor = (model: string): LlmProvider => ({
    name: 'claude-code',
    model,
    complete: async (req) => {
      calls.push({ model, req });
      return reply(model, req);
    },
  });
  return { providerFor, calls };
}

const ok = async () => ({ text: '{"a":1}', inputTokens: 100, outputTokens: 20 });
const who = (over: Partial<CallerInfo> = {}): CallerInfo => ({ agent: 'spec', taskId: 'spec', level: 'normal', ...over });
const req = { promptVersion: 'spec.v1', system: 'SYS', user: 'USER' };

describe('createTeamLlm', () => {
  it('dùng model của Agent theo Settings, ghi bản ghi lời gọi không chứa nội dung prompt', async () => {
    const f = fakeProviders(ok);
    const records: LlmCallRecord[] = [];
    const llm = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: f.providerFor, onCall: (r) => records.push(r), now: () => 0 });
    const res = await llm(req, who({ agent: 'critic', taskId: 'review' }));
    expect(f.calls[0]?.model).toBe('claude-opus-5-5');
    expect(res).toEqual({ text: '{"a":1}', tokensIn: 100, tokensOut: 20, cacheHit: false });
    expect(records).toEqual([
      { at: new Date(0).toISOString(), taskId: 'review', agent: 'critic', provider: 'claude-code', model: 'claude-opus-5-5', promptVersion: 'spec.v1', tokensIn: 100, tokensOut: 20, cacheHit: false, durationMs: 0 },
    ]);
    expect(JSON.stringify(records)).not.toMatch(/SYS|USER/);
  });

  it('nấc "đổi model mạnh hơn" và "chia nhỏ" dùng model cấp kế tiếp', async () => {
    const f = fakeProviders(ok);
    const llm = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: f.providerFor });
    await llm(req, who({ level: 'root-cause' }));
    await llm(req, who({ level: 'stronger-model' }));
    await llm(req, who({ level: 'split' }));
    expect(f.calls.map((c) => c.model)).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5-5']);
  });

  it('model leo nấc chưa mở quyền (vd. Free Tier) → tự lùi về model chính thay vì làm trượt cả bước', async () => {
    const f = fakeProviders(async (model) => {
      if (model === 'gemini-4-neon') throw new LlmUnavailableError('limit: 0');
      return { text: '{"ok":true}', inputTokens: 12, outputTokens: 4 };
    });
    const llm = createTeamLlm({
      models: { ...MODEL_PRESETS.balanced, design: 'gemini-4-hydrogen' },
      providerFor: f.providerFor,
    });
    const res = await llm(req, who({ agent: 'design', taskId: 'design', level: 'stronger-model' }));
    expect(f.calls.map((c) => c.model)).toEqual(['gemini-4-neon', 'gemini-4-hydrogen']);
    expect(res.text).toBe('{"ok":true}');
  });

  it('cùng model, phiên bản prompt và đầu vào thì dùng lại kết quả cũ, không tốn token', async () => {
    const f = fakeProviders(ok);
    const llm = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: f.providerFor, cache: new MemoryCache() });
    await llm(req, who());
    const again = await llm(req, who());
    expect(f.calls).toHaveLength(1);
    expect(again).toEqual({ text: '{"a":1}', tokensIn: 0, tokensOut: 0, cacheHit: true });
    await llm({ ...req, promptVersion: 'spec.v2' }, who());
    expect(f.calls).toHaveLength(2);
  });

  it('output bị cắt → lỗi thường (trượt lần thử để leo nấc chia nhỏ), không lưu cache', async () => {
    const f = fakeProviders(async () => ({ text: '{"a":', inputTokens: 1, outputTokens: 1, truncated: true }));
    const cache = new MemoryCache();
    const llm = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: f.providerFor, cache });
    const e = await llm(req, who()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(AiUnavailableError);
    expect((e as Error).message).toMatch(/bị cắt/);
    await llm(req, who()).catch(() => undefined);
    expect(f.calls).toHaveLength(2);
  });

  it('429 → RateLimitError của Agent tổng; AI không dùng được → AiUnavailableError', async () => {
    const rl = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: fakeProviders(async () => { throw new LlmRateLimitError('x', 3000); }).providerFor });
    const e1 = await rl(req, who()).catch((x: unknown) => x);
    expect(e1).toBeInstanceOf(RateLimitError);
    expect((e1 as RateLimitError).retryAfterMs).toBe(3000);
    const un = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: fakeProviders(async () => { throw new LlmUnavailableError('chưa đăng nhập'); }).providerFor });
    await expect(un(req, who())).rejects.toThrow(new AiUnavailableError('chưa đăng nhập'));
    const at = new Date('2026-12-05T06:40:00.000Z');
    const lim = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: fakeProviders(async () => { throw new LlmUnavailableError('hết hạn mức', at); }).providerFor });
    const e3 = (await lim(req, who()).catch((x: unknown) => x)) as AiUnavailableError;
    expect(e3.resumeAt).toBe('2026-12-05T06:40:00.000Z');
  });

  it('Agent không dùng AI (Scaffold) gọi AI → AiUnavailableError', async () => {
    const llm = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: fakeProviders(ok).providerFor });
    await expect(llm(req, who({ agent: 'scaffold' }))).rejects.toBeInstanceOf(AiUnavailableError);
  });
});

describe('createTeamLlm có ảnh', () => {
  it('chuyển ảnh xuống provider; ảnh khác thì không lấy cache của ảnh cũ', async () => {
    const f = fakeProviders(ok);
    const llm = createTeamLlm({ models: MODEL_PRESETS.balanced, providerFor: f.providerFor, cache: new MemoryCache() });
    const a = { mediaType: 'image/png' as const, base64: 'AAA' };
    await llm({ ...req, images: [a] }, who({ agent: 'ux', taskId: 'ux' }));
    expect(f.calls[0]?.req.images).toEqual([a]);
    const again = await llm({ ...req, images: [a] }, who({ agent: 'ux', taskId: 'ux' }));
    expect(again.cacheHit).toBe(true);
    const other = await llm({ ...req, images: [{ ...a, base64: 'BBB' }] }, who({ agent: 'ux', taskId: 'ux' }));
    expect(other.cacheHit).toBe(false);
  });
});
