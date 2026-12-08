import { ApiError, GoogleGenAI, type GoogleGenAIInteraction, type Interactions } from '@google/genai';
import { LlmRateLimitError, LlmUnavailableError } from './errors';
import type { CompletionRequest, CompletionResult, LlmProvider } from './index';

/** Tập con tối thiểu của GoogleGenAI (Interactions API v1) để tiêm client giả khi kiểm thử. */
export interface GeminiClientLike {
  interactions: {
    create(
      params: Interactions.CreateModelInteractionParamsNonStreaming,
      options?: { signal?: AbortSignal | null },
    ): Promise<GoogleGenAIInteraction>;
  };
}

export interface GeminiToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type GeminiFunctionResultInput = Interactions.FunctionResultStep;

export interface GeminiTurnRequest {
  apiKey: string;
  model: string;
  system: string;
  input: string | Interactions.Step[];
  previousInteractionId?: string;
  tools: GeminiToolSpec[];
  signal?: AbortSignal;
  client?: GeminiClientLike;
}

export interface GeminiTurnResponse {
  id: string;
  status: string;
  text: string;
  functionCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  inputTokens: number;
  outputTokens: number;
  truncated: boolean;
}

function parseRetryAfterMs(err: unknown, msg: string): number | undefined {
  if (typeof err === 'object' && err !== null && 'headers' in err) {
    const headers = (err as { headers?: { get?(k: string): string | null } }).headers;
    const raw = headers?.get?.('retry-after');
    if (raw) {
      const sec = Number(raw);
      if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
      const dt = Date.parse(raw);
      if (Number.isFinite(dt) && dt > Date.now()) return dt - Date.now();
    }
  }
  const m = /retry\s*(?:in|after)\s*(\d+(?:\.\d+)?)\s*(ms|s|m)?/i.exec(msg);
  if (!m) return undefined;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = (m[2] ?? 's').toLowerCase();
  if (unit === 'ms') return Math.round(val);
  if (unit === 'm') return Math.round(val * 60_000);
  return Math.round(val * 1000);
}

/** Chuyển lỗi từ `@google/genai` (Interactions API & Models API) sang lỗi có kiểu của `@aipso/llm`. */
export function classifyGeminiError(err: unknown, model: string): Error {
  if (err instanceof LlmRateLimitError || err instanceof LlmUnavailableError) return err;
  const status =
    err instanceof ApiError
      ? err.status
      : typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : undefined;
  const msg = err instanceof Error ? err.message : String(err);

  if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(msg)) {
    if (/\blimit:\s*0\b|free_tier.*limit:\s*0|zero quota/i.test(msg)) {
      return new LlmUnavailableError(
        `Model Gemini ${model} không có hạn mức trên gói hiện tại (limit: 0). Đổi sang gemini-3.5-flash-lite, gemini-3.8-flash hoặc gemini-4-hydrogen trong Cài đặt.`,
      );
    }
    if (/PerDay|RequestsPerDay/i.test(msg)) {
      return new LlmUnavailableError(
        `Đã hết hạn mức ngày (RPD) cho model Gemini ${model}. Đổi sang gemini-3.5-flash-lite (500 lượt/ngày) trong Cài đặt rồi bấm Chạy tiếp.`,
      );
    }
    return new LlmRateLimitError(`Gemini giới hạn tốc độ hoặc hết hạn mức: ${msg}`, parseRetryAfterMs(err, msg));
  }
  if (
    status === 401 ||
    status === 403 ||
    (status === 400 && /api.?key|API_KEY_INVALID|not available on free/i.test(msg)) ||
    /API_KEY_INVALID|PERMISSION_DENIED|invalid api key|api key not valid/i.test(msg)
  ) {
    return new LlmUnavailableError('Gemini API key không hợp lệ hoặc model chưa mở quyền cho gói hiện tại. Kiểm tra key/model trong Cài đặt.');
  }
  if (status === 404 || /NOT_FOUND|is not found|does not exist/i.test(msg)) {
    return new LlmUnavailableError(
      `Model Gemini không tồn tại hoặc chưa mở quyền: ${model}. Nếu dùng Free Tier, chọn gói Tiết kiệm hoặc model gemini-3.5-flash-lite, gemini-3.8-flash, gemini-4-hydrogen trong Cài đặt.`,
    );
  }
  if (/SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST|SPII|content filter|từ chối/i.test(msg)) {
    return new LlmUnavailableError(`Gemini từ chối xử lý yêu cầu: ${msg}`);
  }
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /UNAVAILABLE|overloaded|Connection error|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i.test(msg)
  ) {
    return new LlmUnavailableError(`Không kết nối được Gemini API (${status ?? 'mạng'}): ${msg}`);
  }
  return err instanceof Error ? err : new Error(msg);
}

