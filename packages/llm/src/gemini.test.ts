import { ApiError, type GoogleGenAIInteraction, type Interactions } from '@google/genai';
import { describe, expect, it } from 'vitest';
import { LlmRateLimitError, LlmUnavailableError } from './errors';
import { GeminiProvider, generateGeminiTurn, toFunctionResultSteps, type GeminiClientLike } from './gemini';
import { createProvider } from './index';

type CreateParams = Interactions.CreateModelInteractionParamsNonStreaming;

function fakeClient(fn: (p: CreateParams) => Promise<Partial<GoogleGenAIInteraction>>): { calls: CreateParams[]; client: GeminiClientLike } {
  const calls: CreateParams[] = [];
  return {
    calls,
    client: {
      interactions: {
        create: async (p) => {
          calls.push(p);
          return { id: 'int-1', created: '2026-12-08T00:00:00Z', status: 'completed', updated: '2026-12-08T00:00:00Z', ...(await fn(p)) } as GoogleGenAIInteraction;
        },
      },
    },
  };
}

describe('GeminiProvider (Interactions API)', () => {
  it('gửi system_instruction, generation_config.max_output_tokens, văn bản và ảnh; đọc đúng steps và usage', async () => {
    const f = fakeClient(async () => ({
      status: 'completed',
      steps: [
        { type: 'thought', signature: 'sig-1', summary: [{ type: 'text', text: 'suy nghĩ nội bộ' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'OK' }] },
      ],
      output_text: 'OK',
      usage: { total_input_tokens: 120, total_output_tokens: 10, total_thought_tokens: 25, total_tokens: 155 },
    }));
    const p = new GeminiProvider('gemini-3.8-flash', 'gk-test', f.client);
    const r = await p.complete({
      system: 'sys prompt',
      user: 'user prompt',
      maxTokens: 2048,
      images: [{ mediaType: 'image/png', base64: 'AAA=' }],
    });
    expect(p.name).toBe('gemini');
    expect(r).toEqual({ text: 'OK', inputTokens: 120, outputTokens: 35 });
    expect(f.calls[0]?.model).toBe('gemini-3.8-flash');
    expect(f.calls[0]?.system_instruction).toBe('sys prompt');
    expect(f.calls[0]?.generation_config?.max_output_tokens).toBe(2048);
    expect(f.calls[0]?.store).toBe(false);
    expect(f.calls[0]?.input).toEqual([
      { type: 'text', text: 'user prompt' },
      { type: 'image', data: 'AAA=', mime_type: 'image/png' },
    ]);
  });

  it('đánh dấu truncated khi status là incomplete', async () => {
    const f = fakeClient(async () => ({
      status: 'incomplete',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"cut":' }] }],
      usage: { total_input_tokens: 10, total_output_tokens: 5 },
    }));
    const r = await new GeminiProvider('gemini-4-hydrogen', 'gk', f.client).complete({ system: 's', user: 'u', maxTokens: 5 });
    expect(r.truncated).toBe(true);
    expect(r.text).toBe('{"cut":');
  });

  it('phân loại lỗi: 429 -> LlmRateLimitError; 400 key/404/safety/failed/mạng -> LlmUnavailableError; thiếu key -> LlmUnavailableError', async () => {
    await expect(new GeminiProvider('gemini-3.8-flash', '').complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const rate = fakeClient(async () => {
      throw new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED retry in 12s' });
    });
    const rlErr = await new GeminiProvider('gemini-3.8-flash', 'gk', rate.client).complete({ system: 's', user: 'u', maxTokens: 10 }).catch((e) => e);
    expect(rlErr).toBeInstanceOf(LlmRateLimitError);
    expect((rlErr as LlmRateLimitError).retryAfterMs).toBe(12_000);

    const zeroQuota = fakeClient(async () => {
      throw new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED: Quota exceeded for metric: free_tier, limit: 0' });
    });
    await expect(new GeminiProvider('gemini-4-neon', 'gk', zeroQuota.client).complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toThrow(/limit: 0/);

    const rpdQuota = fakeClient(async () => {
      throw new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel exceeded' });
    });
    await expect(new GeminiProvider('gemini-3.8-flash', 'gk', rpdQuota.client).complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toThrow(/RPD/);

    const badKey = fakeClient(async () => {
      throw new ApiError({ status: 400, message: 'API key not valid. Please pass a valid API key.' });
    });
    await expect(new GeminiProvider('gemini-3.8-flash', 'gk', badKey.client).complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const notFound = fakeClient(async () => {
      throw new ApiError({ status: 404, message: 'Model not found' });
    });
    await expect(new GeminiProvider('gemini-4-carbon', 'gk', notFound.client).complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const failedSafety = fakeClient(async () => ({
      status: 'failed',
      steps: [{ type: 'model_output', error: { code: 400, message: 'SAFETY block' } }],
    }));
    await expect(new GeminiProvider('gemini-3.8-flash', 'gk', failedSafety.client).complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const net = fakeClient(async () => {
      throw new Error('Connection error: fetch failed');
    });
    await expect(new GeminiProvider('gemini-3.8-flash', 'gk', net.client).complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it('createProvider("gemini") bắt buộc GEMINI_API_KEY và LLM_MODEL', () => {
    expect(() => createProvider({ provider: 'gemini' })).toThrow(/LLM_MODEL/);
    expect(() => createProvider({ provider: 'gemini', model: 'gemini-3.8-flash' })).toThrow(/GEMINI_API_KEY/);
    const p = createProvider({ provider: 'gemini', model: 'gemini-3.8-flash', geminiKey: 'gk-test' });
    expect(p.name).toBe('gemini');
    expect(p.model).toBe('gemini-3.8-flash');
  });

  it('generateGeminiTurn hỗ trợ previous_interaction_id, function_call step và toFunctionResultSteps', async () => {
    const f = fakeClient(async () => ({
      id: 'int-turn-2',
      status: 'requires_action',
      steps: [{ type: 'function_call', id: 'c1', name: 'read_file', arguments: { path: 'a.ts' } }],
      usage: { total_input_tokens: 50, total_output_tokens: 15 },
    }));
    const r = await generateGeminiTurn({
      apiKey: 'gk',
      model: 'gemini-3.8-flash',
      system: 'sys',
      previousInteractionId: 'int-turn-1',
      input: toFunctionResultSteps([{ id: 'c1', name: 'read_file', response: { output: 'ok' } }]),
      tools: [{ name: 'read_file', description: 'Đọc file', parameters: { type: 'object' } }],
      client: f.client,
    });
    expect(r.id).toBe('int-turn-2');
    expect(r.functionCalls).toEqual([{ id: 'c1', name: 'read_file', args: { path: 'a.ts' } }]);
    expect(f.calls[0]?.previous_interaction_id).toBe('int-turn-1');
    expect(f.calls[0]?.store).toBe(true);
  });
});
