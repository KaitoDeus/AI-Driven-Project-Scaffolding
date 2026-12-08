import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AGY_INSTALL_CMD,
  classifyAgyError,
  extractJson,
  LlmRateLimitError,
  LlmUnavailableError,
  parseAgyOutput,
  resolveAgyBin,
  type LlmProvider,
} from '@aipso/llm';
import { spawnProcess, type AgentProcess, type CodeAgent, type CodeAgentResult, type CodeAgentRun } from './code-agent';
import { defaultExec, runTool, type GeminiCodeAgentOptions } from './gemini-code-agent';

interface AgyUsage {
  input_tokens?: number;
  prompt_tokens?: number;
  output_tokens?: number;
  completion_tokens?: number;
  completion_data?: number;
  thinking_tokens?: number;
  cache_read_tokens?: number;
}

interface AgyResultObj {
  conversation_id?: string;
  session_id?: string;
  status?: string;
  is_error?: boolean;
  response?: string;
  output_text?: string;
  error?: string;
  usage?: AgyUsage;
}

interface AgyStreamLine {
  type?: string;
  event?: string;
  session_id?: string;
  conversation_id?: string;
  tool_name?: string;
  name?: string;
  result?: AgyResultObj;
  usage?: AgyUsage;
  step_update?: {
    step_type?: string;
    tool_name?: string;
    tool_info?: { name?: string };
    usage?: AgyUsage;
  };
}

