import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { AntigravityCliProvider } from './antigravity';
import { ClaudeCodeProvider } from './claude-code';
import { LlmRateLimitError, LlmUnavailableError } from './errors';
import { GeminiProvider } from './gemini';

export { AGY_INSTALL_CMD, AntigravityCliProvider, classifyAgyError, hasAgyCli, hasAgyOAuthToken, parseAgyOutput, resolveAgyBin, type AntigravityCliOptions, type AntigravityCliRun } from './antigravity';
export { CLAUDE_CLI_PATTERNS, ClaudeCodeProvider, parseResetAt, type ClaudeCodeOptions, type ClaudeCodeRun } from './claude-code';
export { LlmRateLimitError, LlmUnavailableError } from './errors';
export { classifyGeminiError, createGeminiClient, generateGeminiTurn, GeminiProvider, toFunctionResultSteps, type GeminiClientLike, type GeminiFunctionResultInput, type GeminiToolSpec, type GeminiTurnRequest, type GeminiTurnResponse } from './gemini';

/* ------------------------------------------------------------ provider */
/** Ảnh gửi kèm (Agent UX/UI gửi ảnh chụp mockup để AI tự nhìn và sửa). */
export interface LlmImage {
  mediaType: 'image/png' | 'image/jpeg';
  base64: string;
}

export interface CompletionRequest {
  system: string;
  user: string;
  /** Ảnh đặt sau phần chữ của tin nhắn người dùng. */
  images?: LlmImage[];
  maxTokens: number;
  temperature?: number;
  /** Khóa dùng cho MockProvider (tên agent). */
  mockKey?: string;
}

export interface CompletionResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** Model dừng vì chạm maxTokens – JSON chắc chắn bị cắt */
  truncated?: boolean;
  /** Chi phí do nhà cung cấp tự báo (Claude Code CLI) – nếu có. */
  costUsd?: number;
}

export interface LlmProvider {
  readonly name: 'anthropic' | 'openai' | 'mock' | 'claude-code' | 'gemini' | 'antigravity' | 'vscode-lm';
  readonly model: string;
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic' as const;
  private readonly client: Anthropic;
  /** client: chỉ truyền khi test. */
  constructor(readonly model: string, apiKey: string, client?: Anthropic) {
    this.client = client ?? new Anthropic({ apiKey, maxRetries: 2 });
  }
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    let res: Anthropic.Message;
    try {
      // Streaming bắt buộc khi maxTokens lớn. Không gửi temperature: model 5.x trả 400.
      // System prompt là phần chung giữa các lần gọi nên đánh dấu prompt caching (NFR-03).
      res = await this.client.messages
        .stream({
          model: this.model,
          max_tokens: req.maxTokens,
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: req.images?.length ? [{ type: 'text' as const, text: req.user }, ...req.images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType, data: i.base64 } }))] : req.user }],
        })
        .finalMessage();
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) {
        const sec = Number(e.headers?.get('retry-after'));
        throw new LlmRateLimitError(`Anthropic API gặp giới hạn tần suất (429): ${e.message}`, Number.isFinite(sec) && sec > 0 ? sec * 1000 : undefined);
      }
      if (e instanceof Anthropic.AuthenticationError) throw new LlmUnavailableError('API key Anthropic không hợp lệ. Chạy lệnh "AIPSO: Đặt API key" để nhập lại, rồi bấm Chạy tiếp.');
      if (e instanceof Anthropic.PermissionDeniedError) throw new LlmUnavailableError(`API key không có quyền dùng model ${this.model}. Chọn model khác trong Settings aipso.models.* hoặc đổi key.`);
      if (e instanceof Anthropic.APIConnectionError) throw new LlmUnavailableError(`Mất kết nối mạng, không gọi được Anthropic API. Kiểm tra mạng rồi bấm Chạy tiếp. (${e.message})`);
      if (e instanceof Anthropic.NotFoundError) throw new LlmUnavailableError(`Model ${this.model} không tồn tại hoặc không dùng được với key này. Chọn model khác trong Settings aipso.models.*.`);
      throw e;
    }
    if (res.stop_reason === 'refusal') throw new LlmUnavailableError(`Model ${this.model} từ chối trả lời yêu cầu này. AIPSO không tự đổi sang model khác; xem lại nội dung đầu vào hoặc chọn model khác.`);
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    const u = res.usage;
    return {
      text,
      inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens,
      truncated: res.stop_reason === 'max_tokens',
    };
  }
}

