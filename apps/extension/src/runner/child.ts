import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import {
  modelInfo,
  nextStep,
  presetsForMode,
  strongerModel,
  type AiRunConfig,
  ProjectFile,
  RunFile as RunFileSchema,
  STORE_PATHS,
  Ticket,
  STORE_SCHEMA_VERSION,
  type PipelineStep,
  type RunFile,
  type RunnerCommand,
  type RunnerMessage,
  type StepRecord,
} from '@aipso/contracts';
import {
  antigravityCodeAgent,
  aipsoTasks,
  claudeCodeAgent,
  cliSkillSource,
  DEFAULT_CONCURRENCY,
  demoTasks,
  geminiCodeAgent,
  llmCodeAgent,
  nodeShell,
  runTeam,
  type BuildRuntime,
  type CodeAgent,
  type G3Runtime,
  type TeamBudget,
  type TeamControl,
  type TeamResult,
  type TeamTask,
} from '@aipso/core/team';
import { hasAgyCli } from '@aipso/llm';
import { buildStarted, clearRescaffoldOk, loadBuildPlan, loadBuildRequest } from './build-input.js';
import { AipsoStore, AipsoStoreError } from '../store/aipso-store.js';
import { acquireLock } from '../store/lock.js';
import { createRunStore } from './run-store.js';
import { providerFactory, teamLlm, type ProviderFor } from './ai.js';
import { IpcLmProvider, type LmRequester } from './vscode-lm.js';
import { fsScaffoldWriter, loadTeamInput } from './team-input.js';

export type StartDeps = {
  send: (m: RunnerMessage) => void;
  control: TeamControl;
  /** Thời gian giả lập mỗi Agent giả làm việc. */
  delayMs?: number;
  now?: () => Date;
  /** Chỉ dùng khi test: đội việc thay cho bộ Agent giả, nguồn AI thay cho claude -p / API. */
  tasks?: TeamTask[];
  /** Chỉ dùng khi test: việc của bước build thêm vào pha 2. */
  buildTasks?: () => TeamTask[];
  providerFor?: ProviderFor;
  /** Cầu gọi `vscode.lm` qua Extension Host (khi dùng chế độ Antigravity mà máy chưa cài `agy`). */
  requestLm?: LmRequester;
};

