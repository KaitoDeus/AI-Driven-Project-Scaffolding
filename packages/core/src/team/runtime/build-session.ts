import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BuildProgress, G3_STEP_LABEL, type BuildPartResult, type G4Report } from '@aipso/contracts';
import type { BuildPart } from '../../assemble/modules';
import { AiUnavailableError, AwaitUserError, RateLimitError } from '../types';
import type { CodeAgent } from './code-agent';
import { fixViolations } from './fix-guard';
import { G3Blocked } from './g3-checks';
import type { Git } from './git';
import type { Shell } from './shell';
import { appendDecisions, BUILD_FORBIDDEN, orchestratorOnly, parseBuildVerdict, tickTasks, zoneViolations } from './zones';

/** File môi trường bị gitignore mà G4 dùng: Agent không được đổi (vd. trỏ DATABASE_URL sang chỗ khác). */
const ENV_FILES = ['.env', 'backend/.env', 'frontend/.env'];

/** Vòng sửa của một phần build; "Agent tự quyết" thêm 1 vòng model mạnh hơn (FR-43), như G3. */
export const BUILD_FIX_ROUNDS = 2;
const SESSION_MS = 60 * 60_000;
/*
 * Phiên mới (như /clear) chỉ mở ở ranh giới task: phần nhiều task (nền tảng T01–T03) làm mỗi task một phiên, xong task
 * này (Agent báo done, không vi phạm) mới mở phiên mới cho task kế, kèm danh sách file đã đổi và giả định. Không bao
 * giờ cắt phiên giữa một task: chưa xong hoặc G4 lỗi thì luôn tiếp đúng phiên để Agent nhớ mình vừa làm gì.
 */

/** Tiến độ phần đang dở (.aipso/modules/<phần>/progress.json): chạy tiếp đúng phiên Claude Code sau khi tạm dừng. */
export interface ProgressStore {
  load(): Promise<BuildProgress | null>;
  /** Ghi gộp vào bản đang có. */
  update(p: Partial<BuildProgress>): Promise<void>;
  clear(): Promise<void>;
}

export function fileProgress(path: string): ProgressStore {
  const load = async () => {
    try {
      return BuildProgress.parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      return null;
    }
  };
  return {
    load,
    async update(p) {
      const cur = await load();
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify({ sessionId: null, base: '', round: 0, worktree: null, branch: null, stash: null, assumptions: [], step: 0, ...cur, ...p }, null, 2), 'utf8');
    },
    async clear() {
      rmSync(path, { force: true });
    },
  };
}

export interface BuildSessionInput {
  /** Thư mục làm: khung (lần lượt) hoặc worktree của module (song song). */
  dir: string;
  part: BuildPart;
  mode: 'sequential' | 'parallel';
  agent: CodeAgent;
  shell: Shell;
  git: Git;
  /** Quyền lấy từ .claude/settings.json của khung + cấm riêng của build. */
  permissions: { allow: string[]; deny: string[] };
  progress: ProgressStore;
  model?: string;
  strongerModel?: string;
  runMode: 'auto' | 'review';
  logDir: string;
  signal?: AbortSignal;
  note(s: string): void;
  commitMessage: string;
  /** 'main': tick TASKS.md, ghi DECISIONS.md, commit tại dir. 'branch': chỉ commit (song song: hàng ghép ghi trên nhánh chính). */
  finalize: 'main' | 'branch';
  /** G4 sau mỗi lượt (song song: G4 tĩnh trong worktree; G4 thật chạy sau khi ghép). */
  g4(dir: string): Promise<G4Report>;
  /** Phản hồi cho lượt đầu (hàng ghép gửi log G4 sau ghép, danh sách file xung đột). */
  feedback?: string;
  /**
   * Song song: Agent tổng áp file chung trên nhánh chính rồi ghép nhánh chính vào worktree. Trả base mới (HEAD nhánh
   * chính sau khi sửa) để kiểm diff không tính phần vừa ghép vào; null nếu không áp được.
   */
  onShared?(reqs: { path: string; why: string }[]): Promise<string | null>;
  /** Prompt lượt đầu thay cho prompt task (phiên ngắn sửa file chung). */
  prompt?: string;
  /** File được sửa thêm ngoài vùng ở lần này (file xung đột khi ghép). */
  extraZone?: string[];
  timeoutMs?: number;
  /** Token của từng lượt Claude Code (Agent tổng cộng vào tổng và ngân sách). */
  onTokens?(tokensIn: number, tokensOut: number): void;
  /** Gói ngữ cảnh của phần này trong khung (docs/build/<phần>.md) nếu Agent tổng đã ghi. */
  brief?: string | null;
}

