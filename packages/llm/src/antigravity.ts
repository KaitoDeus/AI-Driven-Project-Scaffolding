import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { CLAUDE_CLI_PATTERNS, parseResetAt } from './claude-code';
import { LlmRateLimitError, LlmUnavailableError } from './errors';
import type { CompletionRequest, CompletionResult, LlmProvider } from './index';

/** Chạy CLI Antigravity (`agy`): trả mã thoát + stdout/stderr. Tách ra để unit test tiêm giả. */
export type AntigravityCliRun = (
  args: string[],
  stdin: string,
  env: Record<string, string | undefined>,
  cwd: string,
) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface AntigravityCliOptions {
  /** Model ID (vd. `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`). */
  model?: string;
  /** Đường dẫn file thực thi `agy`; mặc định tự tìm trên PATH và `%LOCALAPPDATA%\agy\bin`. */
  bin?: string;
  /** Chỉ truyền nếu người dùng muốn override GEMINI_API_KEY cho `agy`. */
  apiKey?: string;
  timeoutMs?: number;
  run?: AntigravityCliRun;
}

export const AGY_INSTALL_CMD = 'powershell -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex"';

interface AgyUsage {
  input_tokens?: number;
  prompt_tokens?: number;
  output_tokens?: number;
  completion_tokens?: number;
  completion_data?: number;
  thinking_tokens?: number;
  cache_read_tokens?: number;
}

interface AgyJsonEnvelope {
  type?: string;
  event?: string;
  status?: string;
  is_error?: boolean;
  response?: string;
  output_text?: string;
  result?: string | AgyJsonEnvelope;
  content?: string;
  role?: string;
  error?: string | { message?: string };
  usage?: AgyUsage;
  session_id?: string;
  conversation_id?: string;
  step_update?: {
    step_type?: string;
    state?: string;
    tool_name?: string;
    text_delta?: string;
    usage?: AgyUsage;
  };
}

const WIN_AGY_NAMES = ['agy.exe', 'agy.cmd', 'agy.bat'] as const;

export function resolveAgyBin(
  explicitBin?: string,
  opts: { exists?: (p: string) => boolean; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string } = {},
): string | null {
  const exists = opts.exists ?? existsSync;
  if (explicitBin) {
    if (/[\\/]/.test(explicitBin)) return exists(explicitBin) ? explicitBin : null;
    return explicitBin;
  }
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? homedir();
  const pathDirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  const candidates: string[] = [];

  if (platform === 'win32') {
    if (env.LOCALAPPDATA) {
      for (const n of WIN_AGY_NAMES) candidates.push(join(env.LOCALAPPDATA, 'agy', 'bin', n));
    }
    for (const d of pathDirs) for (const n of WIN_AGY_NAMES) candidates.push(join(d, n));
  } else {
    candidates.push(join(home, '.local', 'bin', 'agy'));
    for (const d of pathDirs) candidates.push(join(d, 'agy'));
  }
  return candidates.find((p) => exists(p)) ?? null;
}

export function hasAgyCli(
  explicitBin?: string,
  opts?: { exists?: (p: string) => boolean; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string },
): boolean {
  return resolveAgyBin(explicitBin, opts) !== null;
}

export function hasAgyOAuthToken(home = homedir(), exists = existsSync): boolean {
  return exists(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'));
}

function defaultRun(bin: string, timeoutMs: number): AntigravityCliRun {
  return (args, stdin, env, cwd) =>
    new Promise((resolve) => {
      const child = spawn(bin, args, {
        cwd,
        env: env as NodeJS.ProcessEnv,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        stderr += `\nQuá thời gian ${Math.round(timeoutMs / 1000)} giây`;
        child.kill();
      }, timeoutMs);
      child.stdout.setEncoding('utf8').on('data', (s: string) => { stdout += s; });
      child.stderr.setEncoding('utf8').on('data', (s: string) => { stderr += s; });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ code: 127, stdout, stderr: `${stderr}${err.message}` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });
      child.stdin.end(stdin, 'utf8');
    });
}

const AGY_AUTH = /not logged in|authentication required|unauthori[sz]ed|oauth|please login|sign in|\/login/i;
const AGY_MODEL = /unknown model|issue with the selected model|model.{0,40}(not found|not available|not exist|invalid)|not have access|\b404\b/i;

