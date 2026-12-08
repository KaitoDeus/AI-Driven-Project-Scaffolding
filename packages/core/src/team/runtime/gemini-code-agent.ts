import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  createGeminiClient,
  generateGeminiTurn,
  LlmRateLimitError,
  LlmUnavailableError,
  toFunctionResultSteps,
  type GeminiClientLike,
  type GeminiFunctionResultInput,
  type GeminiToolSpec,
  type GeminiTurnRequest,
  type GeminiTurnResponse,
} from '@aipso/llm';
import type { CodeAgent, CodeAgentResult, CodeAgentRun } from './code-agent';

export type GeminiTurnFn = (req: GeminiTurnRequest) => Promise<GeminiTurnResponse>;

export interface GeminiCodeAgentOptions {
  apiKey: string;
  defaultModel?: string;
  maxTurns?: number;
  client?: GeminiClientLike;
  /** Cho unit test tiêm vòng gọi model giả đi qua cùng đường logic. */
  turn?: GeminiTurnFn;
  /** Cho unit test tiêm hàm chạy shell giả. */
  exec?: (command: string, cwd: string, timeoutMs: number, signal?: AbortSignal) => Promise<{ code: number; stdout: string; stderr: string }>;
}

type ToolKind = 'Read' | 'Glob' | 'Grep' | 'Edit' | 'Write' | 'Bash';

const TOOL_SPECS: GeminiToolSpec[] = [
  {
    name: 'read_file',
    description: 'Đọc nội dung file trong thư mục dự án (đường dẫn tương đối so với cwd).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Đường dẫn tương đối tới file' },
        startLine: { type: 'integer', description: 'Dòng bắt đầu (từ 1, tùy chọn)' },
        endLine: { type: 'integer', description: 'Dòng kết thúc (tùy chọn)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'edit_file',
    description: 'Thay thế chính xác một đoạn văn bản duy nhất trong file đã có.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Đường dẫn tương đối tới file' },
        oldText: { type: 'string', description: 'Đoạn văn bản gốc cần thay thế' },
        newText: { type: 'string', description: 'Đoạn văn bản mới' },
      },
      required: ['path', 'oldText', 'newText'],
    },
  },
  {
    name: 'write_file',
    description: 'Ghi toàn bộ nội dung mới vào file (tạo mới hoặc ghi đè nếu được phép).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Đường dẫn tương đối tới file' },
        content: { type: 'string', description: 'Nội dung đầy đủ cần ghi' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'glob_files',
    description: 'Tìm danh sách file khớp mẫu glob trong thư mục dự án (bỏ qua node_modules và .git).',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Mẫu glob, vd: backend/src/**/*.ts' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'grep_files',
    description: 'Tìm chuỗi hoặc regex đơn giản trong các file thuộc thư mục dự án.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Chuỗi hoặc regex cần tìm' },
        path: { type: 'string', description: 'Thư mục hoặc file con (mặc định toàn cwd)' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'run_bash',
    description: 'Chạy một lệnh kiểm tra hoặc build đơn lẻ trong thư mục dự án (ví dụ: npm run lint, npm test).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Lệnh cần chạy' },
      },
      required: ['command'],
    },
  },
];

const toPosix = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '');

function globToRegExp(pattern: string): RegExp {
  const norm = toPosix(pattern.trim());
  let re = '^';
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i]!;
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
  }
  return new RegExp(`${re}$`);
}

function matchRule(rule: string, tool: ToolKind, target: string): boolean {
  const m = /^([A-Za-z]+)(?:\((.*)\))?$/.exec(rule.trim());
  if (!m) return false;
  const ruleTool = m[1]!;
  if (ruleTool !== tool) return false;
  const spec = m[2];
  if (spec === undefined) return true;

  if (tool === 'Bash') {
    const cmd = target.trim();
    if (spec.endsWith(':*')) {
      const prefix = spec.slice(0, -2).trim();
      return cmd === prefix || cmd.startsWith(`${prefix} `) || cmd.startsWith(`${prefix}:`);
    }
    return globToRegExp(spec).test(cmd);
  }

  const rel = toPosix(target);
  return globToRegExp(spec).test(rel);
}

