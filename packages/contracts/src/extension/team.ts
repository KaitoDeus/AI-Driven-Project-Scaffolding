import { z } from 'zod';
import { GateId, PipelineStep, StepState, type StepStates } from './steps.js';

/** Các Agent của đội (SRS mục 2.2). Tên khớp Settings aipso.models.*; orchestrator là Agent tổng (không dùng LLM). */
export const AGENT_IDS = ['orchestrator', 'extract', 'spec', 'domain', 'accept', 'critic', 'arch', 'design', 'ux', 'scaffold', 'validator', 'fix', 'build'] as const;
export const AgentId = z.enum(AGENT_IDS);
export type AgentId = z.infer<typeof AgentId>;

/** Nấc làm lại mạnh dần (FR-43). */
export const ESCALATION_LEVELS = ['normal', 'fix-from-log', 'root-cause', 'stronger-model', 'split'] as const;
export const EscalationLevel = z.enum(ESCALATION_LEVELS);
export type EscalationLevel = z.infer<typeof EscalationLevel>;

export const Hash = z.string().regex(/^[0-9a-f]{64}$/);

const IsoDate = z.iso.datetime();
const Int = z.number().int().nonnegative();

/** Phần đầu của mọi artifact: ai làm ra, từ đầu vào nào (mã băm), mã băm của chính dữ liệu. */
export const ArtifactMeta = z.object({
  kind: z.string().min(1),
  owner: AgentId,
  schemaVersion: z.number().int().min(1),
  inputs: z.record(z.string(), Hash),
  hash: Hash,
  runId: z.string().min(1),
  producedAt: IsoDate,
});
export type ArtifactMeta = z.infer<typeof ArtifactMeta>;

/** Artifact trong .aipso/: { meta, data }. */
export function artifactOf<T extends z.ZodType>(schema: T) {
  return z.object({ meta: ArtifactMeta, data: schema });
}

/** Phiếu: Agent (hoặc worker module) báo lỗi cho chủ sở hữu dữ liệu sửa tại nguồn. Lưu ở .aipso/issues/<id>.json. */
export const Ticket = z.object({
  id: z.string().regex(/^T-\d{3,}$/),
  scope: z.enum(['agent', 'module']),
  fromAgent: AgentId,
  toAgent: AgentId,
  fromModule: z.string().min(1).nullable(),
  toModule: z.string().min(1).nullable(),
  artifact: z.string().min(1),
  severity: z.enum(['critical', 'major', 'minor']),
  title: z.string().min(1),
  detail: z.string(),
  status: z.enum(['open', 'closed']),
  /** Cách đóng: fixed (Agent sở hữu sửa xong), accepted (hết vòng sửa, ghi nhận để đi tiếp). Dự án cũ không có. */
  resolution: z.enum(['fixed', 'accepted']).optional(),
  /** Số vòng sửa tối đa riêng của phiếu (Phản biện: 1); không có thì theo Agent tổng. */
  maxRounds: z.number().int().positive().optional(),
  round: Int,
  createdAt: IsoDate,
  closedAt: IsoDate.nullable(),
});
export type Ticket = z.infer<typeof Ticket>;

/**
 * ai: lỗi AI không sửa được bằng làm lại (chưa đăng nhập, sai key, model không dùng được).
 * review: chờ người dùng xác nhận hoặc duyệt (M2 chức năng và câu hỏi, điểm duyệt thiết kế, FR-42).
 */
export const PauseReason = z.enum(['user', 'budget', 'tickets', 'ai', 'review']);
export type PauseReason = z.infer<typeof PauseReason>;

export const TeamRunStatus = z.enum(['done', 'paused', 'failed']);
export type TeamRunStatus = z.infer<typeof TeamRunStatus>;

const base = { seq: z.number().int().min(1), at: IsoDate, runId: z.string().min(1) };
const ev = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) => z.object({ ...base, kind: z.literal(kind), ...shape });