export function classifyAgyError(text: string, model: string): Error {
  const short = text.trim().slice(0, 300);
  if (/\blimit:\s*0\b|zero quota|free_tier.*limit:\s*0/i.test(text)) {
    return new LlmUnavailableError(`Model ${model} không có hạn mức trên gói Antigravity hiện tại. Đổi sang gemini-4-hydrogen trong Cài đặt. (${short})`);
  }
  if (/PerDay|RequestsPerDay/i.test(text) || CLAUDE_CLI_PATTERNS.PLAN_LIMIT.test(text)) {
    const at = parseResetAt(text, new Date());
    const hhmm = at ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
    return new LlmUnavailableError(
      at
        ? `Tài khoản Antigravity đã hết hạn mức, mở lại lúc ${hhmm}. (${short})`
        : `Tài khoản Antigravity đã hết hạn mức hoặc chạm giới hạn ngày. (${short})`,
      at,
    );
  }
  if (CLAUDE_CLI_PATTERNS.NETWORK.test(text) || /ECONNREFUSED|fetch failed/i.test(text)) {
    return new LlmUnavailableError(`Mất kết nối mạng, không gọi được Antigravity. (${short})`);
  }
  if (CLAUDE_CLI_PATTERNS.LIMIT.test(text) || /RESOURCE_EXHAUSTED|quota/i.test(text)) {
    const sec = /retry\s*(?:in|after)\s*(\d+(?:\.\d+)?)\s*s/i.exec(text);
    const wait = sec ? Math.round(Number(sec[1]) * 1000) : undefined;
    return new LlmRateLimitError(`Antigravity gặp giới hạn tần suất (429): ${short}`, wait);
  }
  if (AGY_AUTH.test(text)) {
    return new LlmUnavailableError(`Antigravity CLI chưa đăng nhập hoặc phiên hết hạn. Mở terminal chạy "agy" để đăng nhập Google rồi bấm Chạy tiếp. (${short})`);
  }
  if (AGY_MODEL.test(text)) {
    return new LlmUnavailableError(`Antigravity chưa hỗ trợ hoặc chưa mở quyền cho model ${model}. Kiểm tra bằng "agy models" hoặc đổi sang gemini-4-hydrogen. (${short})`);
  }
  return new Error(`Antigravity CLI lỗi: ${short}`);
}

const textResultOf = (env: AgyJsonEnvelope): string | undefined =>
  env.response ?? env.output_text ?? (typeof env.result === 'string' ? env.result : undefined) ?? env.content;

/** Đọc JSON đơn (`--output-format json`) hoặc NDJSON (`--output-format stream-json`, gồm schema `event: "result"` của `agy` 1.5+). */
export function parseAgyOutput(stdout: string): {
  text: string;
  inputTokens: number;
  outputTokens: number;
  errorText?: string;
} | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;

  const extractUsage = (u?: AgyUsage) => ({
    inputTokens: (u?.input_tokens ?? u?.prompt_tokens ?? 0) + (u?.cache_read_tokens ?? 0),
    outputTokens: (u?.output_tokens ?? u?.completion_tokens ?? u?.completion_data ?? 0) + (u?.thinking_tokens ?? 0),
  });
  const extractErr = (env: AgyJsonEnvelope) => {
    const errMsg = typeof env.error === 'string' ? env.error : env.error?.message;
    const status = env.status?.toUpperCase();
    if (env.is_error || status === 'ERROR' || status === 'FAILED') return errMsg || textResultOf(env) || env.status || 'Lỗi Antigravity';
    return undefined;
  };

  try {
    const single = JSON.parse(trimmed) as AgyJsonEnvelope;
    if (single && typeof single === 'object' && !Array.isArray(single)) {
      const payload = single.event === 'result' && single.result && typeof single.result === 'object' ? single.result : single;
      const errorText = extractErr(payload);
      const { inputTokens, outputTokens } = extractUsage(payload.usage);
      return { text: textResultOf(payload) ?? '', inputTokens, outputTokens, errorText };
    }
  } catch { /* NDJSON */ }

  let resultEnv: AgyJsonEnvelope | undefined;
  const deltas: string[] = [];
  for (const line of trimmed.split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line) as AgyJsonEnvelope;
      if (ev.event === 'result' && ev.result && typeof ev.result === 'object') {
        resultEnv = ev.result;
      } else if (ev.type === 'result') {
        resultEnv = ev;
      } else if (ev.event === 'step_update' && ev.step_update?.step_type === 'agent_response' && typeof ev.step_update.text_delta === 'string') {
        deltas.push(ev.step_update.text_delta);
      } else if (ev.type === 'message' && ev.role === 'assistant' && typeof ev.content === 'string') {
        deltas.push(ev.content);
      }
    } catch { /* bỏ qua dòng không phải JSON */ }
  }
  if (!resultEnv && !deltas.length) return null;
  const errorText = resultEnv ? extractErr(resultEnv) : undefined;
  const { inputTokens, outputTokens } = extractUsage(resultEnv?.usage);
  const text = (resultEnv ? textResultOf(resultEnv) : undefined) ?? deltas.join('');
  return { text, inputTokens, outputTokens, errorText };
}

