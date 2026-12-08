import {
  assembleBlueprint, findCombo, FIXTURES, testBatches,
  type Blueprint, type DataDesign, type FixtureName, type InterfaceDesign, type ProjectInput, type RequirementAnalysis, type TestPlan,
} from '@aipso/blueprint';
import { OutputTruncatedError } from '@aipso/llm';
import type { z } from 'zod';
import { dataAgent, interfaceAgent, requirementAgent, testAgent, type AgentDeps } from './agents';
import { generatePackage, type GenerateResult } from './generate';
import { runDag } from './orchestrator';
import { loadComposedPack } from './packs';
import { validateBlueprint } from './validate';

export type PipelineEvent =
  | { type: 'phase'; phase: string; message: string }
  | { type: 'agent-start'; agent: string }
  | { type: 'agent-done'; agent: string; ms: number }
  | { type: 'correction'; agent: string; round: number; issues: number }
  | { type: 'log'; message: string };

export interface PipelineOptions {
  packsDir?: string;
  onEvent?: (e: PipelineEvent) => void | Promise<void>;
  maxCorrections?: number;
  /** false = tạm tắt Test Agent (theo mentor: làm bộ Agent build web trước). Mặc định true. */
  testAgent?: boolean;
}

/** Đầu ra dựng sẵn cho MockProvider (chế độ chạy mẫu). */
export function mockResponses(name: FixtureName = 'ecommerce'): Record<string, unknown> {
  const f = FIXTURES[name];
  const { defaults, api, endpoints, ui, pages, auth } = f.iface;
  const out: Record<string, unknown> = { requirement: f.analysis, data: f.data, 'interface-api': { defaults, api, endpoints }, 'interface-ui': { ui, pages, auth } };
  for (const batch of testBatches(f.analysis.requirements.map((r) => r.id))) {
    out[`test:${batch.join(',')}`] = { tests: f.tests.tests.filter((t) => batch.includes(t.scope)) };
  }
  return out;
}

/** Bước 1: Requirement Agent → phân tích + câu hỏi làm rõ (trước khi khóa stack). */
export async function analyzeProject(deps: AgentDeps, input: ProjectInput, opts: PipelineOptions = {}): Promise<z.input<typeof RequirementAnalysis>> {
  findCombo(input.frontend, input.backend); // R-CATALOG: chỉ tổ hợp trong danh mục
  await opts.onEvent?.({ type: 'agent-start', agent: 'requirement' });
  const started = Date.now();
  const analysis = await requirementAgent(deps, input);
  await opts.onEvent?.({ type: 'agent-done', agent: 'requirement', ms: Date.now() - started });
  return analysis;
}

export interface DesignResult {
  blueprint: Blueprint;
  parts: { data: z.input<typeof DataDesign>; iface: z.input<typeof InterfaceDesign>; tests: z.input<typeof TestPlan> };
}

/** Bước 2: các Agent thiết kế theo Dependency Graph → Blueprint đã khóa stack, có vòng tự sửa giới hạn. */
export async function designProject(
  deps: AgentDeps,
  args: { input: ProjectInput; analysis: z.input<typeof RequirementAnalysis>; answers: Record<string, string> },
  opts: PipelineOptions = {},
): Promise<DesignResult> {
  const combo = findCombo(args.input.frontend, args.input.backend);
  const pack = loadComposedPack(combo.packId, opts.packsDir);
  const state: Partial<DesignResult['parts']> = {};
  const batches = testBatches(args.analysis.requirements.map((r) => r.id));

  const withTests = opts.testAgent !== false;
  if (!withTests) state.tests = { tests: [] };

  await opts.onEvent?.({ type: 'phase', phase: 'design', message: 'Các Agent thiết kế theo Dependency Graph' });
  if (!withTests) await opts.onEvent?.({ type: 'log', message: 'Test Agent đang tắt – gói không có test nghiệm thu' });
  await runDag(
    [
      { id: 'data', deps: [], run: async () => { state.data = await dataAgent(deps, args.input, args.analysis, args.answers); } },
      { id: 'interface', deps: ['data'], run: async () => { state.iface = await interfaceAgent(deps, args.input, args.analysis, state.data!, args.answers, pack.urls); } },
      // Test Agent chạy song song theo lô yêu cầu (mỗi lô ≤ 4 yêu cầu + 1 lô SEC)
      ...(withTests ? [{ id: 'test', deps: ['interface'], run: async () => { state.tests = await runTestBatches(deps, args.analysis, state.data!, state.iface!, batches); } }] : []),
    ],
    state,
    {
      onStart: (id) => opts.onEvent?.({ type: 'agent-start', agent: id }),
      onDone: (id, ms) => opts.onEvent?.({ type: 'agent-done', agent: id, ms }),
    },
  );

  const build = () => assembleBlueprint({ input: args.input, analysis: args.analysis, answers: args.answers, data: state.data!, iface: state.iface!, tests: state.tests!, packVersion: pack.version });
  let blueprint = build();

  // Reviewer + Self-Correction: chỉ sửa phần test, tối đa N vòng (QUY-TAC: giới hạn vòng sửa)
  const max = withTests ? (opts.maxCorrections ?? 2) : 0;
  for (let round = 1; round <= max; round += 1) {
    const testIssues = validateBlueprint(blueprint).filter((i) => i.severity === 'error' && /^(test|phủ|đặt-tên)/.test(i.check));
    if (!testIssues.length) break;
    await opts.onEvent?.({ type: 'correction', agent: 'test', round, issues: testIssues.length });
    // Chỉ làm lại lô có lỗi (lỗi nhắc tới mã yêu cầu của lô); không xác định được → làm lại tất cả
    const hit = batches.filter((b) => testIssues.some((i) => b.some((id) => i.message.includes(id))));
    const redo = hit.length ? hit : batches;
    const keep = state.tests!.tests.filter((t) => !redo.some((b) => b.includes(t.scope)));
    const fixed = await runTestBatches(deps, args.analysis, state.data!, state.iface!, redo, testIssues.map((i) => `- ${i.message}`).join('\n'));
    state.tests = { tests: dedupeTestIds([...keep, ...fixed.tests]) };
    blueprint = build();
  }
  return { blueprint, parts: { data: state.data!, iface: state.iface!, tests: state.tests! } };
}