/** Sự kiện tiến độ của Agent tổng: chỉ dùng để vẽ M3, không ghi ra file. */
export const TeamEvent = z.discriminatedUnion('kind', [
  ev('run.start', { untilStep: PipelineStep }),
  ev('plan', { order: z.array(z.string()), concurrency: z.number().int().min(1) }),
  ev('task.skip', { taskId: z.string(), agent: AgentId, step: PipelineStep }),
  ev('task.start', { taskId: z.string(), agent: AgentId, step: PipelineStep, attempt: z.number().int().min(1), level: EscalationLevel }),
  ev('task.done', { taskId: z.string(), durationMs: Int, hash: Hash }),
  ev('task.fail', { taskId: z.string(), reason: z.string() }),
  /** Tiến độ trong một việc dài (Build Agent: nhánh, vòng sửa, đang ghép). */
  ev('task.progress', { taskId: z.string(), note: z.string() }),
  ev('gate', { taskId: z.string(), gateId: GateId.nullable(), passed: z.boolean(), problems: z.array(z.string()) }),
  ev('retry', { taskId: z.string(), attempt: z.number().int().min(1), level: EscalationLevel, reason: z.string() }),
  ev('call', { taskId: z.string(), tokensIn: Int, tokensOut: Int, cacheHit: z.boolean() }),
  ev('ticket.open', { ticket: Ticket }),
  ev('ticket.route', { ticketId: z.string(), toTask: z.string() }),
  ev('ticket.close', { ticketId: z.string() }),
  ev('ratelimit', { taskId: z.string(), waitMs: Int }),
  ev('concurrency', { from: z.number().int().min(1), to: z.number().int().min(1) }),
  ev('pause', { reason: PauseReason, detail: z.string().optional(), screen: z.string().optional(), resumeAt: IsoDate.optional() }),
  ev('step', { step: PipelineStep, state: StepState }),
  ev('run.end', { status: TeamRunStatus, tokensIn: Int, tokensOut: Int, durationMs: Int }),
]);
export type TeamEvent = z.infer<typeof TeamEvent>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Sự kiện trước khi Agent tổng gán seq, at, runId. */
export type TeamEventInput = DistributiveOmit<TeamEvent, 'seq' | 'at' | 'runId'>;

export const TaskState = z.enum(['waiting', 'running', 'done', 'skipped', 'retrying', 'failed']);
export type TaskState = z.infer<typeof TaskState>;

/** tokensIn/Out, calls, cacheHits: cộng dồn mọi lần thử của việc trong lần chạy này (M3: token vào, ra, cache). */
export const TaskView = z.object({
  agent: AgentId,
  step: PipelineStep,
  state: TaskState,
  attempt: Int,
  level: EscalationLevel,
  durationMs: Int,
  tokensIn: Int,
  tokensOut: Int,
  calls: Int,
  cacheHits: Int,
  /** Tiến độ mới nhất trong việc (task.progress). */
  note: z.string().optional(),
  /** Giờ bắt đầu lần thử hiện tại (M3 đếm thời gian trực tiếp khi đang làm). */
  startedAt: z.string().optional(),
});
export type TaskView = z.infer<typeof TaskView>;

/** Một dòng "Vừa xong" ở M3: việc xong, làm lại, phiếu mở, kết quả cổng. */
export const RecentItem = z.object({
  at: IsoDate,
  kind: z.enum(['done', 'retry', 'ticket', 'gate']),
  agent: AgentId.nullable(),
  taskId: z.string().nullable(),
  detail: z.string(),
});
export type RecentItem = z.infer<typeof RecentItem>;
/** Số dòng "Vừa xong" giữ lại. */
export const RECENT_MAX = 6;

/** Trạng thái đội Agent để vẽ M3; gộp từ dòng TeamEvent bằng reduceTeam. */
export const TeamSnapshot = z.object({
  runId: z.string().nullable(),
  status: z.enum(['idle', 'running', 'paused', 'done', 'failed']),
  steps: z.object({ analyze: StepState, design: StepState, scaffold: StepState, build: StepState }),
  tasks: z.record(z.string(), TaskView),
  tickets: z.array(Ticket),
  gates: z.partialRecord(GateId, z.boolean()),
  tokens: Int,
  tokensIn: Int,
  tokensOut: Int,
  calls: Int,
  cacheHits: Int,
  pauseReason: PauseReason.nullable(),
  /** Lời nhắn người dùng cần làm gì để chạy tiếp. */
  pauseDetail: z.string().nullable(),
  /** Màn người dùng cần mở để chạy tiếp (khi pauseReason = review). */
  pauseScreen: z.string().nullable(),
  /** Hết hạn mức gói Claude: giờ mở lại (ISO), extension tự chạy tiếp lúc đó. Bản cũ không có. */
  pauseResumeAt: IsoDate.nullable().default(null),
  /** Giờ bắt đầu lần chạy (M3: thời gian đã chạy). */
  startedAt: IsoDate.nullable().default(null),
  /** M3 "Vừa xong", mới nhất trước. */
  recent: z.array(RecentItem).default([]),
});
export type TeamSnapshot = z.infer<typeof TeamSnapshot>;