/**
 * Gọi Gemini / Claude tích hợp qua Antigravity CLI (`agy`) đã đăng nhập trên máy (không cần AI Studio API key).
 * Tin nhắn ngắn dùng `-p ... --output-format json --disable-slash-commands`; prompt dài (>16k) hoặc có ảnh
 * ghi ra file tạm trong thư mục cô lập để tránh giới hạn độ dài dòng lệnh Windows.
 */
export class AntigravityCliProvider implements LlmProvider {
  readonly name = 'antigravity' as const;
  readonly model: string;
  private readonly runFn?: AntigravityCliRun;
  private readonly binPath: string | null;

  constructor(private readonly opts: AntigravityCliOptions = {}) {
    this.model = opts.model || 'gemini-4-hydrogen';
    this.binPath = resolveAgyBin(opts.bin);
    this.runFn = opts.run;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const bin = this.binPath ?? resolveAgyBin(this.opts.bin);
    if (!this.runFn && !bin) {
      throw new LlmUnavailableError(
        `Chưa cài Antigravity CLI (agy). Chạy lệnh: ${AGY_INSTALL_CMD} — sau đó mở terminal gõ "agy" để đăng nhập Google.`,
      );
    }
    const runner = this.runFn ?? defaultRun(bin!, this.opts.timeoutMs ?? 10 * 60 * 1000);
    const dir = mkdtempSync(join(tmpdir(), 'aipso-agy-'));
    try {
      const noEditGuard = 'Không chỉnh sửa file, không tạo file và không chạy lệnh shell; chỉ trả lời trực tiếp nội dung được yêu cầu.';
      const system = req.system.trim() ? `${req.system}\n\n${noEditGuard}` : noEditGuard;
      const merged = `<system_instructions>\n${system}\n</system_instructions>\n\n${req.user}`;
      const withImages = !!req.images?.length;
      const useFile = withImages || merged.length > 16_000;
      const modelArgs = this.opts.model ? ['--model', this.opts.model] : [];

      let promptArg = merged;
      if (useFile) {
        writeFileSync(join(dir, 'prompt.txt'), merged, 'utf8');
        const imgFiles: string[] = [];
        for (let i = 0; i < (req.images?.length ?? 0); i++) {
          const img = req.images![i]!;
          const ext = img.mediaType === 'image/jpeg' ? 'jpg' : 'png';
          const name = `image-${i + 1}.${ext}`;
          writeFileSync(join(dir, name), Buffer.from(img.base64, 'base64'));
          imgFiles.push(name);
        }
        const imgNote = imgFiles.length ? ` Đồng thời xem ảnh đính kèm: ${imgFiles.join(', ')}.` : '';
        promptArg = `Đọc file prompt.txt trong thư mục hiện tại bằng view_file và tuân thủ chính xác mọi chỉ dẫn bên trong.${imgNote} Không tạo hay sửa file, chỉ xuất đúng phần trả lời được yêu cầu.`;
      }

      const args = [
        '-p', promptArg,
        '--output-format', 'json',
        '--disable-slash-commands',
        ...(useFile ? ['--dangerously-skip-permissions'] : []),
        ...modelArgs,
      ];

      const env: Record<string, string | undefined> = { ...process.env };
      if (this.opts.apiKey) env.GEMINI_API_KEY = this.opts.apiKey;
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];

      const out = await runner(args, '', env, dir);
      if (out.code === 127 || /ENOENT/i.test(out.stderr)) {
        throw new LlmUnavailableError(`Không tìm thấy lệnh "agy". Cài bằng: ${AGY_INSTALL_CMD}`);
      }

      const parsed = parseAgyOutput(out.stdout);
      if (!parsed) {
        const err = classifyAgyError((out.stderr || out.stdout).trim(), this.model);
        if (err instanceof LlmRateLimitError || err instanceof LlmUnavailableError) throw err;
        throw new Error(`Antigravity CLI lỗi (mã ${out.code}): ${(out.stderr || out.stdout).trim().slice(0, 300) || 'không có output'}`);
      }
      if (parsed.errorText) throw classifyAgyError(parsed.errorText, this.model);

      return {
        text: parsed.text,
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        truncated: parsed.outputTokens > req.maxTokens,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
