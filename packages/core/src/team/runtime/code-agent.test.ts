import { describe, expect, it } from 'vitest';
import { claudeCodeAgent, type AgentProcess } from './code-agent';

const result = (o: Record<string, unknown>) =>
  [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-1' }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'đang sửa' }] } }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's-1', result: 'xong\n{"fixed":[],"designIssue":null}', usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 }, ...o }),
  ].join('\n');

function capture(stdout: string, code = 0, stderr = '') {
  const seen: { args: string[]; stdin: string; env: Record<string, string | undefined>; cwd: string }[] = [];
  const run: AgentProcess = async (args, stdin, env, cwd) => {
    seen.push({ args, stdin, env, cwd });
    return { code, stdout, stderr };
  };
  return { seen, run };
}

const base = { cwd: 'D:/du an/khung', prompt: 'Sửa lỗi lint', allow: ['Read', 'Edit', 'Bash(npm run lint:*)'], deny: ['Edit(docs/**)'], timeoutMs: 60_000 };

describe('claudeCodeAgent cho Build Agent: settings khung, tiến độ, hạn mức', () => {
  it('settingSources project,local nạp settings của khung', async () => {
    const c = capture(result({}));
    await claudeCodeAgent({ mode: 'subscription', run: c.run }).run({ ...base, settingSources: 'project,local' });
    const a = c.seen[0]!.args;
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('project,local');
  });

  it('onSession gọi ngay khi có session_id; onProgress nhận token và công cụ từ từng dòng', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 5, output_tokens: 2 }, content: [{ type: 'tool_use', name: 'Edit' }] } }),
      JSON.stringify({ type: 'result', is_error: false, session_id: 's1', result: 'ok', usage: { input_tokens: 5, output_tokens: 2 } }),
    ];
    const run: AgentProcess = async (_a, _s, _e, _c, o) => {
      for (const l of lines) o.onStdoutLine?.(l);
      return { code: 0, stdout: lines.join('\n'), stderr: '' };
    };
    const sessions: string[] = [];
    const progress: unknown[] = [];
    await claudeCodeAgent({ mode: 'subscription', run }).run({ ...base, onSession: (id) => sessions.push(id), onProgress: (p) => progress.push(p) });
    expect(sessions).toEqual(['s1']);
    expect(progress).toEqual([{ tokensIn: 5, tokensOut: 2, tool: 'Edit' }]);
  });

  it('hết hạn mức gói → limitKind plan kèm giờ mở lại; 429 → limitKind rate', async () => {
    const plan = await claudeCodeAgent({ mode: 'subscription', run: capture(result({ is_error: true, result: "You've hit your 5-hour limit · resets 1:40pm" }), 1).run }).run(base);
    expect(plan.limitKind).toBe('plan');
    expect(plan.resumeAt).not.toBeNull();
    const rate = await claudeCodeAgent({ mode: 'subscription', run: capture(result({ is_error: true, result: 'API Error: 429 rate_limit_error' }), 1).run }).run(base);
    expect(rate.limitKind).toBe('rate');
    expect(rate.resumeAt).toBeNull();
  });
});

describe('claudeCodeAgent: lỗi nhỏ sau review', () => {
  it('Agent đã làm việc rồi nhắc ECONNREFUSED của DB trong câu trả lời: không báo nhầm "mất mạng tới Claude"', async () => {
    const out = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } }),
      JSON.stringify({ type: 'result', is_error: true, session_id: 's1', result: 'Test lỗi: connect ECONNREFUSED 127.0.0.1:5432' }),
    ].join('\n');
    const r = await claudeCodeAgent({ mode: 'subscription', run: capture(out, 1).run }).run(base);
    expect(r.unavailable).toBeNull();
  });

  it('529 Overloaded là quá tải tạm thời (rate), không tốn vòng sửa', async () => {
    const r = await claudeCodeAgent({ mode: 'subscription', run: capture(result({ is_error: true, result: 'API Error: 529 {"type":"overloaded_error"}' }), 1).run }).run(base);
    expect(r.limitKind).toBe('rate');
  });

  it('token đọc từ cache tách riêng (ngân sách chỉ tính token thật)', async () => {
    const r = await claudeCodeAgent({ mode: 'subscription', run: capture(result({})).run }).run(base);
    expect(r.cacheReadTokens).toBe(100);
    expect(r.tokensIn).toBe(115);
  });

  it('quy tắc chung qua --append-system-prompt (cả khi resume); contextTokens là ngữ cảnh lượt cuối', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
      JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 3, cache_read_input_tokens: 20_000, output_tokens: 2 }, content: [] } }),
      JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 4, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 40_000, output_tokens: 9 }, content: [] } }),
      JSON.stringify({ type: 'result', is_error: false, session_id: 's1', result: 'ok', usage: { input_tokens: 7, output_tokens: 11 } }),
    ];
    const seen: string[][] = [];
    const run: AgentProcess = async (args, _s, _e, _c, o) => {
      seen.push(args);
      for (const l of lines) o.onStdoutLine?.(l);
      return { code: 0, stdout: lines.join('\n'), stderr: '' };
    };
    const r = await claudeCodeAgent({ mode: 'subscription', run }).run({ ...base, resume: 's0', appendSystemPrompt: 'QUY TẮC CHUNG' });
    expect(seen[0]![seen[0]!.indexOf('--append-system-prompt') + 1]).toBe('QUY TẮC CHUNG');
    expect(seen[0]).toContain('--resume');
    expect(r.contextTokens).toBe(41_004);
  });
});

