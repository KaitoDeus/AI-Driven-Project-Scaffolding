import { z } from 'zod';

/**
 * Bảng năng lực model (LLM_MODELS, FR-26): ID chính xác, cấp mạnh (dùng khi leo nấc "đổi model mạnh hơn" của FR-43),
 * context, output tối đa, giá USD trên 1 triệu token (để báo trước chi phí và Dashboard).
 */
export const LlmProviderKind = z.enum(['anthropic', 'gemini']);
export type LlmProviderKind = z.infer<typeof LlmProviderKind>;

export const AiMode = z.enum(['subscription', 'apiKey', 'gemini', 'antigravity']);
export type AiMode = z.infer<typeof AiMode>;

export const LLM_MODELS = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', tier: 1, contextTokens: 1_000_000, maxOutputTokens: 128_000, usdInPerM: 0.1, usdOutPerM: 0.5 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', tier: 2, contextTokens: 1_000_000, maxOutputTokens: 128_000, usdInPerM: 2, usdOutPerM: 10 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', tier: 3, contextTokens: 1_000_000, maxOutputTokens: 128_000, usdInPerM: 4, usdOutPerM: 20 },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', provider: 'anthropic', tier: 4, contextTokens: 1_000_000, maxOutputTokens: 128_000, usdInPerM: 8, usdOutPerM: 40 },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', provider: 'gemini', tier: 1, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 0.3, usdOutPerM: 2.5 },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', provider: 'gemini', tier: 2, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 0.75, usdOutPerM: 3.75 },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', provider: 'gemini', tier: 2, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 1.5, usdOutPerM: 7.5 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini', tier: 3, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 1.5, usdOutPerM: 7.5 },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini', tier: 4, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 3, usdOutPerM: 15 },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', provider: 'gemini', tier: 4, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 4, usdOutPerM: 20 },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'gemini', tier: 5, contextTokens: 1_048_576, maxOutputTokens: 65_536, usdInPerM: 4, usdOutPerM: 20 },
] as const;
export type LlmModel = (typeof LLM_MODELS)[number];

/** Agent dùng AI, mỗi Agent một Settings aipso.models.<agent>. Agent tổng, Scaffold, Validator không dùng LLM. */
export const LLM_AGENTS = ['extract', 'spec', 'domain', 'accept', 'critic', 'arch', 'design', 'ux', 'fix', 'build'] as const;
export const LlmAgent = z.enum(LLM_AGENTS);
export type LlmAgent = z.infer<typeof LlmAgent>;
export type AgentModels = Record<LlmAgent, string>;

export const MODEL_PRESET_IDS = ['saving', 'balanced', 'strongest'] as const;
export const ModelPreset = z.enum(MODEL_PRESET_IDS);
export type ModelPreset = z.infer<typeof ModelPreset>;

const H = 'claude-haiku-5-5';
const S = 'claude-sonnet-5-5';
const O = 'claude-opus-5-5';

/** Ba gói nhanh (FR-26), khớp mô tả trong Settings aipso.models.preset. Cân bằng trùng giá trị mặc định của Settings. */
export const MODEL_PRESETS: Record<ModelPreset, AgentModels> = {
  saving: { extract: H, spec: H, domain: H, accept: H, critic: S, arch: S, design: S, ux: S, fix: S, build: S },
  balanced: { extract: H, spec: S, domain: S, accept: S, critic: O, arch: O, design: S, ux: S, fix: S, build: S },
  strongest: { extract: H, spec: S, domain: S, accept: S, critic: O, arch: O, design: O, ux: O, fix: O, build: O },
};

const GL = 'gemini-3.5-flash-lite';
const GF = 'gemini-3.8-flash';
const GH = 'gemini-4-hydrogen';
const GN = 'gemini-4-neon';
const GC = 'gemini-4-carbon';

export const GEMINI_MODEL_PRESETS: Record<ModelPreset, AgentModels> = {
  saving: { extract: GL, spec: GL, domain: GL, accept: GL, critic: GF, arch: GF, design: GL, ux: GL, fix: GL, build: GL },
  balanced: { extract: GL, spec: GF, domain: GF, accept: GF, critic: GH, arch: GH, design: GF, ux: GF, fix: GF, build: GF },
  strongest: { extract: GF, spec: GF, domain: GF, accept: GF, critic: GH, arch: GH, design: GH, ux: GH, fix: GH, build: GH },
};

