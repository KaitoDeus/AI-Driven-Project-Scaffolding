import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LlmUnavailableError, type LlmProvider } from '@aipso/llm';
import { afterEach, describe, expect, it } from 'vitest';
import { antigravityCodeAgent, llmCodeAgent } from './antigravity-code-agent';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('antigravityCodeAgent', () => {
  it('truyền model, conversation resume, stream-json event (agy 1.5+) và báo tiến độ tool', async () => {
    const seenArgs: string[][] = [];
    const sessions: string[] = [];
    const progress: (string | null)[] = [];
    const agent = antigravityCodeAgent({
      bin: 'agy',
      defaultModel: 'gemini-4-hydrogen',
      run: async (args, _stdin, _env, _cwd, o) => {
        seenArgs.push(args);
        const lines = [
          JSON.stringify({ event: 'init', conversation_id: 's-agy-1' }),
          JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', tool_name: 'run_command' } }),
          JSON.stringify({
            event: 'result',
            result: {
              conversation_id: 's-agy-1',
              status: 'SUCCESS',
              response: '{"done":true,"assumptions":[],"needShared":[]}',
              usage: { input_tokens: 40, output_tokens: 15, cache_read_tokens: 10 },
            },
          }),
        ];
        for (const l of lines) o.onStdoutLine?.(l);
        return { code: 0, stdout: lines.join('\n'), stderr: '' };
      },
    });
    const res = await agent.run({
      cwd: process.cwd(),
      prompt: 'Fix tests',
      allow: ['Read', 'Bash(npm test)'],
      deny: ['Bash(rm *)'],
      resume: 's-old',
      timeoutMs: 10_000,
      onSession: (id) => sessions.push(id),
      onProgress: (p) => progress.push(p.tool),
    });
    expect(seenArgs[0]).toContain('--dangerously-skip-permissions');
    expect(seenArgs[0]).toContain('--disable-slash-commands');
    expect(seenArgs[0]).toContain('--conversation');
    expect(seenArgs[0]).toContain('s-old');
    expect(sessions).toContain('s-agy-1');
    expect(progress).toContain('run_command');
    expect(res.code).toBe(0);
    expect(res.sessionId).toBe('s-agy-1');
    expect(res.tokensIn).toBe(50);
    expect(res.cacheReadTokens).toBe(10);
  });

  it('phân loại lỗi ENOENT/chưa đăng nhập/429', async () => {
    const noBin = antigravityCodeAgent({ bin: 'agy', run: async () => ({ code: 127, stdout: '', stderr: 'ENOENT' }) });
    const r1 = await noBin.run({ cwd: process.cwd(), prompt: 'x', allow: [], deny: [], timeoutMs: 1000 });
    expect(r1.unavailable).toMatch(/Antigravity CLI/);

    const rl = antigravityCodeAgent({ bin: 'agy', run: async () => ({ code: 1, stdout: '', stderr: '429 RESOURCE_EXHAUSTED' }) });
    const r2 = await rl.run({ cwd: process.cwd(), prompt: 'x', allow: [], deny: [], timeoutMs: 1000 });
    expect(r2.limited).toBe(true);
    expect(r2.limitKind).toBe('rate');
  });
});

describe('llmCodeAgent (dự phòng vscode.lm)', () => {
  it('chạy vòng công cụ edit_file an toàn qua runTool rồi trả kết luận', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aipso-lm-agent-'));
    tmpDirs.push(dir);
    writeFileSync(join(dir, 'hello.txt'), 'world', 'utf8');

    let turn = 0;
    const provider: LlmProvider = {
      name: 'vscode-lm',
      model: 'gemini-4-hydrogen',
      complete: async () => {
        turn++;
        if (turn === 1) {
          return { text: JSON.stringify({ tool: 'edit_file', args: { path: 'hello.txt', oldText: 'world', newText: 'antigravity' } }), inputTokens: 10, outputTokens: 5 };
        }
        return { text: '{"done":true,"assumptions":[],"needShared":[]}', inputTokens: 20, outputTokens: 8 };
      },
    };
    const agent = llmCodeAgent({ providerFor: () => provider });
    const res = await agent.run({ cwd: dir, prompt: 'Sửa hello.txt', allow: ['Read', 'Edit'], deny: [], timeoutMs: 10_000 });
    expect(res.code).toBe(0);
    expect(readFileSync(join(dir, 'hello.txt'), 'utf8')).toBe('antigravity');
    expect(res.tokensIn).toBe(30);
    expect(res.tokensOut).toBe(13);
  });

  it('chuyển LlmUnavailableError thành unavailable', async () => {
    const provider: LlmProvider = {
      name: 'vscode-lm',
      model: 'gemini-4-hydrogen',
      complete: async () => { throw new LlmUnavailableError('Chưa mở vscode.lm'); },
    };
    const agent = llmCodeAgent({ providerFor: () => provider });
    const res = await agent.run({ cwd: process.cwd(), prompt: 'x', allow: [], deny: [], timeoutMs: 1000 });
    expect(res.unavailable).toBe('Chưa mở vscode.lm');
  });
});