function withRuleNote(r: CodeAgentRun, includeAppendSystem = false): string {
  const rules = [
    r.allow.length ? `Công cụ cho phép: ${r.allow.join(', ')}.` : '',
    r.deny.length ? `Cấm tuyệt đối: ${r.deny.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  const parts = [includeAppendSystem ? r.appendSystemPrompt : '', r.prompt, rules ? `[Quy tắc công cụ AIPSO]\n${rules}` : ''].filter(Boolean);
  return parts.join('\n\n');
}

/**
 * CodeAgent chạy qua Antigravity CLI (`agy`) trong thư mục khung/worktree cho bước G3 (`fix`) và Build (`build`).
 * Lưu ý: quyền file/vùng sở hữu vẫn được AIPSO kiểm lại bằng git diff guard sau mỗi lượt.
 */
export function antigravityCodeAgent(o: { defaultModel?: string; bin?: string; apiKey?: string; run?: AgentProcess } = {}): CodeAgent {
  return {
    async run(r: CodeAgentRun): Promise<CodeAgentResult> {
      const bin = o.run ? (o.bin ?? 'agy') : resolveAgyBin(o.bin);
      if (!bin) {
        return {
          code: 127,
          text: '',
          sessionId: null,
          tokensIn: 0,
          tokensOut: 0,
          cacheReadTokens: 0,
          limited: false,
          limitKind: null,
          resumeAt: null,
          unavailable: `Chưa cài Antigravity CLI (agy). Chạy: ${AGY_INSTALL_CMD} — sau đó gõ "agy" để đăng nhập.`,
        };
      }
      const run = o.run ?? spawnProcess(bin);
      const model = r.model || o.defaultModel || 'gemini-4-hydrogen';
      const prompt = withRuleNote(r, true);
      const longPrompt = prompt.length > 16_000;
      const promptDir = longPrompt ? mkdtempSync(join(tmpdir(), 'aipso-agy-prompt-')) : null;
      const promptPath = promptDir ? join(promptDir, 'task.md') : null;
      if (promptPath) writeFileSync(promptPath, prompt, 'utf8');

      try {
        const args = [
          '--output-format', 'stream-json',
          '--dangerously-skip-permissions',
          '--disable-slash-commands',
          ...(model ? ['--model', model] : []),
          ...(r.resume ? ['--conversation', r.resume] : []),
          ...(promptDir && promptPath
            ? ['--add-dir', promptDir, '-p', `Đọc file ${promptPath} bằng view_file và thực hiện đầy đủ các chỉ dẫn trong đó trong thư mục dự án hiện tại.`]
            : ['-p', prompt]),
        ];
        const env: Record<string, string | undefined> = { ...process.env, CI: '1', ...(o.apiKey ? { GEMINI_API_KEY: o.apiKey } : {}) };
        for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];

        let session: string | null = r.resume || null;
        const onStdoutLine = (line: string) => {
          let j: AgyStreamLine;
          try {
            j = JSON.parse(line) as AgyStreamLine;
          } catch {
            return;
          }
          const sid = j.conversation_id ?? j.session_id ?? j.result?.conversation_id ?? j.result?.session_id;
          if (sid && sid !== session) {
            session = sid;
            r.onSession?.(session);
          }
          if (j.event === 'step_update' && j.step_update) {
            const su = j.step_update;
            if (su.step_type === 'tool') {
              r.onProgress?.({ tokensIn: 0, tokensOut: 0, tool: su.tool_name ?? su.tool_info?.name ?? null });
            } else if (su.step_type === 'agent_response' && su.usage) {
              const u = su.usage;
              r.onProgress?.({
                tokensIn: (u.input_tokens ?? u.prompt_tokens ?? 0) + (u.cache_read_tokens ?? 0),
                tokensOut: (u.output_tokens ?? u.completion_tokens ?? u.completion_data ?? 0) + (u.thinking_tokens ?? 0),
                tool: null,
              });
            }
          } else if (j.type === 'tool_use') {
            r.onProgress?.({ tokensIn: 0, tokensOut: 0, tool: j.tool_name ?? j.name ?? null });
          } else if (j.type === 'result' && j.usage) {
            const u = j.usage;
            r.onProgress?.({
              tokensIn: (u.input_tokens ?? u.prompt_tokens ?? 0) + (u.cache_read_tokens ?? 0),
              tokensOut: (u.output_tokens ?? u.completion_tokens ?? u.completion_data ?? 0) + (u.thinking_tokens ?? 0),
              tool: null,
            });
          }
        };

        const out = await run(args, '', env, r.cwd, { timeoutMs: r.timeoutMs, signal: r.signal, onStdoutLine });
        const parsed = parseAgyOutput(out.stdout);
        const resultLine = out.stdout
          .split('\n')
          .map((l) => { try { return JSON.parse(l) as AgyStreamLine; } catch { return null; } })
          .map((x) => (x?.event === 'result' && x.result ? x.result : x?.type === 'result' ? (x as unknown as AgyResultObj) : null))
          .filter((x): x is AgyResultObj => x !== null)
          .pop();
        const text = parsed?.text || out.stderr.trim();
        const all = `${text}\n${out.stderr}`;

        if (out.code === 127 || /ENOENT/i.test(out.stderr)) {
          return {
            code: out.code,
            text: '',
            sessionId: session,
            tokensIn: 0,
            tokensOut: 0,
            cacheReadTokens: 0,
            limited: false,
            limitKind: null,
            resumeAt: null,
            unavailable: `Không tìm thấy Antigravity CLI (agy). Cài bằng: ${AGY_INSTALL_CMD}`,
          };
        }

        let unavailable: string | null = null;
        let limited = false;
        let limitKind: CodeAgentResult['limitKind'] = null;
        let resumeAt: string | null = null;
        if (out.code !== 0 || parsed?.errorText) {
          const classified = classifyAgyError(parsed?.errorText || all, model);
          if (classified instanceof LlmRateLimitError) {
            limited = true;
            limitKind = 'rate';
          } else if (classified instanceof LlmUnavailableError) {
            unavailable = classified.message;
            if (classified.resumeAt) {
              limited = true;
              limitKind = 'plan';
              resumeAt = classified.resumeAt.toISOString();
            }
          }
        }

        const u = resultLine?.usage;
        return {
          code: out.code,
          text,
          sessionId: resultLine?.conversation_id ?? resultLine?.session_id ?? session,
          tokensIn: parsed?.inputTokens ?? 0,
          tokensOut: parsed?.outputTokens ?? 0,
          cacheReadTokens: u?.cache_read_tokens ?? 0,
          limited,
          limitKind,
          resumeAt,
          unavailable,
        };
      } finally {
        if (promptDir) rmSync(promptDir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * CodeAgent bọc qua bất kỳ LlmProvider văn bản nào (dùng khi Editor cung cấp `vscode.lm` mà máy chưa cài `agy` CLI).
 * Vòng lặp dùng giao thức JSON gọi công cụ an toàn qua `runTool` (sandbox `cwd`, kiểm allow/deny).
 */
export function llmCodeAgent(o: {
  providerFor: (model: string) => LlmProvider;
  defaultModel?: string;
  maxTurns?: number;
  exec?: NonNullable<GeminiCodeAgentOptions['exec']>;
}): CodeAgent {
  const execFn = o.exec ?? defaultExec;
  const maxTurns = o.maxTurns ?? 30;

  return {
    async run(r: CodeAgentRun): Promise<CodeAgentResult> {
      const model = r.model || o.defaultModel || 'gemini-4-hydrogen';
      const provider = o.providerFor(model);
      const ac = new AbortController();
      if (r.signal?.aborted) ac.abort();
      const timer = setTimeout(() => ac.abort(), r.timeoutMs);
      const onOuter = () => ac.abort();
      r.signal?.addEventListener('abort', onOuter, { once: true });

      const system = [
        `Bạn là coding agent làm việc trong thư mục: ${r.cwd}.`,
        'Khi cần thao tác code, CHỈ trả về DUY NHẤT 1 JSON object theo mẫu: {"tool":"read_file|edit_file|write_file|glob_files|grep_files|run_bash","args":{...}}.',
        'Tham số: read_file{path,startLine?,endLine?}, edit_file{path,oldText,newText}, write_file{path,content}, glob_files{pattern}, grep_files{pattern,path?}, run_bash{command}.',
        'Khi đã hoàn thành tất cả yêu cầu, trả lời đúng kết luận cuối cùng được yêu cầu (KHÔNG có khóa "tool").',
        ...(r.appendSystemPrompt ? [r.appendSystemPrompt] : []),
      ].join('\n');

      let tokensIn = 0;
      let tokensOut = 0;
      const history: string[] = [withRuleNote(r, false)];

      try {
        for (let turn = 0; turn < maxTurns; turn++) {
          if (ac.signal.aborted) {
            return { code: 124, text: 'Phiên Editor LM đã bị hủy hoặc quá thời gian.', sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
          }
          const res = await provider.complete({
            system,
            user: history.join('\n\n'),
            maxTokens: 16_000,
          });
          tokensIn += res.inputTokens;
          tokensOut += res.outputTokens;

          let parsed: { tool?: unknown; args?: unknown } | null = null;
          try {
            const obj = extractJson(res.text);
            if (obj && typeof obj === 'object' && 'tool' in obj) parsed = obj as { tool?: unknown; args?: unknown };
          } catch { /* câu trả lời cuối dạng văn bản hoặc JSON không chứa "tool" */ }

          if (!parsed || typeof parsed.tool !== 'string') {
            r.onProgress?.({ tokensIn, tokensOut, tool: null });
            return { code: 0, text: res.text, sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
          }

          const toolName = parsed.tool;
          const toolArgs = parsed.args && typeof parsed.args === 'object' ? (parsed.args as Record<string, unknown>) : {};
          r.onProgress?.({ tokensIn, tokensOut, tool: toolName });
          const out = await runTool(toolName, toolArgs, r, execFn);
          history.push(`Assistant tool call ${toolName}: ${JSON.stringify(toolArgs)}\nTool result: ${JSON.stringify(out)}`);
        }
        return { code: 1, text: `Editor LM vượt quá số lượt công cụ tối đa (${maxTurns}).`, sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
      } catch (err) {
        if (ac.signal.aborted) {
          return { code: 124, text: 'Phiên Editor LM đã bị hủy hoặc quá thời gian.', sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
        }
        if (err instanceof LlmRateLimitError) {
          return { code: 1, text: err.message, sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: true, limitKind: 'rate', resumeAt: null, unavailable: null };
        }
        if (err instanceof LlmUnavailableError) {
          return { code: 1, text: '', sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: err.message };
        }
        return { code: 1, text: err instanceof Error ? err.message : String(err), sessionId: null, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
      } finally {
        clearTimeout(timer);
        r.signal?.removeEventListener('abort', onOuter);
      }
    },
  };
}
