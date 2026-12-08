import { checkModels, LLM_AGENTS, modelInfo, ModelPreset, resolveModels, type AgentModels, type AiMode, type AiRunConfig, type AiStatus } from '@aipso/contracts';

/** Phần Settings "aipso" cần đọc; tách khỏi vscode để test. isSet: người dùng tự đặt (không phải giá trị mặc định). */
export interface SettingsReader {
  get<T>(key: string): T | undefined;
  isSet(key: string): boolean;
}

export interface AiConfigResult {
  /** undefined khi còn lỗi: không cho chạy (FR-26, UC-02 5a). */
  ai?: AiRunConfig;
  errors: string[];
  warnings: string[];
  /** Cho khối "AI và model" trên M9; không chứa API key. */
  status: Omit<AiStatus, 'probe'>;
}

export type StoredApiKeys = string | undefined | { anthropic?: string; gemini?: string };

/** Cấu hình AI cho bộ chạy (mục 7 SRS): chế độ, model từng Agent theo gói nhanh và Settings, API key tương ứng nhà cung cấp. */
export function readAiConfig(s: SettingsReader, storedKeys: StoredApiKeys, cacheDir: string): AiConfigResult {
  const keys = typeof storedKeys === 'string' || storedKeys === undefined ? { anthropic: storedKeys } : storedKeys;
  const anthropicKey = keys.anthropic?.trim() || undefined;
  const geminiKey = keys.gemini?.trim() || undefined;

  const rawMode = s.get<string>('ai.mode');
  const mode: AiMode = rawMode === 'apiKey' ? 'apiKey' : rawMode === 'gemini' ? 'gemini' : rawMode === 'antigravity' ? 'antigravity' : 'subscription';
  const preset = ModelPreset.catch('balanced').parse(s.get('models.preset'));
  const overrides: Partial<AgentModels> = {};
  for (const agent of LLM_AGENTS) {
    const v = s.get<string>(`models.${agent}`);
    if (s.isSet(`models.${agent}`) && v) overrides[agent] = v.trim();
  }
  const models = resolveModels(preset, overrides, mode);
  const issues = checkModels(models);
  const errors = issues.filter((i) => i.level === 'error').map((i) => i.message);
  const warnings = issues.filter((i) => i.level === 'warning').map((i) => i.message);

  const usesGemini = LLM_AGENTS.some((a) => modelInfo(models[a])?.provider === 'gemini');
  const usesAnthropic = LLM_AGENTS.some((a) => modelInfo(models[a])?.provider === 'anthropic');

  if (mode === 'apiKey' && !anthropicKey) errors.push('Chế độ AI là apiKey nhưng chưa có API key Anthropic. Chạy lệnh "AIPSO: Đặt API key".');
  if (mode === 'gemini' && !geminiKey) errors.push('Chế độ AI là Google Gemini nhưng chưa có Gemini API key. Chạy lệnh "AIPSO: Đặt Gemini API key".');
  if (mode !== 'gemini' && mode !== 'antigravity' && usesGemini && !geminiKey) {
    errors.push('Có Agent đang chọn model Gemini nhưng chưa có Gemini API key. Chạy lệnh "AIPSO: Đặt Gemini API key".');
  }
  if (mode === 'gemini' && usesAnthropic && !anthropicKey) {
    errors.push('Có Agent đang chọn model Claude ở chế độ Gemini nhưng chưa có API key Anthropic. Đổi sang model Gemini hoặc đặt API key Anthropic.');
  }

  const status: AiConfigResult['status'] = {
    mode,
    preset,
    apiKeySet: !!anthropicKey,
    geminiKeySet: !!geminiKey,
    agents: LLM_AGENTS.map((agent) => {
      const issue = issues.find((i) => i.agent === agent);
      return { agent, model: models[agent], source: agent in overrides ? 'settings' : 'preset', level: issue?.level ?? 'ok', message: issue?.message ?? null };
    }),
    errors,
  };
  if (errors.length) return { errors, warnings, status };
  const ai: AiRunConfig = { mode, models, cacheDir };
  if (anthropicKey && (mode === 'apiKey' || (mode === 'gemini' && usesAnthropic))) ai.apiKey = anthropicKey;
  if (geminiKey && (mode === 'gemini' || usesGemini)) ai.geminiApiKey = geminiKey;
  return { ai, errors, warnings, status };
}
