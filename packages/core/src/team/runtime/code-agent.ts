import { spawn, spawnSync } from 'node:child_process';
import { CLAUDE_CLI_PATTERNS, parseResetAt } from '@aipso/llm';

/** Một phiên Claude Code có công cụ trong thư mục khung (Agent sửa khung, Build Agent). */
export interface CodeAgentRun {
  cwd: string;
  prompt: string;
  /** Công cụ cho phép / cấm, truyền tường minh; không nạp .claude/settings.json của khung (quyền và hook của khung không áp vào phiên). */
  allow: string[];
  deny: string[];
  model?: string;
  /** Tiếp tục đúng phiên trước (sửa tiếp theo log). */
  resume?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * Nguồn settings Claude Code nạp. 'local' (mặc định, Agent sửa khung): không nạp quyền và hook của khung.
   * 'project,local' (Build Agent): nạp .claude/settings.json của khung để hook đo chỉ số chặng 2 chạy.
   */
  settingSources?: 'local' | 'project,local';
  /**
   * Quy tắc chung nối vào system prompt (--append-system-prompt): giống hệt nhau ở mọi phiên và mọi lượt tiếp tục, nên
   * nằm trong phần đầu được cache, và không bị mất khi Claude Code tự nén hội thoại dài. Phiên tiếp tục phải truyền lại.
   */
  appendSystemPrompt?: string;
  /** Gọi ngay khi biết mã phiên (dòng init): lưu lại để tạm dừng giữa chừng vẫn chạy tiếp đúng phiên. */
  onSession?(id: string): void;
  /** Mỗi lượt trả lời của Agent: token của lượt đó và công cụ vừa gọi (M3 hiện tiến độ). */
  onProgress?(p: { tokensIn: number; tokensOut: number; tool: string | null }): void;
}

export interface CodeAgentResult {
  code: number;
  /** Câu trả lời cuối của Agent (hoặc stderr khi CLI lỗi). */
  text: string;
  sessionId: string | null;
  tokensIn: number;
  tokensOut: number;
  /** Phần token vào đọc từ cache (đã gồm trong tokensIn): ngân sách không tính phần này. */
  cacheReadTokens: number;
  /** Ngữ cảnh của lượt cuối (token vào gồm cache): đo phiên đã dài tới đâu (ghi log, theo dõi). */
  contextTokens?: number;
  /** Hết hạn mức gói Claude hoặc bị giới hạn tần suất: Agent tổng tạm dừng rồi chạy tiếp. */
  limited: boolean;
  /** 'plan' = hết hạn mức gói (chờ tới giờ mở lại); 'rate' = 429 tạm thời (giảm song song, chờ rồi làm lại). */
  limitKind: 'plan' | 'rate' | null;
  /** Giờ mở lại (ISO) khi hết hạn mức gói và CLI có ghi giờ. */
  resumeAt: string | null;
  /** CLI chưa cài, chưa đăng nhập, mất mạng: câu hướng dẫn người dùng (làm lại không khỏi); null = không gặp. */
  unavailable: string | null;
}

export interface CodeAgent {
  run(o: CodeAgentRun): Promise<CodeAgentResult>;
}

/** Chạy CLI: tách ra để test không gọi Claude thật. */
export type AgentProcess = (
  args: string[],
  stdin: string,
  env: Record<string, string | undefined>,
  cwd: string,
  o: { timeoutMs: number; signal?: AbortSignal; onStdoutLine?: (line: string) => void },
) => Promise<{ code: number; stdout: string; stderr: string }>;

export function spawnProcess(bin: string): AgentProcess {
  return (args, stdin, env, cwd, o) =>
    new Promise((resolve) => {
      const child = spawn(bin, args, { cwd, env: env as NodeJS.ProcessEnv, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let partial = '';
      const kill = () => {
        if (child.exitCode !== null || child.pid === undefined) return;
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else child.kill('SIGKILL');
      };
      const timer = setTimeout(() => {
        stderr += `\nQuá thời gian ${Math.round(o.timeoutMs / 1000)} giây, đã dừng phiên Claude Code.`;
        kill();
      }, o.timeoutMs);
      o.signal?.addEventListener('abort', kill, { once: true });
      child.stdout.setEncoding('utf8').on('data', (s: string) => {
        stdout += s;
        if (!o.onStdoutLine) return;
        const parts = (partial + s).split('\n');
        partial = parts.pop() ?? '';
        for (const l of parts) o.onStdoutLine(l);
      });
      child.stderr.setEncoding('utf8').on('data', (s: string) => (stderr += s));
      const done = (code: number) => {
        if (partial && o.onStdoutLine) o.onStdoutLine(partial);
        partial = '';
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', kill);
        resolve({ code, stdout, stderr });
      };
      child.on('error', (e) => {
        stderr += e.message;
        done(127);
      });
      child.on('close', (code) => done(code ?? 1));
      child.stdin.end(stdin, 'utf8');
    });
}

interface StreamLine {
  type?: string;
  session_id?: string;
  message?: { usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number }; content?: { type?: string; name?: string }[] };
}

interface ResultLine {
  type?: string;
  is_error?: boolean;
  result?: string;
  session_id?: string;
  usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number };
}

