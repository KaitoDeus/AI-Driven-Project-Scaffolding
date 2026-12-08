import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODEL_PRESETS, type RunnerMessage } from '@aipso/contracts';
import { AnthropicProvider, AntigravityCliProvider, ClaudeCodeProvider, GeminiProvider, LlmUnavailableError, type LlmProvider } from '@aipso/llm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { probeAi, providerFactory } from './ai.js';
import { IpcLmProvider } from './vscode-lm.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI ai ')); });
afterEach(() => rm(dir, { recursive: true, force: true }));

const ai = () => ({ mode: 'subscription' as const, models: MODEL_PRESETS.balanced, cacheDir: join(dir, 'llm-cache') });

describe('providerFactory', () => {
  it('gói Claude → claude -p đúng model; API key → Anthropic API', () => {
    const sub = providerFactory(ai())('claude-sonnet-5-5');
    expect(sub).toBeInstanceOf(ClaudeCodeProvider);
    expect(sub.model).toBe('claude-sonnet-5-5');
    const key = providerFactory({ ...ai(), mode: 'apiKey', apiKey: 'k' })('claude-opus-5-5');
    expect(key).toBeInstanceOf(AnthropicProvider);
    const gemini = providerFactory({ ...ai(), mode: 'gemini', geminiApiKey: 'gk' })('gemini-4-hydrogen');
    expect(gemini).toBeInstanceOf(GeminiProvider);
    const mixedGemini = providerFactory({ ...ai(), mode: 'subscription', geminiApiKey: 'gk' })('gemini-4-argon');
    expect(mixedGemini).toBeInstanceOf(GeminiProvider);
    const mixedClaude = providerFactory({ ...ai(), mode: 'gemini', geminiApiKey: 'gk', apiKey: 'ak' })('claude-opus-5-5');
    expect(mixedClaude).toBeInstanceOf(AnthropicProvider);
    const agyCli = providerFactory({ ...ai(), mode: 'antigravity' }, { hasAgy: true })('gemini-4-hydrogen');
    expect(agyCli).toBeInstanceOf(AntigravityCliProvider);
    const agyLm = providerFactory(
      { ...ai(), mode: 'antigravity' },
      { hasAgy: false, requestLm: async () => ({ type: 'lm.reply', id: '1', ok: true, text: 'OK' }) },
    )('gemini-4-hydrogen');
    expect(agyLm).toBeInstanceOf(IpcLmProvider);
    expect(key).toBeInstanceOf(AnthropicProvider);
    expect(key.model).toBe('claude-opus-5-5');
  });
});

describe('probeAi', () => {
  const provider = (complete: LlmProvider['complete']) => (model: string): LlmProvider => ({ name: 'claude-code', model, complete });

  it('gọi 1 lượt bằng model của Agent Trích xuất, không dùng cache, báo model và token', async () => {
    const sent: RunnerMessage[] = [];
    const seen: string[] = [];
    const p = provider(async () => ({ text: 'OK', inputTokens: 40, outputTokens: 2 }));
    await probeAi(ai(), (m) => sent.push(m), (model) => { seen.push(model); return p(model); });
    await probeAi(ai(), (m) => sent.push(m), (model) => { seen.push(model); return p(model); });
    expect(seen).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5']);
    expect(sent[0]).toMatchObject({ type: 'probe', model: 'claude-haiku-5-5', provider: 'claude-code', tokensIn: 40, tokensOut: 2, reply: 'OK' });
  });

  it('AI không dùng được → error kèm việc cần làm', async () => {
    const sent: RunnerMessage[] = [];
    await probeAi(ai(), (m) => sent.push(m), provider(async () => { throw new LlmUnavailableError('Claude Code chưa đăng nhập'); }));
    expect(sent).toEqual([{ type: 'error', message: 'Claude Code chưa đăng nhập' }]);
  });
});