export function emptySnapshot(): TeamSnapshot {
  const steps: StepStates = { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' };
  return { runId: null, status: 'idle', steps, tasks: {}, tickets: [], gates: {}, tokens: 0, tokensIn: 0, tokensOut: 0, calls: 0, cacheHits: 0, pauseReason: null, pauseDetail: null, pauseScreen: null, pauseResumeAt: null, startedAt: null, recent: [] };
}

const NO_TOKENS = { tokensIn: 0, tokensOut: 0, calls: 0, cacheHits: 0 };

/** Hàm thuần: trả snapshot mới, không sửa snapshot đầu vào. */
export function reduceTeam(s: TeamSnapshot, e: TeamEvent): TeamSnapshot {
  const next: TeamSnapshot = { ...s, runId: e.runId, tasks: { ...s.tasks }, tickets: [...s.tickets], gates: { ...s.gates }, steps: { ...s.steps } };
  const note = (r: Omit<RecentItem, 'at'>) => {
    next.recent = [{ at: e.at, ...r }, ...(s.recent ?? [])].slice(0, RECENT_MAX);
  };
  const patch = (id: string, p: Partial<TaskView>) => {
    const cur = next.tasks[id];
    if (cur) next.tasks[id] = { ...cur, ...p };
  };
  switch (e.kind) {
    case 'run.start':
      next.status = 'running';
      next.startedAt = e.at;
      next.pauseReason = null;
      next.pauseDetail = null;
      next.pauseScreen = null;
      next.pauseResumeAt = null;
      break;
    case 'task.skip':
      next.tasks[e.taskId] = { agent: e.agent, step: e.step, state: 'skipped', attempt: 0, level: 'normal', durationMs: 0, ...NO_TOKENS };
      break;
    case 'task.start':
      next.status = 'running';
      {
        const cur = next.tasks[e.taskId];
        const kept = cur ? { tokensIn: cur.tokensIn, tokensOut: cur.tokensOut, calls: cur.calls, cacheHits: cur.cacheHits } : NO_TOKENS;
        next.tasks[e.taskId] = { agent: e.agent, step: e.step, state: 'running', attempt: e.attempt, level: e.level, durationMs: cur?.durationMs ?? 0, ...kept, startedAt: e.at };
      }
      break;
    case 'task.done':
      patch(e.taskId, { state: 'done', durationMs: e.durationMs });
      note({ kind: 'done', agent: next.tasks[e.taskId]?.agent ?? null, taskId: e.taskId, detail: '' });
      break;
    case 'task.fail':
      patch(e.taskId, { state: 'failed' });
      break;
    case 'task.progress':
      patch(e.taskId, { note: e.note });
      break;
    case 'retry':
      patch(e.taskId, { state: 'retrying', attempt: e.attempt, level: e.level });
      note({ kind: 'retry', agent: next.tasks[e.taskId]?.agent ?? null, taskId: e.taskId, detail: `lần ${e.attempt}: ${e.reason.slice(0, 160)}` });
      break;
    case 'gate':
      if (e.gateId) {
        next.gates[e.gateId] = e.passed;
        note({ kind: 'gate', agent: null, taskId: e.taskId, detail: `${e.gateId} ${e.passed ? 'đạt' : 'trượt'}` });
      }
      break;
    case 'call':
      next.tokens = s.tokens + e.tokensIn + e.tokensOut;
      next.tokensIn = s.tokensIn + e.tokensIn;
      next.tokensOut = s.tokensOut + e.tokensOut;
      next.calls = s.calls + 1;
      next.cacheHits = s.cacheHits + (e.cacheHit ? 1 : 0);
      {
        const cur = next.tasks[e.taskId];
        if (cur) patch(e.taskId, { tokensIn: cur.tokensIn + e.tokensIn, tokensOut: cur.tokensOut + e.tokensOut, calls: cur.calls + 1, cacheHits: cur.cacheHits + (e.cacheHit ? 1 : 0) });
      }
      break;
    case 'ticket.open':
      next.tickets = [...next.tickets.filter((t) => t.id !== e.ticket.id), e.ticket];
      note({ kind: 'ticket', agent: e.ticket.fromAgent, taskId: null, detail: `${e.ticket.title.slice(0, 160)} → ${e.ticket.toAgent}` });
      break;
    case 'ticket.close':
      next.tickets = next.tickets.map((t) => (t.id === e.ticketId ? { ...t, status: 'closed' } : t));
      break;
    case 'pause':
      next.pauseReason = e.reason;
      next.pauseDetail = e.detail ?? null;
      next.pauseScreen = e.screen ?? null;
      next.pauseResumeAt = e.resumeAt ?? null;
      break;
    case 'step':
      next.steps[e.step] = e.state;
      break;
    case 'run.end':
      next.status = e.status;
      break;
    default:
      break;
  }
  return next;
}
