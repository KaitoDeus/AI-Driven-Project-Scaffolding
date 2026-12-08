import { ProjectInput } from '@aipso/blueprint';
import { z } from 'zod';

/** Contract request/response dùng chung web ↔ api (R-API-1). */

// Thông báo lỗi validate tiếng Việt cho cả web và api (cùng một bản zod – R-MONO-2)
z.config(z.locales.vi());

export const CreateProjectBody = ProjectInput;
export type CreateProjectBody = z.infer<typeof CreateProjectBody>;

export const ConfirmProjectBody = z.object({
  answers: z.record(z.string(), z.string()).default({}),
  /** Người dùng phải xác nhận đã đọc "không thể đổi stack sau khi tạo" (R-LOCK-1). */
  confirmStackLock: z.literal(true, { error: 'Cần xác nhận khóa stack' }),
});
export type ConfirmProjectBody = z.input<typeof ConfirmProjectBody>;

export const ProjectStatus = z.enum(['ANALYZING', 'ANALYZED', 'GENERATING', 'READY', 'FAILED', 'BUILDING', 'BUILT', 'BUILD_FAILED']);
export const RunStatus = z.enum(['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'BUDGET_EXCEEDED', 'CANCELLING', 'CANCELLED']);

/** Kết quả Build Agent (run kind = build) – lưu trong runs.report, không lộ đường dẫn máy. */
export const BuildStep = z.enum(['prepare', 'preflight', 'code', 'verify', 'start']);
export const BuildInfoDto = z.object({
  step: BuildStep,
  appUrl: z.string().nullable(),
  acceptance: z.object({ passed: z.number().int(), total: z.number().int() }).nullable(),
  tasks: z.object({ done: z.number().int(), total: z.number().int() }),
  costUsd: z.number().nullable(),
  numTurns: z.number().int().nullable(),
  resumable: z.boolean(),
  warnings: z.array(z.string()),
});
export type BuildInfoDto = z.infer<typeof BuildInfoDto>;
export const StartBuildBody = z.object({ resume: z.boolean().optional() });
export type StartBuildBody = z.infer<typeof StartBuildBody>;

export const IssueDto = z.object({ severity: z.enum(['error', 'warning']), check: z.string(), message: z.string() });
export const ReportDto = z.object({
  ok: z.boolean(),
  errors: z.number(),
  warnings: z.number(),
  issues: z.array(IssueDto),
  stats: z.record(z.string(), z.number()),
});

export const RunDto = z.object({
  id: z.string(),
  projectId: z.string(),
  kind: z.enum(['analyze', 'generate', 'build']),
  status: RunStatus,
  provider: z.string(),
  model: z.string(),
  packVersion: z.string().nullable(),
  report: ReportDto.nullable(),
  build: BuildInfoDto.nullable(),
  tokensIn: z.number(),
  tokensOut: z.number(),
  durationMs: z.number().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type RunDto = z.infer<typeof RunDto>;

export const ClarificationDto = z.object({ id: z.string(), question: z.string(), options: z.array(z.string()), default: z.string() });

export const AnalysisSummaryDto = z.object({
  summary: z.string(),
  requirements: z.array(z.object({ id: z.string(), title: z.string(), priority: z.string(), description: z.string() })),
  modules: z.array(z.object({ id: z.string(), name: z.string() })),
  clarifications: z.array(ClarificationDto),
});
export type AnalysisSummaryDto = z.infer<typeof AnalysisSummaryDto>;

export const StackDto = z.object({
  id: z.string(),
  label: z.string(),
  tier: z.number(),
  packId: z.string(),
  frontend: z.string(),
  backend: z.string(),
  available: z.boolean(),
});
export type StackDto = z.infer<typeof StackDto>;

export const ProjectDto = z.object({
  id: z.string(),
  name: z.string(),
  status: ProjectStatus,
  input: ProjectInput,
  stack: StackDto,
  stackLocked: z.boolean(),
  analysis: AnalysisSummaryDto.nullable(),
  answers: z.record(z.string(), z.string()).nullable(),
  error: z.string().nullable(),
  runs: z.array(RunDto),
  createdAt: z.string(),
});
export type ProjectDto = z.infer<typeof ProjectDto>;

export const ProjectListItemDto = ProjectDto.pick({ id: true, name: true, status: true, stackLocked: true, createdAt: true }).extend({ stackLabel: z.string() });
export type ProjectListItemDto = z.infer<typeof ProjectListItemDto>;

export const RunEventDto = z.object({ id: z.number(), type: z.string(), data: z.unknown(), createdAt: z.string() });
export type RunEventDto = z.infer<typeof RunEventDto>;

export const FileEntryDto = z.object({ path: z.string(), size: z.number() });
export type FileEntryDto = z.infer<typeof FileEntryDto>;

export const AgentStepDto = z.object({
  agent: z.string(), model: z.string(), promptVersion: z.string(), inputTokens: z.number(), outputTokens: z.number(),
  durationMs: z.number(), cached: z.boolean(), attempts: z.number(), status: z.string(),
});
export type AgentStepDto = z.infer<typeof AgentStepDto>;

export const ApiErrorDto = z.object({ statusCode: z.number(), message: z.string(), errors: z.record(z.string(), z.string()).optional() });
export type ApiErrorDto = z.infer<typeof ApiErrorDto>;

export type ReportDto = z.infer<typeof ReportDto>;

/* ------------------------------------------------------------ Dashboard chỉ số */
const Tok = z.object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative(), cacheRead: z.number().int().nonnegative(), cacheWrite: z.number().int().nonnegative(), total: z.number().int().nonnegative() });

/** Báo cáo do `scripts/aipso-report.mjs` của gói sinh ra gửi lên (schemaVersion 1). */
export const BuildReportBody = z.object({
  schemaVersion: z.literal(1),
  createdAt: z.string(),
  project: z.object({ slug: z.string().optional(), name: z.string().optional(), packId: z.string().optional(), aipsoRunId: z.string().optional() }).loose(),
  scope: z.object({ requirements: z.number(), endpoints: z.number(), pages: z.number(), tests: z.number() }),
  session: z.object({
    sessions: z.number().int(), start: z.string().nullable(), end: z.string().nullable(),
    wallMs: z.number().int().nonnegative(), activeMs: z.number().int().nonnegative(),
    prompts: z.number().int(), interventions: z.number().int().nonnegative(), askUser: z.number().int().nonnegative(),
  }),
  tokens: Tok.extend({ byModel: z.record(z.string(), Tok), main: Tok }),
  subagents: z.array(z.object({ type: z.string(), tokens: Tok, toolCalls: z.number().int(), durationMs: z.number() })).max(50),
  tools: z.object({ total: z.number().int(), byName: z.record(z.string(), z.number()) }),
  tasks: z.object({ total: z.number().int(), done: z.number().int(), perTask: z.array(z.object({ id: z.string(), minutes: z.number() })).max(200) }),
  acceptance: z.object({ total: z.number().int(), passed: z.number().int(), failed: z.number().int(), flaky: z.number().int(), skipped: z.number().int(), durationMs: z.number(), failedIds: z.array(z.string()).max(500) }).nullable(),
  checks: z.record(z.string(), z.object({ ok: z.boolean(), ms: z.number() })).nullable(),
  code: z.object({ filesChanged: z.number().int(), insertions: z.number().int(), deletions: z.number().int(), commits: z.number().int() }),
});
export type BuildReportBody = z.infer<typeof BuildReportBody>;

export const BuildReportDto = z.object({ id: z.string(), projectId: z.string(), projectName: z.string(), createdAt: z.string(), costUsd: z.number().nullable(), report: BuildReportBody });
export type BuildReportDto = z.infer<typeof BuildReportDto>;

export const AgentMetricDto = z.object({ agent: z.string(), calls: z.number(), avgMs: z.number(), inputTokens: z.number(), outputTokens: z.number(), cacheHitRate: z.number(), avgAttempts: z.number(), failures: z.number() });
export const GenerationMetricDto = z.object({
  runId: z.string(), projectId: z.string(), projectName: z.string(), createdAt: z.string(), status: z.string(), model: z.string(),
  durationMs: z.number().nullable(), tokensIn: z.number(), tokensOut: z.number(), costUsd: z.number().nullable(),
  requirements: z.number(), tests: z.number(), files: z.number(), validatorErrors: z.number(), validatorWarnings: z.number(),
});
export const MetricsSummaryDto = z.object({
  kpi: z.object({
    projects: z.number(), generations: z.number(), generationSuccessRate: z.number(),
    avgGenerationMs: z.number(), avgGenerationTokens: z.number(), totalGenerationTokens: z.number(), generationCostUsd: z.number().nullable(),
    cacheHitRate: z.number(), validatorCleanRate: z.number(),
    builds: z.number(), avgBuildMs: z.number(), avgBuildActiveMs: z.number(), avgBuildTokens: z.number(),
    avgAcceptanceRate: z.number().nullable(), zeroQuestionRate: z.number().nullable(), avgTasksDoneRate: z.number().nullable(),
    avgMinutesPerRequirement: z.number().nullable(), avgTokensPerRequirement: z.number().nullable(),
  }),
  agents: z.array(AgentMetricDto),
  generations: z.array(GenerationMetricDto),
  builds: z.array(BuildReportDto),
  daily: z.array(z.object({ day: z.string(), generations: z.number(), tokens: z.number(), builds: z.number() })),
  pricesConfigured: z.boolean(),
});
export type MetricsSummaryDto = z.infer<typeof MetricsSummaryDto>;
export type AgentMetricDto = z.infer<typeof AgentMetricDto>;
export type GenerationMetricDto = z.infer<typeof GenerationMetricDto>;
export * from './extension/index.js';
