import { z } from 'zod';
import { GateId, PipelineStep, StepStates } from './steps.js';

/** Đổi cấu trúc file trong .aipso/ thì tăng số này và viết hàm chuyển dữ liệu. */
export const STORE_SCHEMA_VERSION = 1;

const IsoDate = z.iso.datetime();
const Int = z.number().int().nonnegative();

/** .aipso/project.json */
export const ProjectFile = z.object({
  schemaVersion: z.literal(STORE_SCHEMA_VERSION),
  id: z.uuid(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(4000),
  aipsoVersion: z.string().min(1),
  createdAt: IsoDate,
  steps: StepStates,
});
export type ProjectFile = z.infer<typeof ProjectFile>;

export const Feature = z.object({
  id: z.string().regex(/^F\d{2,}$/),
  name: z.string().trim().min(1),
  description: z.string(),
  module: z.string().min(1),
  priority: z.enum(['Must', 'Should', 'Could']),
  /** srs: chức năng có trong tài liệu yêu cầu; extra: chức năng bổ trợ Spec đề xuất ở mức hỏi Nâng cao (không bao giờ là Must). */
  origin: z.enum(['srs', 'extra']).optional(),
});
export type Feature = z.infer<typeof Feature>;

/** .aipso/input/features.json – không giới hạn số chức năng. */
export const FeatureList = z.object({ features: z.array(Feature) });
export type FeatureList = z.infer<typeof FeatureList>;

/**
 * .aipso/input/answers.json: người dùng xác nhận ở M2 (câu trả lời làm rõ và khóa stack, FR-04, FR-06).
 * proposalHash: đề xuất đã xem; Spec Agent đề xuất lại thì phải xác nhận lại.
 */
export const Answers = z.object({
  answers: z.record(z.string(), z.string()),
  stackLocked: z.boolean(),
  proposalHash: z.string(),
  confirmedAt: IsoDate,
  /** Skill người dùng chọn cài vào khung ở M2 (id owner/repo@skill); không có = dùng skill AIPSO đề xuất. */
  skills: z.array(z.string()).optional(),
});
export type Answers = z.infer<typeof Answers>;

/** .aipso/runs/<id>/run.json */
export const RunFile = z.object({
  id: z.string().min(1),
  startedAt: IsoDate,
  finishedAt: IsoDate.nullable(),
  status: z.enum(['running', 'done', 'paused', 'failed']),
  fromStep: PipelineStep,
  tokensIn: Int,
  tokensOut: Int,
  /** Lý do tạm dừng (giống PauseReason); lần chạy cũ không có. Chạy tiếp sau "tickets" là người dùng chấp nhận phiếu còn lại. */
  pauseReason: z.enum(['user', 'budget', 'tickets', 'ai', 'review']).nullable().optional(),
  /** Màn người dùng cần mở để chạy tiếp (M2, M3, M11) khi pauseReason = review; lần chạy cũ không có. */
  pauseScreen: z.string().nullable().optional(),
});
export type RunFile = z.infer<typeof RunFile>;

/** Một dòng của .aipso/runs/<id>/steps.jsonl */
export const StepRecord = z.object({
  at: IsoDate,
  step: PipelineStep,
  gate: GateId.nullable(),
  passed: z.boolean(),
  durationMs: Int,
  note: z.string(),
});
export type StepRecord = z.infer<typeof StepRecord>;

/** Một dòng của .aipso/runs/<id>/events.jsonl (không lên git). */
export const RunEvent = z.object({
  at: IsoDate,
  agent: z.string().min(1),
  kind: z.enum(['start', 'progress', 'done', 'error', 'log']),
  message: z.string(),
});
export type RunEvent = z.infer<typeof RunEvent>;

/** .aipso/metrics/summary.json */
export const MetricsSummary = z.object({
  runs: Int,
  lastRunId: z.string().nullable(),
  totalTokens: Int,
  totalDurationMs: Int,
  interventions: Int,
});
export type MetricsSummary = z.infer<typeof MetricsSummary>;

/** Đường dẫn tương đối trong .aipso/ */
export const STORE_PATHS = {
  project: 'project.json',
  readme: 'README.md',
  topic: 'input/topic.json',
  features: 'input/features.json',
  answers: 'input/answers.json',
  runOptions: 'input/run-options.json',
  /** Yêu cầu build (BuildRequest). */
  buildRequest: 'input/build.json',
  /** Hướng giao diện chọn ở M11. */
  uiChoice: 'input/ui-choice.json',
  /** Mẫu kiến trúc người dùng chọn ở M3 (ghi đè mẫu code chấm cao nhất). */
  archChoice: 'input/arch-choice.json',
  /** Yêu cầu sửa giao diện bằng lời ở M11, mỗi dòng một yêu cầu. */
  uiRequests: 'input/ui-requests.jsonl',
  /** Bản chép loại hệ thống trong bộ tri thức lúc tạo dự án (M10); Spec Agent dùng. */
  knowledge: 'input/knowledge.json',
  /** Repo GitHub đã tạo và lần đẩy gần nhất (M5), không có token. */
  github: 'github.json',
  /** Tài liệu yêu cầu người dùng đưa vào (UC-04 bước 3). */
  docs: 'input/docs',
  metrics: 'metrics/summary.json',
  lock: 'run.lock',
  tmp: 'tmp',
  run: (id: string) => `runs/${id}/run.json`,
  steps: (id: string) => `runs/${id}/steps.jsonl`,
  events: (id: string) => `runs/${id}/events.jsonl`,
  /** Mỗi lời gọi AI một dòng LlmCallRecord (NFR-04). */
  calls: (id: string) => `runs/${id}/calls.jsonl`,
  report: (id: string) => `runs/${id}/report.json`,
  module: (name: string) => `modules/${name}/module.json`,
  /** Phần build đang dở (BuildProgress). */
  buildProgress: (part: string) => `modules/${part}/progress.json`,
  /** Phiếu (kiểu Ticket trong team.ts). */
  issue: (id: string) => `issues/${id}.json`,
} as const;

export const STORE_DIRS = ['input', 'spec', 'design', 'modules', 'issues', 'requests', 'runs', 'metrics', 'tmp'] as const;

/** Nội dung .aipso/.gitignore */
export const STORE_GITIGNORE = ['runs/*/events.jsonl', 'tmp/', 'run.lock'] as const;
