import type { RunnerCommand, RunnerMessage } from '@aipso/contracts';
import { LlmRateLimitError, LlmUnavailableError, type CompletionRequest, type CompletionResult, type LlmProvider } from '@aipso/llm';

export type LmRequestMsg = Extract<RunnerMessage, { type: 'lm.request' }>;
export type LmReplyCmd = Extract<RunnerCommand, { type: 'lm.reply' }>;
export type LmRequester = (req: Omit<LmRequestMsg, 'type' | 'id'>) => Promise<LmReplyCmd>;

export interface LmChatLike {
  readonly id: string;
  readonly name: string;
  readonly vendor: string;
  readonly family: string;
  sendRequest(messages: unknown[], options?: { justification?: string }): PromiseLike<{ text: AsyncIterable<string> }>;
  countTokens?(text: string): PromiseLike<number>;
}

export interface LmHostApi {
  selectChatModels?: () => PromiseLike<readonly LmChatLike[]>;
  createUserMessage?: (content: unknown[]) => unknown;
  createTextPart?: (text: string) => unknown;
  createImagePart?: (data: Uint8Array, mimeType: string) => unknown;
}

const isGeminiLike = (m: LmChatLike) => /gemini|google|antigravity/i.test(`${m.vendor} ${m.family} ${m.id} ${m.name}`);

export function pickLmModel(models: readonly LmChatLike[], want: string): LmChatLike | undefined {
  if (!models.length) return undefined;
  const exact = models.find((m) => m.id === want || m.family === want);
  if (exact) return exact;
  const slug = want.replace(/^(gemini|claude)-/, '').toLowerCase();
  if (slug) {
    const partial = models.find((m) => `${m.id} ${m.family} ${m.name}`.toLowerCase().includes(slug));
    if (partial) return partial;
  }
  return models.find(isGeminiLike) ?? models[0];
}

export async function handleVscodeLmRequest(lm: LmHostApi | undefined, req: LmRequestMsg): Promise<LmReplyCmd> {
  if (!lm?.selectChatModels) {
    return {
      type: 'lm.reply',
      id: req.id,
      ok: false,
      errorKind: 'unavailable',
      message: 'Editor hiện tại chưa hỗ trợ API vscode.lm và máy chưa cài Antigravity CLI (agy). Cài bằng: powershell -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex".',
    };
  }
  let models: readonly LmChatLike[];
  try {
    models = await lm.selectChatModels();
  } catch (e) {
    return { type: 'lm.reply', id: req.id, ok: false, errorKind: 'unavailable', message: `Không đọc được model từ editor (vscode.lm): ${e instanceof Error ? e.message : String(e)}` };
  }
  const chosen = pickLmModel(models, req.model);
  if (!chosen) {
    return {
      type: 'lm.reply',
      id: req.id,
      ok: false,
      errorKind: 'unavailable',
      message: 'Chưa cài Antigravity CLI (agy) và editor chưa có model trong vscode.lm. Chạy: powershell -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex" rồi chạy "agy" để đăng nhập, hoặc chọn Google Gemini (API key).',
    };
  }

  const promptText = req.system.trim() ? `<system_instructions>\n${req.system}\n</system_instructions>\n\n${req.user}` : req.user;
  const parts: unknown[] = [lm.createTextPart ? lm.createTextPart(promptText) : promptText];
  if (req.images?.length && lm.createImagePart) {
    for (const img of req.images) {
      parts.push(lm.createImagePart(Buffer.from(img.base64, 'base64'), img.mediaType));
    }
  }
  const messages = [lm.createUserMessage ? lm.createUserMessage(parts) : { role: 1, content: parts }];

  try {
    const res = await chosen.sendRequest(messages, { justification: 'AIPSO: chạy Agent AI trực tiếp qua model đang đăng nhập trong editor.' });
    let text = '';
    for await (const chunk of res.text) text += chunk;
    const est = (s: string) => Math.max(1, Math.ceil(s.length / 3.5));
    const inputTokens = chosen.countTokens ? await Promise.resolve(chosen.countTokens(promptText)).catch(() => est(promptText)) : est(promptText);
    const outputTokens = chosen.countTokens ? await Promise.resolve(chosen.countTokens(text)).catch(() => est(text)) : est(text);
    return {
      type: 'lm.reply',
      id: req.id,
      ok: true,
      text,
      inputTokens: Math.max(0, Math.round(inputTokens)),
      outputTokens: Math.max(0, Math.round(outputTokens)),
      provider: 'vscode-lm',
      model: chosen.id,
    };
  } catch (e) {
    const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : '';
    const msg = e instanceof Error ? e.message : String(e);
    if (/NoPermissions|Blocked|NotFound/i.test(code) || /permission|blocked|consent/i.test(msg)) {
      return { type: 'lm.reply', id: req.id, ok: false, errorKind: 'unavailable', message: `Editor từ chối truy cập model vscode.lm (${code || 'quyền'}): ${msg}` };
    }
    if (/429|rate.?limit|quota/i.test(msg)) {
      return { type: 'lm.reply', id: req.id, ok: false, errorKind: 'rate', message: `Model vscode.lm giới hạn tốc độ: ${msg}` };
    }
    return { type: 'lm.reply', id: req.id, ok: false, errorKind: 'error', message: msg };
  }
}

/** Provider LLM đi qua cầu IPC từ tiến trình con tới `vscode.lm` trong Extension Host. */
export class IpcLmProvider implements LlmProvider {
  readonly name = 'vscode-lm' as const;
  constructor(
    readonly model: string,
    private readonly requestLm: LmRequester,
  ) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const reply = await this.requestLm({
      model: this.model,
      system: req.system,
      user: req.user,
      maxTokens: req.maxTokens,
      ...(req.images?.length ? { images: req.images } : {}),
    });
    if (!reply.ok) {
      const m = reply.message || 'vscode.lm lỗi không xác định';
      if (reply.errorKind === 'rate') throw new LlmRateLimitError(m);
      if (reply.errorKind === 'unavailable') throw new LlmUnavailableError(m);
      throw new Error(m);
    }
    return {
      text: reply.text ?? '',
      inputTokens: reply.inputTokens ?? 0,
      outputTokens: reply.outputTokens ?? 0,
    };
  }
}
