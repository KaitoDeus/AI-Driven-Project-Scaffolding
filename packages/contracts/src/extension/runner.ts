import { z } from 'zod';
import { AiMode, LlmAgent } from './models.js';
import { PipelineStep } from './steps.js';
import { TeamRunStatus, TeamEvent } from './team.js';

/** Ảnh gửi qua IPC cho Host LM (khi chạy qua vscode.lm của editor). */
export const IpcImage = z.object({
  mediaType: z.enum(['image/png', 'image/jpeg']),
  base64: z.string(),
});

/**
 * Cấu hình AI extension gửi cho tiến trình con (mục 7 SRS). API key chỉ đi qua IPC, không ghi ra file hay log.
 * models: model đã chốt cho từng Agent (gói nhanh + Settings), đã qua checkModels.
 */
export const AiRunConfig = z
  .object({
    mode: AiMode,
    apiKey: z.string().min(1).optional(),
    geminiApiKey: z.string().min(1).optional(),
    models: z.record(LlmAgent, z.string().min(1)),
    /** globalStorage/llm-cache */
    cacheDir: z.string().min(1),
  })
  .refine((a) => a.mode !== 'apiKey' || !!a.apiKey, { message: 'Chế độ apiKey cần API key', path: ['apiKey'] })
  .refine((a) => a.mode !== 'gemini' || !!a.geminiApiKey, { message: 'Chế độ gemini cần Gemini API key', path: ['geminiApiKey'] });
export type AiRunConfig = z.infer<typeof AiRunConfig>;

/** Extension → tiến trình con của bộ chạy (IPC). */
export const RunnerCommand = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), projectDir: z.string().min(1), untilStep: PipelineStep, demo: z.boolean(), ai: AiRunConfig.optional(),
    /** Thư mục skill thiết kế đóng gói trong .vsix; có thì bật Agent UX/UI (FR-68). */
    skillsDir: z.string().min(1).optional(),
    /** Giữ bấy nhiêu lần chạy mới nhất trong runs/ (dự án chạy thử trong globalStorage, theo aipso.backup.maxRuns). */
    keepRuns: z.number().int().min(1).optional(),
    /** Thư mục stack-packs đóng gói kèm .vsix (đội Agent thật cần để dựng khung). */
    packsDir: z.string().min(1).optional() }),
  z.object({ type: z.literal('pause') }),
  /** Thử kết nối AI: 1 lời gọi ngắn bằng model của Agent Trích xuất. */
  z.object({ type: z.literal('probe'), ai: AiRunConfig }),
  /** Extension trả kết quả gọi vscode.lm về cho tiến trình con. */
  z.object({
    type: z.literal('lm.reply'),
    id: z.string().min(1),
    ok: z.boolean(),
    text: z.string().optional(),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    provider: z.string().optional(),
    model: z.string().optional(),
    errorKind: z.enum(['unavailable', 'rate', 'error']).optional(),
    message: z.string().optional(),
  }),
]);
export type RunnerCommand = z.infer<typeof RunnerCommand>;

/** Tiến trình con của bộ chạy → extension (IPC). */
export const RunnerMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('event'), event: TeamEvent }),
  z.object({ type: z.literal('done'), status: TeamRunStatus }),
  z.object({ type: z.literal('error'), message: z.string() }),
  z.object({
    type: z.literal('probe'),
    model: z.string(),
    provider: z.string(),
    tokensIn: z.number().int().nonnegative(),
    tokensOut: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    reply: z.string(),
  }),
  /** Tiến trình con nhờ extension gọi vscode.lm (khi chưa có agy CLI trên máy). */
  z.object({
    type: z.literal('lm.request'),
    id: z.string().min(1),
    model: z.string().min(1),
    system: z.string(),
    user: z.string(),
    maxTokens: z.number().int().positive(),
    images: z.array(IpcImage).optional(),
  }),
]);
export type RunnerMessage = z.infer<typeof RunnerMessage>;
