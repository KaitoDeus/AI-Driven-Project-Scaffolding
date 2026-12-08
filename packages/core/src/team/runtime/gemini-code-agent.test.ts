import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LlmRateLimitError, LlmUnavailableError, type GeminiTurnRequest, type GeminiTurnResponse } from '@aipso/llm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { geminiCodeAgent, isToolAllowed } from './gemini-code-agent';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'NGUYỄN gemini-agent '));
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  writeFileSync(join(dir, 'src/main.ts'), 'const x = 1;\nexport default x;\n', 'utf8');
  writeFileSync(join(dir, 'docs/API.md'), '# API\n', 'utf8');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('isToolAllowed', () => {
  it('áp dụng deny trước allow, kiểm tra cả Write dưới quy tắc Edit, và kiểm tra prefix Bash(:*)', () => {
    const allow = ['Read', 'Edit', 'Glob', 'Grep', 'Bash(npm run lint:*)', 'Bash(npm test:*)'];
    const deny = ['Edit(docs/**)', 'Bash(npm install:*)'];
    expect(isToolAllowed('Edit', 'src/main.ts', allow, deny)).toEqual({ ok: true });
    expect(isToolAllowed('Edit', 'docs/API.md', allow, deny).ok).toBe(false);
    expect(isToolAllowed('Write', 'docs/NEW.md', allow, deny).ok).toBe(false);
    expect(isToolAllowed('Bash', 'npm run lint -- --fix', allow, deny)).toEqual({ ok: true });
    expect(isToolAllowed('Bash', 'npm install foo', allow, deny).ok).toBe(false);
    expect(isToolAllowed('Bash', 'rm -rf .', allow, deny).ok).toBe(false);
  });
});