const pad = (n: number) => String(n).padStart(2, '0');
function newRunId(d: Date): string {
  const day = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return `${day}-${time}-${randomBytes(2).toString('hex')}`;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Lần chạy trước dừng vì còn phiếu nghiêm trọng sau 2 vòng (cần người dùng quyết): bấm Chạy tiếp là chấp nhận phần còn lại.
 * Đóng các phiếu đang mở với resolution accepted để đội Agent đi tiếp, không sửa lại từ đầu.
 */
async function acceptLeftoverTickets(store: AipsoStore, now: () => Date): Promise<void> {
  const runs = await store.runIds();
  const last = runs.length ? await store.readJson(STORE_PATHS.run(runs.at(-1)!), RunFileSchema).catch(() => null) : null;
  if (last?.pauseReason !== 'tickets') return;
  for (const f of await store.list('issues')) {
    if (!f.endsWith('.json')) continue;
    const tk = await store.readJson(`issues/${f}`, Ticket).catch(() => null);
    if (tk?.status === 'open') await store.writeJson(`issues/${f}`, { ...tk, status: 'closed', resolution: 'accepted', closedAt: now().toISOString() });
  }
}

/** Chạy đội Agent trong tiến trình con: giữ run.lock, ghi run.json, steps.jsonl, project.json; gửi sự kiện lên extension. */
function codeAgentFor(model: string, ai: AiRunConfig, requestLm?: LmRequester, hasAgy = hasAgyCli()): CodeAgent {
  if (ai.mode === 'antigravity') {
    if (hasAgy || !requestLm) return antigravityCodeAgent({ defaultModel: model });
    return llmCodeAgent({ providerFor: (m) => new IpcLmProvider(m, requestLm), defaultModel: model });
  }
  const provider = modelInfo(model)?.provider;
  if (provider === 'gemini' || (ai.mode === 'gemini' && provider !== 'anthropic')) {
    return geminiCodeAgent({ apiKey: ai.geminiApiKey ?? '', defaultModel: model });
  }
  const mode = ai.mode === 'apiKey' || (provider === 'anthropic' && ai.mode === 'gemini') ? 'apiKey' : 'subscription';
  return claudeCodeAgent({ mode, apiKey: ai.apiKey });
}

/** Phần chạy thật của G3 (UC-18, UC-24): lệnh hệ thống và CodeAgent có công cụ, model theo cài đặt Agent sửa khung. */
export function g3RuntimeFor(projectDir: string, aipsoDir: string, ai: AiRunConfig, requestLm?: LmRequester): G3Runtime {
  return {
    shell: nodeShell(),
    codeAgent: codeAgentFor(ai.models.fix, ai, requestLm),
    projectDir,
    aipsoDir,
    fixModel: ai.models.fix,
    strongerModel: strongerModel(ai.models.fix) ?? presetsForMode(ai.mode).strongest.fix,
  };
}

/** Phần chạy thật của Build Agent (UC-19): CodeAgent có công cụ trong khung, model theo cài đặt Agent build. */
export function buildRuntimeFor(projectDir: string, aipsoDir: string, khungDir: string, ai: AiRunConfig, requestLm?: LmRequester): BuildRuntime {
  return {
    shell: nodeShell(),
    codeAgent: codeAgentFor(ai.models.build, ai, requestLm),
    projectDir,
    aipsoDir,
    khungDir,
    model: ai.models.build,
    strongerModel: strongerModel(ai.models.build) ?? presetsForMode(ai.mode).strongest.build,
  };
}

/** Ngân sách còn lại sau khi đã dùng `used` token và `elapsedMs` (không đặt thì không giới hạn). */
export function remainingBudget(b: TeamBudget | undefined, used: number, elapsedMs: number): TeamBudget | undefined {
  if (!b) return b;
  return {
    ...b,
    ...(b.maxTokens !== undefined ? { maxTokens: Math.max(0, b.maxTokens - used) } : {}),
    ...(b.maxMs !== undefined ? { maxMs: Math.max(0, b.maxMs - elapsedMs) } : {}),
  };
}

export async function startRun(cmd: Extract<RunnerCommand, { type: 'start' }>, deps: StartDeps): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const store = new AipsoStore(cmd.projectDir);
  let release: () => Promise<void>;
  try {
    await mkdir(store.root, { recursive: true });
    release = await acquireLock(store.root);
  } catch (e) {
    deps.send({ type: 'error', message: msg(e) });
    return;
  }
  try {
    let project = await store.readJson(STORE_PATHS.project, ProjectFile).catch((e: unknown) => {
      if (e instanceof AipsoStoreError && e.code === 'NOT_FOUND') return null;
      throw e;
    });
    if (!project) {
      if (!cmd.demo) throw new Error('Thư mục chưa có dự án AIPSO (.aipso/project.json).');
      project = {
        schemaVersion: STORE_SCHEMA_VERSION,
        id: randomUUID(),
        name: 'Chạy thử đội Agent',
        description: 'Dự án chạy thử đội Agent bằng Agent giả, không gọi AI, không tốn token.',
        aipsoVersion: 'chay-thu',
        createdAt: now().toISOString(),
        steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' },
      };
      await store.init(project);
    }
    let budget: TeamBudget | undefined;
    let leftoverTickets: 'pause' | 'accept' = 'pause';
    let ticketsSince: string | null = null;
    const request = cmd.demo && !deps.buildTasks ? null : await loadBuildRequest(store, now);
    /** Việc của đội Agent; withBuild: thêm bước build (pha 2) khi khung đã có blueprint.json. */
    let planTasks: (withBuild: boolean) => Promise<TeamTask[]>;
    if (cmd.demo) {
      const base = deps.tasks ?? demoTasks({ delayMs: deps.delayMs });
      planTasks = async (withBuild) => (withBuild && deps.buildTasks ? [...base, ...deps.buildTasks()] : base);
    } else {
      // Đội Agent thật (bản POC theo SRS): cần AI; đầu vào đọc từ .aipso/input/.
      if (!cmd.ai) throw new Error('Chưa cấu hình AI. Mở "Kiểm tra môi trường" để chọn gói Claude hoặc API key.');
      const ai = cmd.ai;
      const loaded = await loadTeamInput(store, project);
      budget = loaded.budget;
      // Agent tự quyết: phiếu nghiêm trọng còn lại sau 2 vòng được ghi nhận, đi tiếp. Vòng phiếu tính từ lần chốt M2 gần nhất.
      if (loaded.input.runMode === 'auto') leftoverTickets = 'accept';
      ticketsSince = loaded.input.answers?.confirmedAt ?? null;
      const rescaffold = { buildStarted: await buildStarted(store), rescaffoldOk: request?.rescaffoldOk ?? false };
      planTasks = async (withBuild) => {
        if (deps.tasks) return withBuild && deps.buildTasks ? [...deps.tasks, ...deps.buildTasks()] : deps.tasks;
        const plan = withBuild && request ? await loadBuildPlan(cmd.projectDir, store) : null;
        return aipsoTasks({ input: loaded.input, approvals: loaded.approvals, writer: fsScaffoldWriter(cmd.projectDir, store), packsDir: cmd.packsDir,
          // G3 chạy thật trên khung + Agent sửa khung (Claude Code / Gemini / Antigravity có công cụ, theo chế độ AI đang dùng).
          runtime: g3RuntimeFor(cmd.projectDir, store.root, ai, deps.requestLm),
          rescaffold,
          // Tìm skill trên skills.sh theo ý người dùng ở M1, lấy về thư mục tạm của dự án (S2-24).
          skills: cliSkillSource(join(store.root, 'tmp', 'skills')),
          // Build Agent (UC-19): chỉ khi người dùng yêu cầu và khung đã có blueprint.json.
          ...(plan && request ? { build: { request, plan: plan.plan, rt: buildRuntimeFor(cmd.projectDir, store.root, plan.khungDir, ai, deps.requestLm) } } : {}),
          // Agent UX/UI (FR-68): mockup, ảnh chụp và thư mục làm việc trong .aipso/design/ui của dự án.
          ...(cmd.skillsDir ? { ux: { skillsDir: cmd.skillsDir, uiDir: join(store.root, 'design', 'ui') } } : {}) });
      };
    }
    const tasks = await planTasks(false);
    await acceptLeftoverTickets(store, now);
    const stepOf = new Map<string, PipelineStep>(tasks.map((t) => [t.id, t.step]));
    const runId = newRunId(now());
    const run: RunFile = { id: runId, startedAt: now().toISOString(), finishedAt: null, status: 'running', fromStep: nextStep(project.steps) ?? 'analyze', tokensIn: 0, tokensOut: 0 };
    await store.writeJson(STORE_PATHS.run(runId), run);

    // Ghi file theo đúng thứ tự sự kiện.
    let queue = Promise.resolve();
    const enqueue = (f: () => Promise<void>) => {
      queue = queue.then(f);
    };
    const steps = { ...project.steps };
    // Có cấu hình AI thì nối cầu nối AI; mỗi lời gọi một dòng calls.jsonl (NFR-04).
    let pauseScreen: string | null = null;
    let scaffoldRan = false;
    const providerFor = deps.providerFor ?? (cmd.ai ? providerFactory(cmd.ai, { requestLm: deps.requestLm }) : undefined);
    const llm = cmd.ai ? teamLlm(cmd.ai, (r) => enqueue(() => store.appendJsonl(STORE_PATHS.calls(runId), r)), providerFor) : undefined;
    const phase = (ts: TeamTask[], untilStep: PipelineStep, concurrency?: number, phaseBudget = budget) => runTeam({
      llm,
      runId,
      tasks: ts,
      store: createRunStore(store),
      clock: { now: () => now().getTime(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
      untilStep,
      ...(concurrency ? { concurrency } : {}),
      budget: phaseBudget,
      leftoverTickets,
      ticketsSince,
      control: deps.control,
      onEvent: (e) => {
        deps.send({ type: 'event', event: e });
        if (e.kind === 'pause') pauseScreen = e.screen ?? null;
        if (e.kind === 'task.done' && e.taskId === 'scaffold') scaffoldRan = true;
        if (e.kind === 'step') {
          steps[e.step] = e.state;
          const snapshot = { ...project!, steps: { ...steps } };
          enqueue(() => store.writeJson(STORE_PATHS.project, snapshot));
        }
        if (e.kind === 'gate' && e.gateId) {
          const rec: StepRecord = { at: e.at, step: stepOf.get(e.taskId) ?? 'analyze', gate: e.gateId, passed: e.passed, durationMs: 0, note: e.problems.join('; ') };
          enqueue(() => store.appendJsonl(STORE_PATHS.steps(runId), rec));
        }
      },
    });
    const startedAt = now().getTime();
    let res: TeamResult = await phase(tasks, cmd.untilStep);
    const totals = { tokensIn: res.tokensIn, tokensOut: res.tokensOut };
    // Pha 2 (UC-19): khung xong và người dùng yêu cầu build → thêm bước build; việc đã xong được bỏ qua theo checkpoint.
    if (res.status === 'done' && request && cmd.untilStep !== 'build') {
      const withBuild = await planTasks(true);
      for (const t of withBuild) stepOf.set(t.id, t.step);
      if (withBuild.some((t) => t.step === 'build')) {
        // Ngân sách của người dùng tính cho cả lần chạy: pha 2 chỉ còn phần chưa dùng ở pha 1.
        const left = remainingBudget(budget, totals.tokensIn + totals.tokensOut, now().getTime() - startedAt);
        res = await phase(withBuild, 'build', request.mode === 'parallel' ? request.workers : DEFAULT_CONCURRENCY, left);
        totals.tokensIn += res.tokensIn;
        totals.tokensOut += res.tokensOut;
      }
    }
    if (scaffoldRan) await clearRescaffoldOk(store);
    await queue;
    await store.writeJson(STORE_PATHS.run(runId), { ...run, finishedAt: now().toISOString(), status: res.status, tokensIn: totals.tokensIn, tokensOut: totals.tokensOut, pauseReason: res.pauseReason, pauseScreen });
    if (cmd.keepRuns) await store.pruneRuns(cmd.keepRuns);
    deps.send({ type: 'done', status: res.status });
  } catch (e) {
    deps.send({ type: 'error', message: msg(e) });
  } finally {
    await release();
  }
}