function readInteraction(res: GoogleGenAIInteraction, model: string): Omit<GeminiTurnResponse, 'inputTokens' | 'outputTokens'> {
  if (res.status === 'cancelled') {
    throw new LlmUnavailableError('Yêu cầu Gemini đã bị hủy.');
  }
  const steps = res.steps ?? [];
  const stepErr = steps.find((s): s is Interactions.ModelOutputStep => s.type === 'model_output' && Boolean(s.error))?.error;
  if (res.status === 'failed' || stepErr) {
    const msg = stepErr?.message || `Yêu cầu Gemini thất bại (trạng thái ${res.status}).`;
    throw classifyGeminiError(Object.assign(new Error(msg), { status: stepErr?.code }), model);
  }

  const functionCalls: GeminiTurnResponse['functionCalls'] = [];
  let text = '';
  for (const step of steps) {
    if (step.type === 'function_call') {
      functionCalls.push({ id: step.id, name: step.name, args: (step.arguments ?? {}) as Record<string, unknown> });
    } else if (step.type === 'model_output') {
      for (const item of step.content ?? []) {
        if (item.type === 'text' && typeof item.text === 'string') text += item.text;
      }
    }
  }
  if (!text && typeof res.output_text === 'string') text = res.output_text;

  if (!steps.length && res.output_text === undefined) {
    throw new LlmUnavailableError('Gemini không trả về kết quả nào.');
  }

  return {
    id: res.id,
    status: res.status,
    text,
    functionCalls,
    truncated: res.status === 'incomplete' || res.status === 'budget_exceeded',
  };
}

function readUsage(usage: Interactions.Usage | undefined): { inputTokens: number; outputTokens: number } {
  if (!usage) return { inputTokens: 0, outputTokens: 0 };
  const inputTokens = usage.total_input_tokens ?? usage.initial_input_tokens ?? 0;
  const baseOut = usage.total_output_tokens ?? 0;
  const thoughts = usage.total_thought_tokens ?? 0;
  // Interactions API có thể tính tách total_thought_tokens hoặc gộp sẵn trong total_output_tokens: kiểm tra tổng để tránh cộng đúp.
  const thoughtsExtra =
    thoughts > 0 && (usage.total_tokens === undefined || usage.total_tokens >= inputTokens + baseOut + thoughts) ? thoughts : 0;
  return { inputTokens, outputTokens: baseOut + thoughtsExtra };
}

export function createGeminiClient(apiKey: string): GeminiClientLike {
  return new GoogleGenAI({ apiKey });
}

export function toFunctionResultSteps(responses: Array<{ id: string; name: string; response: Record<string, unknown> }>): GeminiFunctionResultInput[] {
  return responses.map((r) => ({
    type: 'function_result',
    call_id: r.id,
    name: r.name,
    ...('error' in r.response ? { is_error: true } : {}),
    result: [{ type: 'text', text: JSON.stringify(r.response) }],
  }));
}

/** Gọi một lượt Interactions API có hỗ trợ `previous_interaction_id` và tool function calling (dùng cho CodeAgent). */
export async function generateGeminiTurn(req: GeminiTurnRequest): Promise<GeminiTurnResponse> {
  if (!req.apiKey && !req.client) {
    throw new LlmUnavailableError('Chưa có Gemini API key. Chạy lệnh "AIPSO: Đặt Gemini API key" hoặc đặt biến môi trường GEMINI_API_KEY.');
  }
  const client = req.client ?? createGeminiClient(req.apiKey);
  try {
    const res = await client.interactions.create(
      {
        model: req.model,
        input: req.input,
        ...(req.previousInteractionId ? { previous_interaction_id: req.previousInteractionId } : {}),
        system_instruction: req.system,
        store: true,
        tools: req.tools.length
          ? req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }))
          : undefined,
      },
      req.signal ? { signal: req.signal } : undefined,
    );
    const parsed = readInteraction(res, req.model);
    const usage = readUsage(res.usage);
    return { ...parsed, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
  } catch (err) {
    const status = typeof err === 'object' && err !== null && 'status' in err ? (err as { status?: unknown }).status : undefined;
    const msg = err instanceof Error ? err.message : String(err);
    if (req.previousInteractionId && status === 404 && /interaction/i.test(msg)) {
      throw new Error('no conversation found: phiên Gemini trên máy chủ đã hết hạn', { cause: err });
    }
    throw classifyGeminiError(err, req.model);
  }
}

/** Adapter gọi Google Gemini qua Interactions API mới nhất (`@google/genai >= 3.8.0`). */
export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini' as const;
  private readonly client: GeminiClientLike | null;

  constructor(readonly model: string, apiKey: string, client?: GeminiClientLike) {
    this.client = client ?? (apiKey ? createGeminiClient(apiKey) : null);
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    if (!this.client) {
      throw new LlmUnavailableError('Chưa có Gemini API key. Chạy lệnh "AIPSO: Đặt Gemini API key" hoặc đặt biến môi trường GEMINI_API_KEY.');
    }
    const input: Interactions.CreateModelInteractionParamsNonStreaming['input'] = req.images?.length
      ? [
          { type: 'text', text: req.user },
          ...req.images.map((img) => ({ type: 'image' as const, data: img.base64, mime_type: img.mediaType })),
        ]
      : req.user;

    try {
      const res = await this.client.interactions.create({
        model: this.model,
        input,
        system_instruction: req.system,
        generation_config: { max_output_tokens: req.maxTokens },
        store: false,
      });
      const parsed = readInteraction(res, this.model);
      const usage = readUsage(res.usage);
      return {
        text: parsed.text,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        ...(parsed.truncated ? { truncated: true } : {}),
      };
    } catch (err) {
      throw classifyGeminiError(err, this.model);
    }
  }
}