const integrationOf = (p: BuildPart) => p.key === 'integration';
const zoneText = (p: BuildPart) => (p.restricted && p.zone.length ? p.zone.map((z) => `\`${z}\``).join(', ') : 'không giới hạn thư mục (trừ file cấm)');
/**
 * Quy tắc chung của mọi phiên build, gửi qua system prompt: giống hệt nhau ở mọi phần, mọi lượt tiếp tục (phần đầu được
 * cache), và không mất khi Claude Code tự nén hội thoại dài. Phần riêng của từng phần nằm ở prompt lượt đầu.
 */
export const BUILD_SYSTEM = [
  'Bạn là Build Agent của AIPSO, làm việc trong thư mục khung project. Quy tắc bắt buộc (AIPSO kiểm diff bằng code, file vi phạm bị hoàn tác):',
  '- KHÔNG git commit, KHÔNG tick docs/TASKS.md, KHÔNG ghi DECISIONS.md: AIPSO tự làm sau khi kiểm. Giả định ghi vào "assumptions" của dòng JSON cuối.',
  '- KHÔNG sửa acceptance/, PROMPT.md, CONSTITUTION.md, backend/prisma/schema.prisma, playwright.config.ts, package-lock.json, docs/build/, docs/mockups/.',
  '- KHÔNG đổi dependencies, scripts, jest trong package.json; KHÔNG npm install gói mới, --force, db:reset.',
  '- Không hỏi lại người dùng: tự quyết theo PROMPT.md mục 3 và ghi giả định.',
  'Giữ ngữ cảnh gọn:',
  '- Đọc gói ngữ cảnh docs/build/<phần>.md trước. Cần thêm thì Grep đúng tiêu đề hoặc đoạn cần, không đọc lại cả file dài.',
  '- Lệnh kiểm có output dài (npm run build, npm test, npm run lint, npm run typecheck): chạy kèm "2>&1 | tail -n 60"; cần thêm thì chạy lại với tail dài hơn hoặc grep đúng lỗi.',
  '- Không in lại nội dung file vừa sửa; không chạy lại lệnh đã đạt khi không sửa gì liên quan.',
].join('\n');

/** Lệnh đọc output được thêm vào quyền của phiên build (để lọc log). */
export const LOG_TOOLS = ['Bash(tail:*)', 'Bash(head:*)', 'Bash(grep:*)'];

const VERDICT = 'Kết thúc câu trả lời bằng MỘT dòng JSON duy nhất: {"done":true,"assumptions":["vấn đề | quyết định | căn cứ"],"needShared":[{"path":"đường/dẫn","why":"lý do"}]} (done=false nếu task chưa xong).';

/**
 * Prompt lượt đầu của một phần build. Phần nhiều task: `step` là task làm trong phiên này (mỗi task một phiên), `done`
 * là file các task trước đã đổi.
 */
