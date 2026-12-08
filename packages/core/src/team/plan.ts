import { ESCALATION_LEVELS, PIPELINE_STEPS, type EscalationLevel, type PipelineStep } from '@aipso/contracts';
import type { TeamTask } from './types';

/** Lần thử → nấc làm lại (FR-43): lần 1 normal, 2–3 fix-from-log, 4 root-cause, 5 stronger-model, từ 6 split. */
export const LEVEL_TABLE: ReadonlyArray<{ from: number; level: EscalationLevel }> = [
  { from: 1, level: 'normal' },
  { from: 2, level: 'fix-from-log' },
  { from: 4, level: 'root-cause' },
  { from: 5, level: 'stronger-model' },
  { from: 6, level: 'split' },
];
/** Mỗi việc nhận tối đa bấy nhiêu vòng phiếu (FR-62). */
export const MAX_TICKET_ROUNDS = 2;
/** Số việc chạy cùng lúc (Design tối đa 4 lời gọi, FR-27). */
export const DEFAULT_CONCURRENCY = 4;
/** Chờ khi gặp 429 mà lỗi không nói thời gian. */
export const RATE_LIMIT_WAIT_MS = 60_000;

// Bảo đảm bảng nấc dùng đủ các nấc đã khai báo.
if (LEVEL_TABLE.length !== ESCALATION_LEVELS.length) throw new Error('LEVEL_TABLE lệch ESCALATION_LEVELS');

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanError';
  }
}

export function producerOf(tasks: TeamTask[]): Map<string, TeamTask> {
  return new Map(tasks.map((t) => [t.output.kind, t]));
}

/** Đầu vào thật của một việc trong kế hoạch: đầu vào bắt buộc + đầu vào không bắt buộc có việc làm ra. */
export function inputsIn(t: TeamTask, outs: { has(kind: string): boolean }): string[] {
  return [...t.inputs, ...(t.optionalInputs ?? []).filter((k) => outs.has(k) && !t.inputs.includes(k))];
}

/** Kiểm kế hoạch: không trùng mã, không trùng đầu ra (song song có khóa), đầu vào có người làm, không vòng. */
export function validatePlan(tasks: TeamTask[]): void {
  const ids = new Set<string>();
  const outs = new Set<string>();
  for (const t of tasks) {
    if (ids.has(t.id)) throw new PlanError(`Trùng mã việc ${t.id}`);
    ids.add(t.id);
    if (outs.has(t.output.kind)) throw new PlanError(`Hai việc cùng ghi artifact ${t.output.kind}`);
    outs.add(t.output.kind);
  }
  for (const t of tasks) for (const k of t.inputs) if (!outs.has(k)) throw new PlanError(`Việc ${t.id} cần artifact ${k} nhưng không việc nào làm ra`);
  const prod = producerOf(tasks);
  const done = new Set<string>();
  let left = [...tasks];
  while (left.length) {
    const ready = left.filter((t) => inputsIn(t, outs).every((k) => done.has(prod.get(k)!.id)));
    if (!ready.length) throw new PlanError(`Phụ thuộc vòng: ${left.map((t) => t.id).join(', ')}`);
    for (const t of ready) done.add(t.id);
    left = left.filter((t) => !done.has(t.id));
  }
}

function children(tasks: TeamTask[]): Map<string, TeamTask[]> {
  const m = new Map<string, TeamTask[]>(tasks.map((t) => [t.id, []]));
  const prod = producerOf(tasks);
  for (const t of tasks) for (const k of inputsIn(t, prod)) {
    const p = prod.get(k);
    if (p) m.get(p.id)!.push(t);
  }
  return m;
}

/** Mọi việc phía sau (trực tiếp hoặc gián tiếp) của một việc. */
export function downstreamOf(tasks: TeamTask[], id: string): string[] {
  const ch = children(tasks);
  const seen = new Set<string>();
  const stack = [...(ch.get(id) ?? [])];
  while (stack.length) {
    const t = stack.pop()!;
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    stack.push(...(ch.get(t.id) ?? []));
  }
  return [...seen];
}

/** Đường găng: chuỗi phụ thuộc phía sau dài hơn chạy trước; bằng nhau thì bước sớm hơn, rồi thứ tự trong mảng. */
export function criticalOrder(tasks: TeamTask[]): string[] {
  const ch = children(tasks);
  const memo = new Map<string, number>();
  const depth = (t: TeamTask): number => {
    const c = memo.get(t.id);
    if (c !== undefined) return c;
    const d = 1 + Math.max(0, ...(ch.get(t.id) ?? []).map(depth));
    memo.set(t.id, d);
    return d;
  };
  const stepIdx = (s: PipelineStep) => PIPELINE_STEPS.indexOf(s);
  return tasks
    .map((t, i) => ({ t, i, d: depth(t) }))
    .sort((a, b) => b.d - a.d || stepIdx(a.t.step) - stepIdx(b.t.step) || a.i - b.i)
    .map((x) => x.t.id);
}

/** Giữ các việc thuộc bước không sau untilStep. */
export function inScope(tasks: TeamTask[], untilStep: PipelineStep): TeamTask[] {
  const max = PIPELINE_STEPS.indexOf(untilStep);
  return tasks.filter((t) => PIPELINE_STEPS.indexOf(t.step) <= max);
}