export function claudeCodeAgent(o: { mode: 'subscription' | 'apiKey'; apiKey?: string; bin?: string; run?: AgentProcess }): CodeAgent {
  const run = o.run ?? spawnProcess(o.bin ?? 'claude');
  return {
    async run(r) {
      // Chỉ nạp settings "local" (khung không có): hook đo chỉ số và danh sách quyền của khung dành cho Build, không áp vào đây.
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--strict-mcp-config', '--setting-sources', r.settingSources ?? 'local'];
      if (r.allow.length) args.push('--allowedTools', r.allow.join(','));
      if (r.deny.length) args.push('--disallowedTools', r.deny.join(','));
      if (r.model) args.push('--model', r.model);
      if (r.resume) args.push('--resume', r.resume);
      if (r.appendSystemPrompt) args.push('--append-system-prompt', r.appendSystemPrompt);
      const env: Record<string, string | undefined> = { ...process.env, CI: '1', ANTHROPIC_API_KEY: o.mode === 'apiKey' ? o.apiKey : undefined };
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];

      let session: string | null = null;
      let context = 0;
      const onStdoutLine = (line: string) => {
        let j: StreamLine;
        try {
          j = JSON.parse(line) as StreamLine;
        } catch {
          return;
        }
        if (j.session_id && j.session_id !== session) {
          session = j.session_id;
          r.onSession?.(session);
        }
        if (j.type === 'assistant' && j.message) {
          const u = j.message.usage;
          const tool = j.message.content?.find((c) => c.type === 'tool_use')?.name ?? null;
          const turnIn = (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
          if (turnIn) context = turnIn;
          if (u || tool) r.onProgress?.({ tokensIn: turnIn, tokensOut: u?.output_tokens ?? 0, tool });
        }
      };
      const out = await run(args, r.prompt, env, r.cwd, { timeoutMs: r.timeoutMs, signal: r.signal, onStdoutLine });
      const res = out.stdout
        .split('\n')
        .map((l) => {
          try {
            return JSON.parse(l) as ResultLine;
          } catch {
            return null;
          }
        })
        .filter((x): x is ResultLine => x?.type === 'result')
        .pop();
      const text = res?.result ?? out.stderr.trim();
      const u = res?.usage ?? {};
      const { LIMIT, PLAN_LIMIT, LOGIN, NETWORK } = CLAUDE_CLI_PATTERNS;
      const all = `${text}
${out.stderr}`;
      const failedRun = out.code !== 0 || !!res?.is_error;
      // Agent đã làm việc (có lượt trả lời): chữ lỗi mạng trong câu trả lời là của chương trình đang build (DB, cổng),
      // không phải mất mạng tới Claude; chỉ tin stderr của CLI.
      const worked = out.stdout.split('\n').some((l) => l.includes('"type":"assistant"'));
      const netText = worked ? out.stderr : all;
      const unavailable =
        out.code === 127 || /ENOENT/.test(out.stderr)
          ? 'Chưa cài Claude Code CLI hoặc không tìm thấy lệnh "claude". Mở AIPSO: Kiểm tra môi trường, bấm "Cài giúp tôi", rồi bấm Chạy tiếp.'
          : failedRun && LOGIN.test(all)
            ? 'Claude Code chưa đăng nhập hoặc API key không hợp lệ. Chạy "claude" trong terminal để đăng nhập (hoặc đặt lại API key), rồi bấm Chạy tiếp.'
            : failedRun && NETWORK.test(netText)
              ? 'Không kết nối được máy chủ Claude (mạng). Kiểm tra mạng rồi bấm Chạy tiếp.'
              : null;
      // 529 Overloaded: máy chủ quá tải tạm thời, xử lý như 429 (chờ, giảm song song).
      const limitKind = !failedRun ? null : PLAN_LIMIT.test(text) || /usage limit/i.test(text) ? ('plan' as const) : LIMIT.test(text) || /\b529\b|overloaded/i.test(text) ? ('rate' as const) : null;
      const reset = limitKind === 'plan' ? parseResetAt(text, new Date()) : undefined;
      return {
        code: out.code,
        text,
        sessionId: res?.session_id ?? session,
        tokensIn: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        tokensOut: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        contextTokens: context,
        limited: limitKind !== null,
        limitKind,
        resumeAt: reset ? reset.toISOString() : null,
        unavailable,
      };
    },
  };
}