/** Kiểm tra quyền truy cập công cụ theo thứ tự deny -> allow, đảm bảo tương thích quy tắc Claude Code. */
export function isToolAllowed(tool: ToolKind, target: string, allow: string[], deny: string[]): { ok: boolean; reason?: string } {
  const denyTools: ToolKind[] = tool === 'Write' ? ['Write', 'Edit'] : [tool];
  for (const dt of denyTools) {
    const hit = deny.find((r) => matchRule(r, dt, target));
    if (hit) return { ok: false, reason: `Bị chặn bởi quy tắc deny: ${hit}` };
  }
  const allowTools: ToolKind[] = tool === 'Write' ? ['Write', 'Edit'] : [tool];
  const allowed = allowTools.some((at) => allow.some((r) => matchRule(r, at, target)));
  if (!allowed) return { ok: false, reason: `Không nằm trong danh sách allow cho công cụ ${tool}` };
  return { ok: true };
}

function safePathInCwd(cwd: string, relOrAbs: string): { abs: string; rel: string } | { error: string } {
  if (!relOrAbs || !relOrAbs.trim()) return { error: 'Thiếu đường dẫn path.' };
  const resolvedCwd = resolve(cwd);
  const abs = isAbsolute(relOrAbs) ? resolve(relOrAbs) : resolve(resolvedCwd, relOrAbs);
  const rel = relative(resolvedCwd, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { error: `Đường dẫn vượt ra ngoài thư mục làm việc: ${relOrAbs}` };
  }
  return { abs, rel: toPosix(rel) || '.' };
}