export class OpenAIProvider implements LlmProvider {
  readonly name = 'openai' as const;
  private readonly client: OpenAI;
  constructor(readonly model: string, apiKey: string) {
    this.client = new OpenAI({ apiKey, maxRetries: 3 });
  }
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const res = await this.client.chat.completions.create({
      model: this.model,
      max_completion_tokens: req.maxTokens,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.images?.length ? [{ type: 'text' as const, text: req.user }, ...req.images.map((i) => ({ type: 'image_url' as const, image_url: { url: `data:${i.mediaType};base64,${i.base64}` } }))] : req.user },
      ],
    });
    return {
      text: res.choices[0]?.message?.content ?? '',
      inputTokens: res.usage?.prompt_tokens ?? 0,
      outputTokens: res.usage?.completion_tokens ?? 0,
      truncated: res.choices[0]?.finish_reason === 'length',
    };
  }
}

/** Chế độ chạy mẫu: trả đầu ra dựng sẵn theo tên agent, đếm token ước lượng. */
export class MockProvider implements LlmProvider {
  readonly name = 'mock' as const;
  readonly model = 'mock-fixture';
  constructor(private readonly responses: Record<string, unknown>, private readonly delayMs = 0) {}
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    if (!req.mockKey || !(req.mockKey in this.responses)) throw new Error(`MockProvider không có dữ liệu cho "${req.mockKey}"`);
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const text = JSON.stringify(this.responses[req.mockKey]);
    return { text, inputTokens: Math.ceil((req.system.length + req.user.length) / 3.5), outputTokens: Math.ceil(text.length / 3.5) };
  }
}

export interface ProviderConfig {
  provider: string;
  model?: string;
  anthropicKey?: string;
  geminiKey?: string;
  openaiKey?: string;
  mockResponses?: Record<string, unknown>;
  mockDelayMs?: number;
  /** Đường dẫn Claude Code CLI cho provider claude-code. */
  claudeBin?: string;
  /** claude-code: true = tính tiền qua ANTHROPIC_API_KEY thay vì đăng nhập Claude. */
  claudeCodeUseApiKey?: boolean;
}

export function createProvider(cfg: ProviderConfig): LlmProvider {
  switch (cfg.provider) {
    case 'anthropic':
      if (!cfg.model) throw new Error('Thiếu LLM_MODEL (model ID chính xác – R-LLM-1)');
      if (!cfg.anthropicKey) throw new Error('Thiếu ANTHROPIC_API_KEY');
      return new AnthropicProvider(cfg.model, cfg.anthropicKey);
    case 'gemini':
      if (!cfg.model) throw new Error('Thiếu LLM_MODEL (model ID chính xác – R-LLM-1)');
      if (!cfg.geminiKey) throw new Error('Thiếu GEMINI_API_KEY');
      return new GeminiProvider(cfg.model, cfg.geminiKey);
    case 'openai':
      if (!cfg.model) throw new Error('Thiếu LLM_MODEL (model ID chính xác – R-LLM-1)');
      if (!cfg.openaiKey) throw new Error('Thiếu OPENAI_API_KEY');
      return new OpenAIProvider(cfg.model, cfg.openaiKey);
    case 'claude-code':
      // Dùng gói Claude đang đăng nhập trên máy; LLM_MODEL tùy chọn (trống = model mặc định của Claude Code)
      return new ClaudeCodeProvider({ model: cfg.model, bin: cfg.claudeBin, apiKey: cfg.claudeCodeUseApiKey ? cfg.anthropicKey : undefined });
    case 'antigravity':
      return new AntigravityCliProvider({ model: cfg.model });
    case 'mock':
      return new MockProvider(cfg.mockResponses ?? {}, cfg.mockDelayMs ?? 0);
    default:
      throw new Error(`LLM_PROVIDER không hợp lệ: ${cfg.provider} (mock | claude-code | antigravity | anthropic | gemini | openai)`);
  }
}