export function buildPrompt(part: BuildPart, mode: 'sequential' | 'parallel', brief?: string | null, task?: { step: number; done: string[]; assumptions: string[] }): string {
  const ids = part.taskIds.join(', ');
  const integ = integrationOf(part);
  const id = task ? part.taskIds[task.step]! : null;
  const before = task ? part.taskIds.slice(0, task.step) : [];
  return [
    id
      ? `Làm task ${id} trong docs/TASKS.md theo PROCESS.md, đúng "Đạt khi" của task. Phần này gồm ${ids}, mỗi task một phiên: chỉ làm ${id}, KHÔNG làm task sau; done=true khi ${id} xong.`
      : `Làm ${part.taskIds.length > 1 ? 'các task' : 'task'} ${ids} trong docs/TASKS.md theo PROCESS.md, đúng "Đạt khi" của từng task.`,
    ...(before.length
      ? [
          `${before.join(', ')} đã xong ở phiên trước (AIPSO đã kiểm). Không làm lại; chỉ đọc file liên quan khi cần. File đã đổi (xem bằng git diff khi cần):`,
          ...(task!.done.length ? task!.done.slice(0, 80).map((p) => `- ${p}`) : ['- (không có)']),
          ...(task!.assumptions.length ? ['Giả định đã ghi ở phiên trước (giữ nguyên):', ...task!.assumptions.map((a) => `- ${a}`)] : []),
        ]
      : []),
    ...(brief ? [`Đọc \`${brief}\` trước: AIPSO đã trích sẵn task, đúng các mục tài liệu task cần, quy tắc nghiệp vụ (BR) và giao diện đã duyệt.`] : []),
    `Vùng sở hữu: ${zoneText(part)}.`,
    `- KHÔNG sửa docs/${integ ? ' (trừ docs/HDSD.md)' : ''}${integ ? '' : ', PROCESS.md, HISTORY.md'}.`,
    ...(part.restricted ? ['- Chỉ sửa file trong vùng sở hữu. Cần sửa file chung (router, app.module, component dùng chung) thì KHÔNG sửa, ghi vào "needShared" và để done=false.'] : []),
    ...(mode === 'parallel'
      ? ['- Module khác đang chạy cùng lúc: KHÔNG chạy npm run dev*, npm run db:*, npx playwright. Kiểm bằng npm run lint, npm run typecheck, npm run build, npm test.']
      : ['- Xong thì chạy đúng lệnh "Kiểm tra" của task.']),
    ...(integ ? ['- Viết docs/HDSD.md có các mục: "Cài đặt", "Tài khoản dùng thử", "Chức năng", "Câu hỏi thường gặp"; cập nhật HISTORY.md, PROCESS.md nếu cần.'] : []),
    VERDICT,
  ].join('\n');
}

/** Prompt vòng sửa: bước G4 lỗi kèm log, file bị hoàn tác. */
export function fixPromptFor(g4: G4Report | null, reverted: string[], extra: string[] = []): string {
  const bad = g4?.steps.find((s) => !s.ok);
  return [
    'AIPSO kiểm phần bạn vừa làm và chưa đạt:',
    ...(bad ? [`- Bước ${G3_STEP_LABEL[bad.id]} lỗi, log cuối:`, '```', bad.tail.split('\n').slice(-60).join('\n'), '```'] : []),
    ...(g4?.hdsdMissing.length ? [`- docs/HDSD.md thiếu mục: ${g4.hdsdMissing.join(', ')}`] : []),
    ...(reverted.length ? [`- Các file sau nằm ngoài vùng sở hữu hoặc bị cấm nên đã bị hoàn tác: ${reverted.join(', ')}. Làm lại trong vùng; cần file chung thì ghi "needShared".`] : []),
    ...extra.map((x) => `- ${x}`),
    'Sửa nguyên nhân gốc rồi chạy lại đúng lệnh kiểm. Không sửa test nghiệm thu.',
    VERDICT,
  ].join('\n');
}

/** Không tính vào diff: file trình biên dịch tự ghi; dữ liệu AIPSO khi khung nằm ngay thư mục dự án (C2). */
const SKIP_CHANGED = /\.tsbuildinfo$|^\.aipso\//;

/**
 * Một phần build trên một thư mục (spec mục 6.2): phiên Claude Code có công cụ (nạp settings khung) → kiểm diff theo vùng
 * sở hữu bằng code → G4 → sai thì tiếp đúng phiên kèm log, tối đa 2 vòng (+1 model mạnh hơn khi Agent tự quyết) → đạt thì
 * Agent tổng tự tick, ghi giả định, commit. Tạm dừng giữa chừng: tiến độ giữ mã phiên, lần sau tiếp tục đúng phiên.
 */