async function runTestBatches(
  deps: AgentDeps,
  analysis: z.input<typeof RequirementAnalysis>,
  data: z.input<typeof DataDesign>,
  iface: z.input<typeof InterfaceDesign>,
  batches: string[][],
  feedback?: string,
): Promise<z.input<typeof TestPlan>> {
  const parts = (await Promise.all(batches.map((b) => runSplitOnTruncation(b, (part) => testAgent(deps, analysis, data, iface, part, feedback))))).flat();
  // Gộp theo thứ tự yêu cầu → blueprint tất định dù các lô xong theo thứ tự khác nhau
  const order = [...analysis.requirements.map((r) => r.id), 'SEC'];
  const tests = parts.flatMap((p) => p.tests).sort((a, b) => order.indexOf(a.scope) - order.indexOf(b.scope));
  return { tests: dedupeTestIds(tests) };
}

/**
 * Model hay đánh số test api và e2e riêng (cả hai bắt đầu AT-R01-01) → id trùng. Giữ test đầu tiên,
 * test trùng sau nhận số trống kế tiếp trong cùng scope. Tất định theo thứ tự; không trùng thì giữ nguyên.
 */
export function dedupeTestIds<T extends { id: string; scope: string }>(tests: T[]): T[] {
  const used = new Set(tests.map((t) => t.id));
  const seen = new Set<string>();
  const next: Record<string, number> = {};
  return tests.map((t) => {
    if (!seen.has(t.id)) { seen.add(t.id); return t; }
    let n = next[t.scope] ?? 1;
    let id: string;
    do { id = `AT-${t.scope}-${String(n).padStart(2, '0')}`; n += 1; } while (used.has(id));
    next[t.scope] = n;
    used.add(id);
    seen.add(id);
    return { ...t, id };
  });
}

/**
 * Chạy 1 lô; nếu đầu ra bị cắt (lô quá lớn so với giới hạn token) thì chia đôi và chạy từng nửa (R-LLM-SCALE).
 * Lô 1 yêu cầu vẫn bị cắt thì ném lỗi. Kết quả giữ thứ tự yêu cầu trong lô.
 */
export async function runSplitOnTruncation<T>(batch: string[], run: (part: string[]) => Promise<T>): Promise<T[]> {
  try {
    return [await run(batch)];
  } catch (e) {
    const truncated = e instanceof OutputTruncatedError || (e as Error | undefined)?.name === 'OutputTruncatedError';
    if (!truncated || batch.length < 2) throw e;
    const mid = Math.ceil(batch.length / 2);
    const halves = await Promise.all([batch.slice(0, mid), batch.slice(mid)].map((h) => runSplitOnTruncation(h, run)));
    return halves.flat();
  }
}

/** Bước 3: sinh gói (không dùng LLM). */
export async function buildPackage(blueprint: Blueprint, opts: PipelineOptions = {}): Promise<GenerateResult> {
  await opts.onEvent?.({ type: 'phase', phase: 'render', message: 'Renderer · Test Compiler · Prompt Assembler · Validator' });
  return generatePackage(blueprint, { packsDir: opts.packsDir });
}