/* ------------------------------------------------------------ cache (R-LLM-4) */
export interface LlmCache {
  get(key: string): Promise<CompletionResult | undefined>;
  set(key: string, value: CompletionResult): Promise<void>;
}

export class MemoryCache implements LlmCache {
  private readonly map = new Map<string, CompletionResult>();
  async get(key: string) { return this.map.get(key); }
  async set(key: string, value: CompletionResult) { this.map.set(key, value); }
}

export class FileCache implements LlmCache {
  constructor(private readonly dir: string) { mkdirSync(dir, { recursive: true }); }
  async get(key: string) {
    const p = join(this.dir, `${key}.json`);
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as CompletionResult) : undefined;
  }
  async set(key: string, value: CompletionResult) { writeFileSync(join(this.dir, `${key}.json`), JSON.stringify(value)); }
}

export function cacheKey(parts: { provider: string; model: string; promptVersion: string; system: string; user: string; images?: LlmImage[] }): string {
  const { images, ...rest } = parts;
  // Không ảnh giữ nguyên khóa cũ (cache đã có vẫn dùng được); có ảnh thì băm từng ảnh.
  const key = images?.length ? { ...rest, images: images.map((i) => `${i.mediaType}:${createHash('sha256').update(i.base64).digest('hex')}`) } : rest;
  return createHash('sha256').update(JSON.stringify(key)).digest('hex');
}

/* ------------------------------------------------------------ ngân sách token (R-JOB-8) */
export class BudgetExceededError extends Error {
  constructor(used: number, budget: number) { super(`Vượt ngân sách token: ${used}/${budget}`); }
}

/** Đầu ra chạm giới hạn token – gửi lại y nguyên vô ích; nơi gọi nên chia nhỏ việc. */
export class OutputTruncatedError extends Error {
  override readonly name = 'OutputTruncatedError';
}

export class TokenMeter {
  input = 0;
  output = 0;
  constructor(readonly budget = Number.POSITIVE_INFINITY) {}
  add(r: { inputTokens: number; outputTokens: number }) {
    this.input += r.inputTokens;
    this.output += r.outputTokens;
    if (this.input + this.output > this.budget) throw new BudgetExceededError(this.input + this.output, this.budget);
  }
  get total() { return this.input + this.output; }
}

/* ------------------------------------------------------------ structured output (R-LLM-3) */
export interface StepRecord {
  agent: string;
  model: string;
  provider: string;
  promptVersion: string;
  inputHash: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  cached: boolean;
  attempts: number;
  status: 'ok' | 'error';
  error?: string;
}

export interface StructuredRequest<T extends z.ZodType> {
  agent: string;
  promptVersion: string;
  system: string;
  user: string;
  schema: T;
  maxTokens?: number;
  maxAttempts?: number;
}

export interface StructuredDeps {
  provider: LlmProvider;
  cache?: LlmCache;
  meter?: TokenMeter;
  onStep?: (s: StepRecord) => void | Promise<void>;
}

/** Tách JSON từ văn bản model trả về (bỏ code fence, lấy object ngoài cùng). */
/** Vị trí `}` đóng object mở tại `start`, bỏ qua ngoặc nằm trong chuỗi JSON; -1 nếu không đóng. */
function balancedEnd(s: string, start: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i += 1) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i += 1;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth += 1;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/**
 * Lấy JSON object từ phản hồi LLM. Không dùng regex fence (```…```) vì chuỗi trong JSON hay chứa code fence
 * (bước test, ví dụ code) → cắt nhầm. Thử: cả phản hồi → từng `{` theo thứ tự, quét ngoặc cân bằng có xét chuỗi.
 */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* có lời dẫn hoặc fence */ }
  let firstError: unknown;
  for (let start = t.indexOf('{'); start >= 0; start = t.indexOf('{', start + 1)) {
    const end = balancedEnd(t, start);
    if (end < 0) continue;
    try { return JSON.parse(t.slice(start, end + 1)); } catch (e) { firstError ??= e; }
  }
  throw firstError ?? new Error('Không tìm thấy JSON trong phản hồi');
}

export function schemaPrompt(schema: z.ZodType): string {
  return JSON.stringify(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }));
}