export async function runBuildSession(i: BuildSessionInput): Promise<BuildPartResult> {
  const { git, part } = i;
  const maxRounds = i.runMode === 'auto' ? BUILD_FIX_ROUNDS + 1 : BUILD_FIX_ROUNDS;
  const saved = await i.progress.load();
  // Tiến độ chỉ dùng lại trong đúng thư mục đã tạo ra nó: worktree của module (song song) hoặc nhánh chính (worktree null).
  // Đổi song song → lần lượt giữa chừng thì làm phiên mới trên nhánh chính (review cuối, I5).
  const owner = i.mode === 'parallel' && i.finalize === 'branch' && !i.prompt ? i.dir : null;
  const sameDir = (saved?.worktree ?? null) === owner;
  // Đang ghép nhánh chính vào worktree (xung đột): base là HEAD nhánh chính, là tổ tiên của MERGE_HEAD (review cuối, C1).
  const inHistory = async (sha: string) => (await git.isAncestor(sha)) || ((await git.mergeInProgress()) && (await git.isAncestor(sha, 'MERGE_HEAD')));
  const resumed = !!saved?.base && sameDir && (await inHistory(saved.base));
  let base = resumed ? saved!.base : await git.head();
  let session = resumed ? saved!.sessionId : null;
  // Bấm Chạy tiếp sau khi hết vòng: thử lại từ đầu số vòng, vẫn tiếp đúng phiên.
  let round = resumed && saved!.round < maxRounds ? saved!.round : 0;
  await i.progress.update({ base, sessionId: session, round });
  // File (ngoài file cấm) đã đổi trước khi phiên chạy: người dùng sửa khi tạm dừng, giữ nguyên, không tính vi phạm (I9).
  const keep = new Set((await git.changed(base)).filter((p) => !BUILD_FORBIDDEN.some((re) => re.test(p))));
  const envAtStart = new Map(ENV_FILES.map((p) => [p, existsSync(join(i.dir, p)) ? readFileSync(join(i.dir, p), 'utf8') : null] as const));
  let freshRetry = false;

  const integ = integrationOf(part);
  const sharedOk = new Set<string>();
  const reverted: string[] = [];
  const assumptions: string[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let cacheRead = 0;
  let fresh = 0;
  // Phần nhiều task (nền tảng): mỗi task một phiên. Chạy tiếp thì tiếp đúng task đang làm.
  const steps = !i.prompt && part.taskIds.length > 1 ? part.taskIds.length : 1;
  let step = resumed ? Math.min(saved!.step ?? 0, steps - 1) : 0;
  let doneRounds = 0;
  if (resumed) for (const a of saved!.assumptions ?? []) if (!assumptions.includes(a)) assumptions.push(a);
  await i.progress.update({ step });
  const taskArg = async () => (steps > 1 ? { step, done: step ? (await git.changed(base)).filter((p) => !SKIP_CHANGED.test(p)) : [], assumptions } : undefined);
  const firstPrompt = async () => [buildPrompt(part, i.mode, i.brief, await taskArg()), ...(i.feedback ? ['', 'Phản hồi từ AIPSO:', i.feedback] : [])].join('\n');
  const current = () => (steps > 1 ? part.taskIds[step]! : part.taskIds.join(', '));
  let prompt = i.prompt
    ? i.prompt
    : session && i.feedback
      ? ['Phản hồi từ AIPSO về phần bạn đã làm:', i.feedback, VERDICT].join('\n')
      : session
        ? [`Tiếp tục ${current()} đang dở (phiên trước bị dừng giữa chừng). Kiểm lại phần đã làm rồi làm nốt${steps > 1 ? `; chỉ làm ${current()}` : ''}.`, VERDICT].join('\n')
        : await firstPrompt();
  let lastTool = 0;

  const runTurn = async (model: string | undefined) => i.agent.run({
    cwd: i.dir,
    prompt,
    allow: [...new Set([...i.permissions.allow, ...LOG_TOOLS])],
    deny: i.permissions.deny,
    model,
    ...(session ? { resume: session } : {}),
    settingSources: 'project,local',
    appendSystemPrompt: BUILD_SYSTEM,
    timeoutMs: i.timeoutMs ?? SESSION_MS,
    signal: i.signal,
    onSession: (id) => {
      session = id;
      void i.progress.update({ sessionId: id, base, round });
    },
    onProgress: (p) => {
      if (p.tool && Date.now() - lastTool > 5000) {
        lastTool = Date.now();
        i.note(`${round ? `vòng sửa ${round} · ` : ''}${p.tool}`);
      }
    },
  });

  for (;;) {
    i.note(round ? `vòng sửa ${round}` : session ? 'tiếp tục phiên' : 'đang làm');
    const preferred = round > BUILD_FIX_ROUNDS ? (i.strongerModel ?? i.model) : i.model;
    let res = await runTurn(preferred);
    tokensIn += res.tokensIn;
    tokensOut += res.tokensOut;
    cacheRead += res.cacheReadTokens;
    i.onTokens?.(res.tokensIn - res.cacheReadTokens, res.tokensOut);
    if (res.unavailable && preferred && preferred !== i.model && i.model) {
      // Model leo nấc chưa mở quyền (vd. Free Tier): lùi về model chính của build.
      res = await runTurn(i.model);
      tokensIn += res.tokensIn;
      tokensOut += res.tokensOut;
      i.onTokens?.(res.tokensIn - res.cacheReadTokens, res.tokensOut);
    }
    if (res.sessionId) session = res.sessionId;
    await i.progress.update({ sessionId: session, base, round });
    if (i.signal?.aborted) throw new Error('Đã tạm dừng build theo yêu cầu.');
    if (res.unavailable) throw new AiUnavailableError(res.unavailable);
    if (res.limitKind === 'plan') throw new AiUnavailableError('Hết hạn mức gói Claude khi Build Agent đang chạy. Chờ mở lại rồi bấm Chạy tiếp.', res.resumeAt ?? undefined);
    if (res.limitKind === 'rate') throw new RateLimitError();
    // Phiên cũ không còn (CLI đổi máy, xóa lịch sử): bỏ mã phiên, làm phiên mới một lần, không tính vòng sửa (I5).
    if (res.code !== 0 && /no conversation found/i.test(res.text) && !freshRetry) {
      freshRetry = true;
      session = null;
      await i.progress.update({ sessionId: null });
      prompt = await firstPrompt();
      continue;
    }

    // Kiểm diff bằng code: ngoài vùng sở hữu, file cấm, đổi thư viện/scripts → hoàn tác.
    const changed = (await git.changed(base)).filter((p) => !SKIP_CHANGED.test(p));
    const zone = part.restricted ? [...part.zone, ...sharedOk, ...(i.extraZone ?? [])] : [];
    const bad = new Set(zoneViolations(changed.filter((p) => !keep.has(p)), zone, { allowHdsd: integ, allowNotes: integ }));
    const textAt = async (p: string) => ({
      before: await git.raw(['show', `${base}:${p}`]).catch(() => null),
      after: existsSync(join(i.dir, p)) ? readFileSync(join(i.dir, p), 'utf8') : null,
    });
    for (const p of [...bad].filter((x) => x === 'docs/TASKS.md' || x === 'DECISIONS.md')) {
      const t = await textAt(p);
      // Tick/giả định do Agent tổng ghi trước lúc dừng: không phải vi phạm của Agent.
      if (orchestratorOnly(p, t.before, t.after)) bad.delete(p);
    }
    for (const p of changed.filter((x) => /(^|\/)package\.json$/.test(x) && !bad.has(x))) {
      const t = await textAt(p);
      if (fixViolations([{ path: p, before: t.before, after: t.after }]).length) bad.add(p);
    }
    const now = [...bad].sort();
    if (now.length) {
      await git.revertPaths(base, now);
      for (const p of now) if (!reverted.includes(p)) reverted.push(p);
    }
    // .env bị gitignore nên git không thấy: so nội dung với lúc bắt đầu phiên, khác thì khôi phục.
    for (const [p, text] of envAtStart) {
      const abs = join(i.dir, p);
      const cur = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
      if (cur === text) continue;
      if (text === null) rmSync(abs, { force: true });
      else writeFileSync(abs, text, 'utf8');
      now.push(p);
      if (!reverted.includes(p)) reverted.push(p);
    }

    const verdict = parseBuildVerdict(res.text);
    for (const a of verdict.assumptions) if (!assumptions.includes(a)) assumptions.push(a);
    const extra: string[] = [];
    if (verdict.needShared.length) {
      const allowed = verdict.needShared.filter((r) => !BUILD_FORBIDDEN.some((re) => re.test(r.path)));
      const refused = verdict.needShared.filter((r) => !allowed.includes(r));
      if (allowed.length && i.onShared) {
        const next = await i.onShared(allowed);
        if (next) {
          base = next;
          await i.progress.update({ base });
        }
        const ok = next !== null;
        extra.push(ok ? `AIPSO đã sửa file chung trên nhánh chính và đưa vào thư mục của bạn: ${allowed.map((r) => r.path).join(', ')}. Dùng lại, không sửa.` : `Không sửa được file chung ${allowed.map((r) => r.path).join(', ')}: làm cách khác trong vùng sở hữu.`);
      } else if (allowed.length) {
        for (const r of allowed) sharedOk.add(r.path);
        extra.push(`Được phép sửa file chung: ${allowed.map((r) => r.path).join(', ')} (sửa tối thiểu, không đổi hành vi module khác).`);
      }
      if (refused.length) extra.push(`Không được sửa: ${refused.map((r) => r.path).join(', ')}.`);
    }

    // Chưa tới task cuối của phần: xong trọn task (done, không vi phạm) thì mở phiên mới cho task kế; chưa xong thì tiếp
    // đúng phiên. G4 chạy một lần ở task cuối (kiểm cả phần trước khi commit).
    if (step < steps - 1) {
      if (verdict.done && !now.length && !extra.length) {
        const prev = part.taskIds[step]!;
        step++;
        fresh++;
        doneRounds += round;
        round = 0;
        session = null;
        await i.progress.update({ step, sessionId: null, round, assumptions });
        i.note(`${prev} xong · phiên mới cho ${part.taskIds[step]}`);
        prompt = await firstPrompt();
        continue;
      }
      if (round >= maxRounds) {
        throw new AwaitUserError('M3', `${part.taskIds[step]} chưa xong sau ${round} vòng. Xem log ở .aipso/runs. Có thể tự sửa rồi bấm Chạy tiếp: Build Agent tiếp tục đúng phiên của ${part.taskIds[step]}.`);
      }
      round++;
      await i.progress.update({ round });
      if (!verdict.done && !now.length && !extra.length) extra.push(`Bạn báo ${part.taskIds[step]} chưa xong (done=false hoặc thiếu dòng JSON): làm nốt phần còn thiếu.`);
      prompt = fixPromptFor(null, now, extra);
      continue;
    }

    i.note(`G4${round ? ` · vòng ${round}` : ''}`);
    let g4: G4Report;
    try {
      g4 = await i.g4(i.dir);
    } catch (e) {
      // Docker tắt, cổng 4000 bận: làm lại không khỏi, dừng chờ người dùng (I8).
      if (e instanceof G3Blocked) throw new AwaitUserError('M3', e.message);
      throw e;
    }
    if (i.signal?.aborted) throw new Error('Đã tạm dừng build theo yêu cầu.');
    if (g4.passed && verdict.done && !now.length) {
      if (i.finalize === 'main') {
        const tasksMd = join(i.dir, 'docs', 'TASKS.md');
        if (existsSync(tasksMd)) writeFileSync(tasksMd, tickTasks(readFileSync(tasksMd, 'utf8'), part.taskIds), 'utf8');
        const dec = join(i.dir, 'DECISIONS.md');
        if (existsSync(dec)) writeFileSync(dec, appendDecisions(readFileSync(dec, 'utf8'), part.taskIds[0]!, assumptions), 'utf8');
      }
      const commit = (await git.commitAll(i.commitMessage)) ?? (await git.head());
      if (i.finalize === 'main') await i.progress.clear();
      // Song song: hàng ghép ghi giả định sau khi ghép; lưu lại để chạy tiếp thẳng vào bước ghép vẫn có.
      else await i.progress.update({ assumptions });
      i.note('đã commit');
      return { part: part.moduleId && part.key.startsWith('mod:') ? part.moduleId : `_${part.key}`, tasks: part.taskIds, commit, rounds: doneRounds + round, g4, mode: i.mode, branch: null, reverted, assumptions, tokensIn, tokensOut, cacheReadTokens: cacheRead, freshSessions: fresh };
    }

    if (round >= maxRounds) {
      throw new AwaitUserError('M3', `${part.taskIds.join(', ')} chưa đạt G4 sau ${round} vòng sửa. Xem log ở .aipso/runs. Có thể tự sửa (file đã sửa trước khi chạy tiếp được giữ, trừ file cấm như docs/, acceptance/) rồi bấm Chạy tiếp: Build Agent tiếp tục đúng phiên.`);
    }
    round++;
    await i.progress.update({ round });
    if (!verdict.done && g4.passed && !now.length && !extra.length) extra.push('Bạn báo task chưa xong (done=false hoặc thiếu dòng JSON): làm nốt phần còn thiếu.');
    prompt = fixPromptFor(g4.passed ? null : g4, now, extra);
  }
}