describe('claudeCodeAgent: Claude Code có công cụ, chạy trong thư mục khung', () => {
  it('đối số: stream-json, acceptEdits, quyền tường minh, không MCP; prompt qua stdin', async () => {
    const c = capture(result({}));
    const agent = claudeCodeAgent({ mode: 'subscription', run: c.run });
    const r = await agent.run({ ...base, model: 'claude-sonnet-5-5' });
    const a = c.seen[0]!.args;
    expect(a.slice(0, 1)).toEqual(['-p']);
    expect(a.join(' ')).toContain('--output-format stream-json --verbose');
    expect(a.join(' ')).toContain('--permission-mode acceptEdits');
    expect(a).toContain('--strict-mcp-config');
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('Read,Edit,Bash(npm run lint:*)');
    expect(a[a.indexOf('--disallowedTools') + 1]).toBe('Edit(docs/**)');
    expect(a[a.indexOf('--model') + 1]).toBe('claude-sonnet-5-5');
    expect(a).not.toContain('--resume');
    // Không nạp settings của khung: hook metrics của khung không chạy trong phiên sửa, quyền chỉ là allow/deny truyền vào.
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('local');
    expect(c.seen[0]!.stdin).toBe('Sửa lỗi lint');
    expect(c.seen[0]!.cwd).toBe('D:/du an/khung');
    expect(r).toEqual({ code: 0, text: 'xong\n{"fixed":[],"designIssue":null}', sessionId: 's-1', tokensIn: 115, tokensOut: 7, cacheReadTokens: 100, contextTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null });
    expect(a).not.toContain('--append-system-prompt');
  });

  it('resume phiên cũ; subscription xóa ANTHROPIC_API_KEY, apiKey thì đặt', async () => {
    const c1 = capture(result({}));
    await claudeCodeAgent({ mode: 'subscription', run: c1.run }).run({ ...base, resume: 's-0' });
    expect(c1.seen[0]!.args[c1.seen[0]!.args.indexOf('--resume') + 1]).toBe('s-0');
    expect(c1.seen[0]!.env.ANTHROPIC_API_KEY).toBeUndefined();
    const c2 = capture(result({}));
    await claudeCodeAgent({ mode: 'apiKey', apiKey: 'sk-test', run: c2.run }).run(base);
    expect(c2.seen[0]!.env.ANTHROPIC_API_KEY).toBe('sk-test');
  });

  it('hết hạn mức gói: limited true', async () => {
    const c = capture(result({ is_error: true, result: "You've hit your 5-hour limit · resets 1:40pm" }), 1);
    expect((await claudeCodeAgent({ mode: 'subscription', run: c.run }).run(base)).limited).toBe(true);
  });

  it('chưa cài CLI, chưa đăng nhập, mất mạng: unavailable có câu hướng dẫn', async () => {
    const missing = await claudeCodeAgent({ mode: 'subscription', run: capture('', 127, 'spawn claude ENOENT').run }).run(base);
    expect(missing.unavailable).toContain('Chưa cài Claude Code CLI');
    const login = await claudeCodeAgent({ mode: 'subscription', run: capture(result({ is_error: true, result: 'Invalid API key · Please run /login' }), 1).run }).run(base);
    expect(login.unavailable).toContain('đăng nhập');
    const net = await claudeCodeAgent({ mode: 'subscription', run: capture('', 1, "API Error: Can't reach the API server (ENOTFOUND)").run }).run(base);
    expect(net.unavailable).toContain('mạng');
    expect((await claudeCodeAgent({ mode: 'subscription', run: capture(result({})).run }).run(base)).unavailable).toBeNull();
  });

  it('không có dòng result (CLI lỗi): text là stderr, sessionId null', async () => {
    const c = capture('', 127, 'spawn claude ENOENT');
    expect(await claudeCodeAgent({ mode: 'subscription', run: c.run }).run(base)).toMatchObject({ code: 127, text: 'spawn claude ENOENT', sessionId: null, tokensIn: 0 });
  });
});
