import { z } from 'zod';
import { AiMode, LLM_MODELS, LlmAgent, ModelPreset } from './models.js';
import { UsageLimits } from './usage.js';

const MODEL_IDS = LLM_MODELS.map((m) => m.id) as [string, ...string[]];

/**
 * M12 Cài đặt: một thay đổi người dùng làm trên màn (ghi Settings aipso.* phạm vi người dùng, không ghi bí mật).
 * model: value null = bỏ model tự đặt, Agent về theo gói nhanh.
 */
export const SettingsPatch = z.discriminatedUnion('key', [
  z.object({ key: z.literal('ai.mode'), value: AiMode }),
  z.object({ key: z.literal('models.preset'), value: ModelPreset }),
  z.object({ key: z.literal('model'), agent: LlmAgent, value: z.enum(MODEL_IDS).nullable() }),
  /** Mọi Agent về theo gói nhanh. */
  z.object({ key: z.literal('models.reset') }),
  z.object({ key: z.literal('workers'), value: z.number().int().min(1).max(6) }),
  z.object({ key: z.literal('backup.maxRuns'), value: z.number().int().min(1).max(200) }),
  z.object({ key: z.literal('backup.maxMB'), value: z.number().int().min(50).max(10_000) }),
  z.object({ key: z.literal('update.check'), value: z.boolean() }),
]);
export type SettingsPatch = z.infer<typeof SettingsPatch>;

/** Dữ liệu M12 (ngoài AiStatus gửi riêng qua ai.status): bảng model, gói nhanh, giá trị Settings hiện tại. */
export const SettingsView = z.object({
  models: z.array(z.object({ id: z.string(), label: z.string(), provider: z.enum(['anthropic', 'gemini']).optional(), tier: z.number().int(), usdInPerM: z.number(), usdOutPerM: z.number() })),
  presets: z.record(ModelPreset, z.record(LlmAgent, z.string())),
  presetsByMode: z.record(AiMode, z.record(ModelPreset, z.record(LlmAgent, z.string()))).optional(),
  workers: z.number().int().min(1),
  backup: z.object({ maxRuns: z.number().int(), maxMB: z.number().int() }),
  limits: UsageLimits,
  updateCheck: z.boolean(),
  /** Đăng nhập GitHub của editor (không xin quyền, chỉ hỏi im lặng). */
  githubSignedIn: z.boolean(),
});
export type SettingsView = z.infer<typeof SettingsView>;
