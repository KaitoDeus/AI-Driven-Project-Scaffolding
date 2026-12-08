import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AntigravityCliProvider, hasAgyCli, parseAgyOutput, resolveAgyBin } from './antigravity';
import { LlmRateLimitError, LlmUnavailableError } from './errors';
import { createProvider } from './index';

describe('resolveAgyBin / hasAgyCli', () => {
  it('tìm thấy agy.exe trong %LOCALAPPDATA%/agy/bin trên Windows dù chưa vào PATH', () => {
    const winExe = 'C:\\Users\\kaito\\AppData\\Local\\agy\\bin\\agy.exe';
    const found = resolveAgyBin(undefined, {
      platform: 'win32',
      env: { LOCALAPPDATA: 'C:\\Users\\kaito\\AppData\\Local', PATH: 'C:\\Windows\\System32' },
      exists: (p) => p === winExe,
    });
    expect(found).toBe(winExe);
    expect(
      hasAgyCli(undefined, {
        platform: 'win32',
        env: { LOCALAPPDATA: 'C:\\Users\\kaito\\AppData\\Local', PATH: 'C:\\Windows\\System32' },
        exists: () => false,
      }),
    ).toBe(false);
  });
});

describe('AntigravityCliProvider', () => {
  it('prompt ngắn dùng -p và --output-format json (không bật --mode plan); đọc đúng response và usage', async () => {
    const calls: { args: string[]; stdin: string }[] = [];
    const p = new AntigravityCliProvider({
      bin: 'agy',
      model: 'gemini-4-hydrogen',
      run: async (args, stdin) => {
        calls.push({ args, stdin });
        return {
          code: 0,
          stderr: '',
          stdout: JSON.stringify({
            conversation_id: 'c1',
            status: 'SUCCESS',
            response: 'OK',
            usage: { input_tokens: 100, output_tokens: 12, thinking_tokens: 8, cache_read_tokens: 5 },
          }),
        };
      },
    });
    const res = await p.complete({ system: 'SYS', user: 'HI', maxTokens: 1024 });
    expect(p.name).toBe('antigravity');
    expect(calls[0]?.args).toContain('-p');
    expect(calls[0]?.args).toContain('--output-format');
    expect(calls[0]?.args).toContain('json');
    expect(calls[0]?.args).toContain('--disable-slash-commands');
    expect(calls[0]?.args).not.toContain('plan');
    expect(calls[0]?.args).toContain('gemini-4-hydrogen');
    expect(res).toEqual({ text: 'OK', inputTokens: 105, outputTokens: 20, truncated: false });
  });

  it('prompt dài hoặc có ảnh ghi ra prompt.txt + image-*.png trong thư mục tạm cô lập và đọc stream-json agy 1.5+', async () => {
    let seenPromptFile = '';
    let seenImgExists = false;
    const calls: string[][] = [];
    const p = new AntigravityCliProvider({
      bin: 'agy',
      model: 'gemini-4-neon',
      run: async (args, _stdin, _env, cwd) => {
        calls.push(args);
        seenPromptFile = readFileSync(join(cwd, 'prompt.txt'), 'utf8');
        seenImgExists = existsSync(join(cwd, 'image-1.png'));
        return {
          code: 0,
          stderr: '',
          stdout: [
            JSON.stringify({ event: 'init', conversation_id: 's1' }),
            JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: '{"ok":true}' } }),
            JSON.stringify({
              event: 'result',
              result: { conversation_id: 's1', status: 'SUCCESS', response: '{"ok":true}', usage: { input_tokens: 50, output_tokens: 10 } },
            }),
          ].join('\n'),
        };
      },
    });
    const res = await p.complete({
      system: 'SYS',
      user: 'kiem-tra-anh',
      images: [{ mediaType: 'image/png', base64: 'AQID' }],
      maxTokens: 1024,
    });
    expect(calls[0]).toContain('--dangerously-skip-permissions');
    expect(seenPromptFile).toContain('kiem-tra-anh');
    expect(seenImgExists).toBe(true);
    expect(res).toEqual({ text: '{"ok":true}', inputTokens: 50, outputTokens: 10, truncated: false });
  });

  it('phân loại lỗi: 127/auth -> LlmUnavailableError; 429 -> LlmRateLimitError', async () => {
    const missing = new AntigravityCliProvider({ bin: 'agy', run: async () => ({ code: 127, stdout: '', stderr: 'ENOENT' }) });
    await expect(missing.complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const auth = new AntigravityCliProvider({ bin: 'agy', run: async () => ({ code: 1, stdout: '', stderr: 'Authentication required' }) });
    await expect(auth.complete({ system: 's', user: 'u', maxTokens: 10 })).rejects.toBeInstanceOf(LlmUnavailableError);

    const rate = new AntigravityCliProvider({ bin: 'agy', run: async () => ({ code: 1, stdout: '', stderr: '429 RESOURCE_EXHAUSTED retry in 7s' }) });
    const e = await rate.complete({ system: 's', user: 'u', maxTokens: 10 }).catch((x) => x);
    expect(e).toBeInstanceOf(LlmRateLimitError);
    expect((e as LlmRateLimitError).retryAfterMs).toBe(7000);
  });

  it('parseAgyOutput đọc step_update text_delta và createProvider("antigravity") hoạt động', () => {
    const out = parseAgyOutput([
      JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'A' } }),
      JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'B' } }),
    ].join('\n'));
    expect(out?.text).toBe('AB');
    expect(createProvider({ provider: 'antigravity', model: 'gemini-4-hydrogen' }).name).toBe('antigravity');
  });
});