describe('geminiCodeAgent (Interactions API)', () => {
  it('chạy vòng lặp Interactions Read/Edit/Glob/Bash với previous_interaction_id, progress và session', async () => {
    const turns: GeminiTurnRequest[] = [];
    const responses: GeminiTurnResponse[] = [
      {
        id: 'int-1',
        status: 'requires_action',
        text: '',
        functionCalls: [{ id: '1', name: 'glob_files', args: { pattern: 'src/**/*.ts' } }],
        inputTokens: 10,
        outputTokens: 5,
        truncated: false,
      },
      {
        id: 'int-2',
        status: 'requires_action',
        text: '',
        functionCalls: [
          { id: '2', name: 'edit_file', args: { path: 'src/main.ts', oldText: 'const x = 1;', newText: 'const x = 2;' } },
          { id: '3', name: 'run_bash', args: { command: 'npm run lint' } },
        ],
        inputTokens: 20,
        outputTokens: 8,
        truncated: false,
      },
      {
        id: 'int-3',
        status: 'completed',
        text: 'Xong\n{"fixed":["src/main.ts"],"designIssue":null}',
        functionCalls: [],
        inputTokens: 30,
        outputTokens: 12,
        truncated: false,
      },
    ];

    const execCalls: string[] = [];
    const sessions: string[] = [];
    const progress: Array<{ tokensIn: number; tokensOut: number; tool: string | null }> = [];
    let idx = 0;

    const agent = geminiCodeAgent({
      apiKey: 'gk-test',
      defaultModel: 'gemini-3.8-flash',
      turn: async (req) => {
        turns.push(req);
        return responses[idx++]!;
      },
      exec: async (cmd) => {
        execCalls.push(cmd);
        return { code: 0, stdout: 'lint ok', stderr: '' };
      },
    });

    const res = await agent.run({
      cwd: dir,
      prompt: 'Sửa src/main.ts',
      appendSystemPrompt: 'EXTRA_BUILD_RULE',
      allow: ['Read', 'Glob', 'Grep', 'Edit', 'Bash(npm run lint:*)'],
      deny: ['Edit(docs/**)'],
      timeoutMs: 10_000,
      onSession: (id) => sessions.push(id),
      onProgress: (p) => progress.push(p),
    });

    expect(res.code).toBe(0);
    expect(res.tokensIn).toBe(60);
    expect(res.tokensOut).toBe(25);
    expect(res.sessionId).toBe('int-3');
    expect(sessions).toEqual(['int-1', 'int-2', 'int-3']);
    expect(turns[0]?.previousInteractionId).toBeUndefined();
    expect(turns[0]?.system).toContain('EXTRA_BUILD_RULE');
    expect(turns[1]?.previousInteractionId).toBe('int-1');
    expect(turns[2]?.previousInteractionId).toBe('int-2');
    expect(readFileSync(join(dir, 'src/main.ts'), 'utf8')).toContain('const x = 2;');
    expect(execCalls).toEqual(['npm run lint']);
    expect(progress.map((p) => p.tool)).toEqual(['glob_files', 'edit_file', 'run_bash', null]);
  });

  it('chặn path thoát ra ngoài cwd, chặn file thuộc deny và chặn nối chuỗi shell', async () => {
    const toolOutputs: unknown[] = [];
    let step = 0;
    const agent = geminiCodeAgent({
      apiKey: 'gk-test',
      turn: async (req) => {
        if (step === 0) {
          step++;
          return {
            id: 'int-guard-1',
            status: 'requires_action',
            text: '',
            functionCalls: [
              { id: '1', name: 'read_file', args: { path: '../outside.txt' } },
              { id: '2', name: 'write_file', args: { path: 'docs/API.md', content: 'hack' } },
              { id: '3', name: 'run_bash', args: { command: 'npm run lint && whoami' } },
            ],
            inputTokens: 5,
            outputTokens: 5,
            truncated: false,
          };
        }
        toolOutputs.push(req.input);
        return { id: 'int-guard-2', status: 'completed', text: 'Đã dừng', functionCalls: [], inputTokens: 5, outputTokens: 2, truncated: false };
      },
    });

    const r = await agent.run({
      cwd: dir,
      prompt: 'test guard',
      allow: ['Read', 'Edit', 'Bash(npm run lint:*)'],
      deny: ['Edit(docs/**)'],
      timeoutMs: 10_000,
    });
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, 'docs/API.md'), 'utf8')).toBe('# API\n');
    const serialized = JSON.stringify(toolOutputs);
    expect(serialized).toContain('vượt ra ngoài');
    expect(serialized).toContain('deny');
    expect(serialized).toContain('Không cho phép nối nhiều lệnh');
  });

  it('hỗ trợ resume bằng previous_interaction_id và ánh xạ lỗi 429 / unavailable / abort', async () => {
    let n = 0;
    const agent = geminiCodeAgent({
      apiKey: 'gk-test',
      turn: async (req) => {
        n++;
        if (n === 1) return { id: 'int-a', status: 'completed', text: 'Lần 1', functionCalls: [], inputTokens: 1, outputTokens: 1, truncated: false };
        if (n === 2) {
          expect(req.previousInteractionId).toBe('int-a');
          return { id: 'int-b', status: 'completed', text: 'Lần 2', functionCalls: [], inputTokens: 2, outputTokens: 2, truncated: false };
        }
        if (n === 3) throw new LlmRateLimitError('429', 1000);
        throw new LlmUnavailableError('Gemini API key sai');
      },
    });

    const first = await agent.run({ cwd: dir, prompt: 'bước 1', allow: ['Read'], deny: [], timeoutMs: 5000 });
    expect(first.sessionId).toBe('int-a');
    const resumed = await agent.run({ cwd: dir, prompt: 'bước 2', resume: first.sessionId!, allow: ['Read'], deny: [], timeoutMs: 5000 });
    expect(resumed.text).toBe('Lần 2');
    expect(resumed.sessionId).toBe('int-b');

    const rate = await agent.run({ cwd: dir, prompt: '429', allow: ['Read'], deny: [], timeoutMs: 5000 });
    expect(rate).toMatchObject({ limited: true, limitKind: 'rate', unavailable: null });

    const unavail = await agent.run({ cwd: dir, prompt: '401', allow: ['Read'], deny: [], timeoutMs: 5000 });
    expect(unavail).toMatchObject({ unavailable: 'Gemini API key sai', limited: false });

    const ac = new AbortController();
    ac.abort();
    const aborted = await agent.run({ cwd: dir, prompt: 'abort', allow: ['Read'], deny: [], timeoutMs: 5000, signal: ac.signal });
    expect(aborted.code).toBe(124);
  });
});