export async function structured<T extends z.ZodType>(deps: StructuredDeps, req: StructuredRequest<T>): Promise<z.infer<T>> {
  const maxAttempts = req.maxAttempts ?? 3;
  const system = `${req.system}\n\nTRẢ VỀ DUY NHẤT một JSON object hợp lệ theo JSON Schema sau, không kèm giải thích:\n${schemaPrompt(req.schema)}`;
  let user = req.user;
  let lastError = '';
  const started = Date.now();
  let inTok = 0;
  let outTok = 0;
  let cachedAny = false;
  const inputHash = cacheKey({ provider: deps.provider.name, model: deps.provider.model, promptVersion: req.promptVersion, system, user: req.user });

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const key = cacheKey({ provider: deps.provider.name, model: deps.provider.model, promptVersion: req.promptVersion, system, user });
    let res = deps.cache ? await deps.cache.get(key) : undefined;
    const cached = !!res;
    if (!res) {
      res = await deps.provider.complete({ system, user, maxTokens: req.maxTokens ?? 16000, temperature: 0.2, mockKey: req.agent });
      inTok += res.inputTokens;
      outTok += res.outputTokens;
      try {
        deps.meter?.add(res);
      } catch (e) {
        // Vượt ngân sách: vẫn ghi bước (token đã tiêu + lỗi JSON lần trước) để Dashboard/chẩn đoán thấy được
        const why = lastError ? `${(e as Error).message} · lỗi lần trước: ${lastError}` : (e as Error).message;
        await deps.onStep?.({ agent: req.agent, model: deps.provider.model, provider: deps.provider.name, promptVersion: req.promptVersion, inputHash, inputTokens: inTok, outputTokens: outTok, durationMs: Date.now() - started, cached: cachedAny, attempts: attempt, status: 'error', error: why.slice(0, 2000) });
        throw e;
      }
    }
    cachedAny ||= cached;
    if (res.truncated) {
      // Gửi lại y nguyên chỉ tốn token mà vẫn bị cắt → dừng ngay, để pipeline chia nhỏ việc
      const msg = `đầu ra bị cắt ở ${req.maxTokens ?? 16000} token – cần chia nhỏ lô`;
      await deps.onStep?.({ agent: req.agent, model: deps.provider.model, provider: deps.provider.name, promptVersion: req.promptVersion, inputHash, inputTokens: inTok, outputTokens: outTok, durationMs: Date.now() - started, cached: cachedAny, attempts: attempt, status: 'error', error: msg });
      throw new OutputTruncatedError(`Agent ${req.agent}: ${msg}`);
    }
    try {
      const data = req.schema.parse(extractJson(res.text));
      if (!cached && deps.cache) {
        await deps.cache.set(key, res);
        // Thành công ở lần thử lại: lưu cả theo yêu cầu gốc, nếu không lần sau luôn trượt cache ở lần thử 1
        if (attempt > 1) await deps.cache.set(cacheKey({ provider: deps.provider.name, model: deps.provider.model, promptVersion: req.promptVersion, system, user: req.user }), res);
      }
      await deps.onStep?.({ agent: req.agent, model: deps.provider.model, provider: deps.provider.name, promptVersion: req.promptVersion, inputHash, inputTokens: inTok, outputTokens: outTok, durationMs: Date.now() - started, cached: cachedAny, attempts: attempt, status: 'ok' });
      return data;
    } catch (e) {
      lastError = e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message;
      user = `${req.user}\n\nLẦN TRƯỚC JSON KHÔNG HỢP LỆ, sửa đúng các lỗi sau rồi trả lại TOÀN BỘ JSON:\n${lastError.slice(0, 4000)}`;
    }
  }
  await deps.onStep?.({ agent: req.agent, model: deps.provider.model, provider: deps.provider.name, promptVersion: req.promptVersion, inputHash, inputTokens: inTok, outputTokens: outTok, durationMs: Date.now() - started, cached: cachedAny, attempts: maxAttempts, status: 'error', error: lastError.slice(0, 2000) });
  throw new Error(`Agent ${req.agent}: đầu ra không hợp lệ sau ${maxAttempts} lần: ${lastError.slice(0, 500)}`);
}