function walkFiles(root: string, baseRel = '', out: string[] = [], limit = 2000): string[] {
  if (out.length >= limit) return out;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (out.length >= limit) break;
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue;
    const rel = baseRel ? `${baseRel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      walkFiles(join(root, e.name), rel, out, limit);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

const SHELL_CHAINING_RE = /&&|\|\||[;|`<>]|\$\(/;

export function defaultExec(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((res) => {
    const child = spawn(command, { cwd, shell: true, env: { ...process.env, CI: '1' } });
    let stdout = '';
    let stderr = '';
    const cap = 64_000;
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      res({ code, stdout, stderr });
    };
    const onAbort = () => {
      child.kill();
      finish(124);
    };
    const timer = setTimeout(onAbort, Math.min(timeoutMs, 5 * 60_000));
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (d) => {
      if (stdout.length < cap) stdout += String(d).slice(0, cap - stdout.length);
    });
    child.stderr?.on('data', (d) => {
      if (stderr.length < cap) stderr += String(d).slice(0, cap - stderr.length);
    });
    child.on('error', (err) => {
      stderr += err.message;
      finish(1);
    });
    child.on('close', (c) => finish(c ?? 1));
  });
}

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  o: CodeAgentRun,
  execFn: NonNullable<GeminiCodeAgentOptions['exec']>,
): Promise<Record<string, unknown>> {
  if (name === 'read_file') {
    const p = safePathInCwd(o.cwd, String(args.path ?? ''));
    if ('error' in p) return { error: p.error };
    const perm = isToolAllowed('Read', p.rel, o.allow, o.deny);
    if (!perm.ok) return { error: perm.reason };
    if (!existsSync(p.abs)) return { error: `Không tìm thấy file: ${p.rel}` };
    const text = readFileSync(p.abs, 'utf8');
    const lines = text.split(/\r?\n/);
    const start = Math.max(1, Number(args.startLine ?? 1) || 1);
    const end = Math.min(lines.length, Number(args.endLine ?? lines.length) || lines.length);
    const slice = lines.slice(start - 1, end).map((l, idx) => `${start + idx}: ${l}`).join('\n');
    return { output: slice.slice(0, 48_000), totalLines: lines.length };
  }

  if (name === 'edit_file') {
    const p = safePathInCwd(o.cwd, String(args.path ?? ''));
    if ('error' in p) return { error: p.error };
    const perm = isToolAllowed('Edit', p.rel, o.allow, o.deny);
    if (!perm.ok) return { error: perm.reason };
    if (!existsSync(p.abs)) return { error: `Không tìm thấy file: ${p.rel}` };
    const oldText = String(args.oldText ?? '');
    const newText = String(args.newText ?? '');
    const content = readFileSync(p.abs, 'utf8');
    const first = content.indexOf(oldText);
    if (first < 0) return { error: `Không tìm thấy đoạn oldText trong ${p.rel}` };
    if (content.indexOf(oldText, first + 1) >= 0) return { error: `Đoạn oldText xuất hiện nhiều lần trong ${p.rel}, cần lấy ngữ cảnh rộng hơn.` };
    const updated = content.slice(0, first) + newText + content.slice(first + oldText.length);
    writeFileSync(p.abs, updated, 'utf8');
    return { output: `Đã cập nhật ${p.rel}` };
  }

  if (name === 'write_file') {
    const p = safePathInCwd(o.cwd, String(args.path ?? ''));
    if ('error' in p) return { error: p.error };
    const perm = isToolAllowed('Write', p.rel, o.allow, o.deny);
    if (!perm.ok) return { error: perm.reason };
    mkdirSync(dirname(p.abs), { recursive: true });
    writeFileSync(p.abs, String(args.content ?? ''), 'utf8');
    return { output: `Đã ghi ${p.rel}` };
  }

  if (name === 'glob_files') {
    const pattern = String(args.pattern ?? '**/*');
    const perm = isToolAllowed('Glob', pattern, o.allow, o.deny);
    if (!perm.ok) return { error: perm.reason };
    const re = globToRegExp(pattern);
    const matched = walkFiles(o.cwd).filter((f) => re.test(f));
    return { files: matched.slice(0, 200), truncated: matched.length > 200 };
  }

  if (name === 'grep_files') {
    const rawPattern = String(args.pattern ?? '');
    if (!rawPattern) return { error: 'Thiếu pattern' };
    const base = args.path ? safePathInCwd(o.cwd, String(args.path)) : { abs: resolve(o.cwd), rel: '.' };
    if ('error' in base) return { error: base.error };
    const perm = isToolAllowed('Grep', base.rel, o.allow, o.deny);
    if (!perm.ok) return { error: perm.reason };
    let re: RegExp;
    try {
      re = new RegExp(rawPattern);
    } catch {
      re = new RegExp(rawPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    }
    const candidates = existsSync(base.abs) && statSync(base.abs).isFile() ? [base.rel] : walkFiles(base.abs).map((f) => (base.rel === '.' ? f : `${base.rel}/${f}`));
    const hits: string[] = [];
    for (const rel of candidates) {
      if (hits.length >= 100) break;
      try {
        const lines = readFileSync(join(o.cwd, rel), 'utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length && hits.length < 100; i++) {
          if (re.test(lines[i]!)) hits.push(`${rel}:${i + 1}: ${lines[i]!.slice(0, 200)}`);
        }
      } catch {
        /* bỏ qua file không đọc được */
      }
    }
    return { matches: hits };
  }

  if (name === 'run_bash') {
    const command = String(args.command ?? '').trim();
    if (!command) return { error: 'Lệnh trống' };
    if (SHELL_CHAINING_RE.test(command)) {
      return { error: 'Không cho phép nối nhiều lệnh bằng toán tử shell (&&, ||, ;, |, >, <, `). Hãy chạy từng lệnh đơn.' };
    }
    const perm = isToolAllowed('Bash', command, o.allow, o.deny);
    if (!perm.ok) return { error: perm.reason };
    const r = await execFn(command, o.cwd, o.timeoutMs, o.signal);
    return { exitCode: r.code, stdout: r.stdout, stderr: r.stderr };
  }

  return { error: `Công cụ không tồn tại: ${name}` };
}

/**
 * CodeAgent chạy bằng Google Gemini Interactions API (`previous_interaction_id` + function calling) trong thư mục khung/worktree:
 * thực thi các bước G3 (`fix`) và Build (`build`) với đầy đủ kiểm tra allow/deny, sandbox `cwd` và `resume`.
 */
export function geminiCodeAgent(opts: GeminiCodeAgentOptions): CodeAgent {
  const client = opts.client ?? (opts.apiKey ? createGeminiClient(opts.apiKey) : undefined);
  const callTurn: GeminiTurnFn = opts.turn ?? ((req) => generateGeminiTurn({ ...req, client }));
  const execFn = opts.exec ?? defaultExec;
  const maxTurns = opts.maxTurns ?? 40;

  return {
    async run(o: CodeAgentRun): Promise<CodeAgentResult> {
      let sessionId: string | null = o.resume || null;
      if (sessionId) o.onSession?.(sessionId);

      const ac = new AbortController();
      if (o.signal?.aborted) ac.abort();
      const onOuterAbort = () => ac.abort();
      o.signal?.addEventListener('abort', onOuterAbort, { once: true });
      const timer = setTimeout(() => ac.abort(), o.timeoutMs);

      const system = [
        `Bạn là coding agent làm việc trong thư mục: ${o.cwd}`,
        'Chỉ sử dụng các công cụ được cấp (read_file, edit_file, write_file, glob_files, grep_files, run_bash) để đọc, sửa file và chạy kiểm tra.',
        'Luôn tuân thủ tuyệt đối các đường dẫn bị cấm và phạm vi quyền trong yêu cầu của người dùng.',
        'Khi đã hoàn thành và kiểm xong, dừng gọi công cụ và trả lời đúng định dạng kết luận được yêu cầu.',
        ...(o.appendSystemPrompt ? [o.appendSystemPrompt] : []),
      ].join('\n');

      let tokensIn = 0;
      let tokensOut = 0;
      const model = o.model || opts.defaultModel || 'gemini-3.8-flash';
      let nextInput: string | GeminiFunctionResultInput[] = o.prompt;

      try {
        let finalText = '';
        for (let turn = 0; turn < maxTurns; turn++) {
          if (ac.signal.aborted) {
            return { code: 124, text: 'Phiên Gemini đã bị hủy hoặc quá thời gian.', sessionId, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
          }
          const res = await callTurn({
            apiKey: opts.apiKey,
            model,
            system,
            input: nextInput,
            ...(sessionId ? { previousInteractionId: sessionId } : {}),
            tools: TOOL_SPECS,
            signal: ac.signal,
            client,
          });
          if (res.id) {
            sessionId = res.id;
            o.onSession?.(res.id);
          }
          tokensIn += res.inputTokens;
          tokensOut += res.outputTokens;

          if (!res.functionCalls.length) {
            o.onProgress?.({ tokensIn, tokensOut, tool: null });
            finalText = res.text;
            return { code: 0, text: finalText, sessionId, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
          }

          const responses: Array<{ id: string; name: string; response: Record<string, unknown> }> = [];
          for (const fc of res.functionCalls) {
            o.onProgress?.({ tokensIn, tokensOut, tool: fc.name });
            const out = await runTool(fc.name, fc.args, o, execFn);
            responses.push({ id: fc.id, name: fc.name, response: out });
          }
          nextInput = toFunctionResultSteps(responses);
        }

        return {
          code: 1,
          text: finalText || `Gemini vượt quá số lượt công cụ tối đa (${maxTurns}).`,
          sessionId,
          tokensIn,
          tokensOut,
          cacheReadTokens: 0,
          limited: false,
          limitKind: null,
          resumeAt: null,
          unavailable: null,
        };
      } catch (err) {
        if (ac.signal.aborted) {
          return { code: 124, text: 'Phiên Gemini đã bị hủy hoặc quá thời gian.', sessionId, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: null };
        }
        if (err instanceof LlmRateLimitError) {
          return { code: 1, text: err.message, sessionId, tokensIn, tokensOut, cacheReadTokens: 0, limited: true, limitKind: 'rate', resumeAt: null, unavailable: null };
        }
        if (err instanceof LlmUnavailableError) {
          return { code: 1, text: '', sessionId, tokensIn, tokensOut, cacheReadTokens: 0, limited: false, limitKind: null, resumeAt: null, unavailable: err.message };
        }
        return {
          code: 1,
          text: err instanceof Error ? err.message : String(err),
          sessionId,
          tokensIn,
          tokensOut,
          cacheReadTokens: 0,
          limited: false,
          limitKind: null,
          resumeAt: null,
          unavailable: null,
        };
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', onOuterAbort);
      }
    },
  };
}
