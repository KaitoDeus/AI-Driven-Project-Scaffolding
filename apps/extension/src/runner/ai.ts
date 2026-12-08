import { modelInfo, type AiRunConfig, type LlmCallRecord, type RunnerMessage } from '@aipso/contracts';
import { createTeamLlm } from '@aipso/core/team';
import { AnthropicProvider, AntigravityCliProvider, ClaudeCodeProvider, FileCache, GeminiProvider, hasAgyCli, type LlmProvider } from '@aipso/llm';
import { IpcLmProvider, type LmRequester } from './vscode-lm.js';

export type ProviderFor = (model: string) => LlmProvider;

export interface ProviderFactoryOptions {
  requestLm?: LmRequester;
  hasAgy?: boolean;
}

/**
 * Nguồn AI theo aipso.ai.mode và model đang gọi:
 * - antigravity: dùng Antigravity CLI (`agy`) đã đăng nhập trên máy, hoặc cầu `vscode.lm` của editor nếu chưa cài `agy`.
 * - gemini: dùng Gemini API key.
 * - apiKey / subscription: Claude qua API key hoặc Claude Code CLI.
 */
export function providerFactory(ai: AiRunConfig, opts: ProviderFactoryOptions = {}): ProviderFor {
  return (model) => {
    if (ai.mode === 'antigravity') {
      const useCli = opts.hasAgy ?? hasAgyCli();
      if (!useCli && opts.requestLm) return new IpcLmProvider(model, opts.requestLm);
      return new AntigravityCliProvider({ model });
    }
    const provider = modelInfo(model)?.provider;
    if (provider === 'gemini' || (ai.mode === 'gemini' && provider !== 'anthropic')) {
      return new GeminiProvider(model, ai.geminiApiKey ?? '');
    }
    if (ai.mode === 'apiKey' || (provider === 'anthropic' && ai.mode === 'gemini')) {
      return new AnthropicProvider(model, ai.apiKey ?? '');
    }
    return new ClaudeCodeProvider({ model });
  };
}

/** Cầu nối AI của một lần chạy: cache ở globalStorage/llm-cache, mỗi lời gọi một bản ghi. */
export function teamLlm(ai: AiRunConfig, onCall: (r: LlmCallRecord) => void, providerFor: ProviderFor = providerFactory(ai)) {
  return createTeamLlm({ models: ai.models, providerFor, cache: new FileCache(ai.cacheDir), onCall });
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Thử kết nối AI: 1 lời gọi ngắn bằng model của Agent Trích xuất (model rẻ), không dùng cache để chắc chắn gọi thật. */
export async function probeAi(
  ai: AiRunConfig,
  send: (m: RunnerMessage) => void,
  providerOrOpts: ProviderFor | ProviderFactoryOptions = providerFactory(ai),
): Promise<void> {
  const providerFor = typeof providerOrOpts === 'function' ? providerOrOpts : providerFactory(ai, providerOrOpts);
  let rec: LlmCallRecord | undefined;
  const llm = createTeamLlm({ models: ai.models, providerFor, onCall: (r) => { rec = r; } });
  try {
    const res = await llm(
      { promptVersion: 'probe.v1', system: 'Bạn đang được kiểm tra kết nối. Chỉ trả lời đúng hai chữ: OK', user: 'Kiểm tra kết nối', maxTokens: 1024 },
      { agent: 'extract', taskId: 'probe', level: 'normal' },
    );
    send({ type: 'probe', model: rec?.model ?? ai.models.extract, provider: rec?.provider ?? '', tokensIn: res.tokensIn, tokensOut: res.tokensOut, durationMs: rec?.durationMs ?? 0, reply: res.text.trim().slice(0, 200) });
  } catch (e) {
    send({ type: 'error', message: msg(e) });
  }
}