/** Gói nhanh cho Antigravity trên máy (agy CLI / vscode.lm): mặc định 4 Hydrogen hỗ trợ mọi gói Antigravity. */
export const ANTIGRAVITY_MODEL_PRESETS: Record<ModelPreset, AgentModels> = {
  saving: { extract: GH, spec: GH, domain: GH, accept: GH, critic: GH, arch: GH, design: GH, ux: GH, fix: GH, build: GH },
  balanced: { extract: GH, spec: GH, domain: GH, accept: GH, critic: GN, arch: GN, design: GH, ux: GH, fix: GH, build: GH },
  strongest: { extract: GH, spec: GH, domain: GH, accept: GH, critic: GC, arch: GC, design: GN, ux: GN, fix: GN, build: GN },
};

export function presetsForMode(mode: AiMode): Record<ModelPreset, AgentModels> {
  if (mode === 'antigravity') return ANTIGRAVITY_MODEL_PRESETS;
  return mode === 'gemini' ? GEMINI_MODEL_PRESETS : MODEL_PRESETS;
}

export function providerOfModel(id: string): LlmProviderKind | null {
  return modelInfo(id)?.provider ?? null;
}

/** Model từng Agent: gói nhanh (theo nguồn AI), rồi model người dùng tự đặt trong Settings đè lên. */
export function resolveModels(preset: ModelPreset, overrides: Partial<AgentModels>, mode: AiMode = 'subscription'): AgentModels {
  return { ...presetsForMode(mode)[preset], ...overrides };
}

export function modelInfo(id: string): LlmModel | undefined {
  return LLM_MODELS.find((m) => m.id === id);
}

export type ModelIssue = { agent: LlmAgent; level: 'error' | 'warning'; message: string };

/** Kiểm điều kiện model (FR-26, UC-02 5a): có lỗi thì không cho chạy và không tự đổi sang model khác. */
export function checkModels(models: AgentModels): ModelIssue[] {
  const issues: ModelIssue[] = [];
  for (const agent of LLM_AGENTS) {
    if (!modelInfo(models[agent])) {
      issues.push({ agent, level: 'error', message: `Model "${models[agent]}" của Agent ${agent} không có trong bảng năng lực LLM_MODELS` });
    }
  }
  if (models.critic === models.spec) {
    issues.push({ agent: 'critic', level: 'warning', message: 'Agent Phản biện đang dùng cùng model với Spec Agent; nên chọn model khác để tránh tự chấm cho mình' });
  }
  return issues;
}

/** Model cấp kế tiếp (cùng nhà cung cấp) cho nấc "đổi model mạnh hơn" (FR-43); null khi đã ở cấp cao nhất hoặc model lạ. */
export function strongerModel(id: string): string | null {
  const cur = modelInfo(id);
  if (!cur) return null;
  return LLM_MODELS.find((m) => m.provider === cur.provider && m.tier === cur.tier + 1)?.id ?? null;
}

/** Một lời gọi AI (NFR-04): model, phiên bản prompt, token. Không chứa nội dung prompt. Ghi ở runs/<id>/calls.jsonl. */
export const LlmCallRecord = z.object({
  at: z.iso.datetime(),
  taskId: z.string().min(1),
  agent: LlmAgent,
  provider: z.string().min(1),
  model: z.string().min(1),
  promptVersion: z.string().min(1),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
  cacheHit: z.boolean(),
  durationMs: z.number().int().nonnegative(),
});
export type LlmCallRecord = z.infer<typeof LlmCallRecord>;

/** Lần thử kết nối AI gần nhất (lệnh "AIPSO: Thử kết nối AI" hoặc nút trên M9). */
export const AiProbe = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running'), model: z.string() }),
  z.object({
    state: z.literal('ok'),
    model: z.string(),
    provider: z.string(),
    tokensIn: z.number().int().nonnegative(),
    tokensOut: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    reply: z.string(),
    at: z.iso.datetime(),
  }),
  z.object({ state: z.literal('error'), message: z.string(), at: z.iso.datetime() }),
]);
export type AiProbe = z.infer<typeof AiProbe>;

/** Khối "AI và model" trên M9 (UC-02 bước 5): nguồn AI, gói nhanh, model từng Agent kèm kết quả kiểm. Không chứa API key. */
export const AiStatus = z.object({
  mode: AiMode,
  preset: ModelPreset,
  apiKeySet: z.boolean(),
  geminiKeySet: z.boolean().optional(),
  agents: z.array(
    z.object({
      agent: LlmAgent,
      model: z.string(),
      /** preset: lấy từ gói nhanh; settings: người dùng tự đặt. */
      source: z.enum(['preset', 'settings']),
      level: z.enum(['ok', 'warning', 'error']),
      message: z.string().nullable(),
    }),
  ),
  /** Lỗi chặn chạy (model sai, thiếu key). */
  errors: z.array(z.string()),
  probe: AiProbe.nullable(),
});
export type AiStatus = z.infer<typeof AiStatus>;
