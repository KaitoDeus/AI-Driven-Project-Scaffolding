import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BuildPartResult, BuildProgress, G4Report } from '@aipso/contracts';
import type { BuildPart } from '../../assemble/modules';
import { AiUnavailableError, AwaitUserError, RateLimitError } from '../types';
import { BUILD_FIX_ROUNDS, runBuildSession, type BuildSessionInput, type ProgressStore } from './build-session';
import { gitAt, type Git } from './git';
import { appendDecisions, orchestratorOnly, tickTasks } from './zones';

/**
 * Một luồng ghép duy nhất (spec mục 7.4): mọi thao tác trên nhánh chính (tạo worktree, ghép, G4 sau ghép, tick, sửa file
 * chung) chạy nối tiếp nhau, kể cả khi nhiều worker xong cùng lúc.
 */
export class MergeQueue {
  #tail: Promise<unknown> = Promise.resolve();
  run<T>(f: () => Promise<T>): Promise<T> {
    const p = this.#tail.then(f);
    this.#tail = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
  }
}

export interface ParallelDeps {
  /** Thư mục khung (nhánh chính). */
  mainDir: string;
  /** Gốc các worktree: <dự án>/.aipso/tmp/wt. */
  wtRoot: string;
  mainGit: Git;
  queue: MergeQueue;
  /** G4 trên nhánh chính sau mỗi lần ghép. */
  mainG4(signal?: AbortSignal): Promise<G4Report>;
  /** Thư mục nối junction từ nhánh chính sang worktree (có thì nối). */
  linkDirs?: string[];
  /** Chuẩn bị worktree sau khi tạo (vd. prisma generate). */
  prepare?(wt: string): Promise<void>;
}

export type ParallelInput = Omit<BuildSessionInput, 'dir' | 'git' | 'finalize' | 'onShared' | 'feedback' | 'prompt' | 'extraZone'>;

const LINK_DIRS = ['node_modules', 'backend/node_modules', 'frontend/node_modules'];
const ENV_FILES = ['.env', 'backend/.env', 'frontend/.env'];
const NOISE = /\.tsbuildinfo$|^\.aipso\//;

/**
 * Dọn nhánh chính trước khi ghép: lần ghép dở (tạm dừng, tắt VS Code giữa lúc ghép) thì hủy; thay đổi chưa commit
 * (module đang làm dở ở chế độ lần lượt) thì cất vào stash có tên, không mất code. Trả ghi chú đã làm.
 */
export async function recoverMain(d: Pick<ParallelDeps, 'mainGit'>): Promise<string[]> {
  const notes: string[] = [];
  if (await d.mainGit.mergeInProgress()) {
    await d.mainGit.abortMerge();
    notes.push('Đã hủy lần ghép dở trên nhánh chính (dừng giữa lúc ghép).');
  }
  const changed = (await d.mainGit.changed('HEAD')).filter((p) => !NOISE.test(p));
  const real: string[] = [];
  for (const p of changed) {
    // Tick/giả định Agent tổng ghi trước lúc dừng: không cất, lần ghi sau commit lại.
    if (p === 'docs/TASKS.md' || p === 'DECISIONS.md') {
      const before = await d.mainGit.raw(['show', `HEAD:${p}`]).catch(() => null);
      const abs = join(d.mainGit.cwd, p);
      if (orchestratorOnly(p, before, existsSync(abs) ? readFileSync(abs, 'utf8') : null)) continue;
    }
    real.push(p);
  }
  if (real.length) {
    const name = `aipso: thay đổi dở trước khi ghép song song (${new Date().toISOString()})`;
    if (await d.mainGit.stash(name)) notes.push(`Đã cất ${real.length} file đang dở trên nhánh chính vào stash "${name}" (git stash list).`);
  }
  return notes;
}

function memProgress(): ProgressStore {
  let v: BuildProgress | null = null;
  return {
    load: async () => v,
    update: async (p) => {
      v = { sessionId: null, base: '', round: 0, worktree: null, branch: null, stash: null, assumptions: [], step: 0, ...v, ...p };
    },
    clear: async () => {
      v = null;
    },
  };
}

function linkWorktree(d: ParallelDeps, wt: string): void {
  // Mẫu "node_modules/" của .gitignore chỉ khớp thư mục, không khớp symlink (Linux, macOS): không chặn thì "git add -A"
  // của worker đưa liên kết vào commit, ghép vào nhánh chính sẽ đè node_modules thật thành vòng liên kết.
  // .git/info/exclude của repo chính dùng chung cho mọi worktree.
  const exclude = join(d.mainDir, '.git', 'info', 'exclude');
  const cur = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
  const lines = new Set(cur.split(/\r?\n/));
  const add = (d.linkDirs ?? LINK_DIRS).map((rel) => `/${rel}`).filter((l) => !lines.has(l));
  if (add.length) {
    mkdirSync(dirname(exclude), { recursive: true });
    writeFileSync(exclude, `${cur.trimEnd()}${cur.trim() ? '\n' : ''}${add.join('\n')}\n`, 'utf8');
  }
  for (const rel of d.linkDirs ?? LINK_DIRS) {
    const from = join(d.mainDir, rel);
    const to = join(wt, rel);
    if (existsSync(from) && !existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true });
      symlinkSync(from, to, 'junction');
    }
  }
  for (const rel of ENV_FILES) {
    if (existsSync(join(d.mainDir, rel)) && !existsSync(join(wt, rel))) copyFileSync(join(d.mainDir, rel), join(wt, rel));
  }
}

/** Commit ghép nhánh này trong HEAD và commit trước lần ghép (null khi lần ghép không còn là HEAD). */
async function mergeOf(git: Git, branch: string): Promise<{ commit: string; pre: string | null } | null> {
  const tip = (await git.raw(['rev-parse', '-q', '--verify', `refs/heads/${branch}`]).catch(() => '')).trim();
  if (!tip) return null;
  for (const line of (await git.raw(['log', '--merges', '--format=%H %P', 'HEAD'])).split('\n')) {
    const [h, p1, p2] = line.trim().split(/\s+/);
    if (h && p2 === tip) return { commit: h, pre: h === (await git.head()) ? p1! : null };
  }
  return null;
}

type Outcome = { kind: 'ok'; commit: string; g4: G4Report } | { kind: 'conflict'; conflicts: string[]; mainHead: string; clean: boolean } | { kind: 'g4'; g4: G4Report };

/**
 * Một module chạy song song (spec mục 6.3): worktree riêng <wtRoot>/<module> trên nhánh mod/<module> (node_modules nối
 * junction, .env chép sang) → phiên build trong worktree (kiểm vùng, G4 tĩnh, commit nhánh) → hàng ghép: ghép --no-ff vào
 * nhánh chính, G4 sau ghép; trượt thì reset về trước lần ghép và gửi log cho worker (tiếp đúng phiên); xung đột thì ghép
 * nhánh chính vào worktree để worker giải. Đạt thì tick TASKS.md, ghi DECISIONS.md trên nhánh chính, gỡ worktree.
 */
export async function runModuleParallel(i: ParallelInput, d: ParallelDeps): Promise<BuildPartResult> {
  const id = i.part.moduleId;
  if (!id) throw new Error('Chỉ module mới chạy song song được');
  const branch = `mod/${id}`;
  const wt = join(d.wtRoot, id);
  const wgit = gitAt(wt);
  const mainBranch = await d.mainGit.branchName();
  const ids = i.part.taskIds.join(', ');

  await d.queue.run(async () => {
    for (const n of await recoverMain(d)) i.note(n);
    if (existsSync(join(wt, '.git')) || (await mergeOf(d.mainGit, branch))) return;
    const base = await d.mainGit.head();
    i.note(`tạo worktree ${branch}`);
    await d.mainGit.worktreeAdd(wt, branch, base);
    // Worktree vừa tạo (lần đầu, hoặc lần trước dừng sau khi gỡ worktree): tiến độ cũ không còn đúng, phiên mới từ base mới (I5).
    await i.progress.update({ sessionId: null, round: 0, base, worktree: wt, branch });
  });
  if (existsSync(join(wt, '.git'))) {
    linkWorktree(d, wt);
    await d.prepare?.(wt);
  }

  const onShared = (reqs: { path: string; why: string }[]) =>
    d.queue.run(async (): Promise<string | null> => {
      for (const n of await recoverMain(d)) i.note(n);
      const paths = reqs.map((r) => r.path);
      i.note(`sửa file chung trên nhánh chính: ${paths.join(', ')}`);
      const part: BuildPart = { ...i.part, zone: paths, restricted: true };
      try {
        await runBuildSession({
          ...i,
          part,
          dir: d.mainDir,
          git: d.mainGit,
          progress: memProgress(),
          finalize: 'branch',
          g4: () => d.mainG4(i.signal),
          commitMessage: `chore(shared): ${paths.join(', ')} cho module ${id}`,
          prompt: [
            `Bạn là Build Agent của AIPSO. Module ${id} (${ids}) đang làm song song cần sửa file dùng chung trên nhánh chính.`,
            ...reqs.map((r) => `- ${r.path}: ${r.why}`),
            'Chỉ sửa đúng các file trên, sửa tối thiểu, không đổi hành vi module khác; không làm phần nghiệp vụ của module. KHÔNG git commit.',
            'Kết thúc bằng MỘT dòng JSON: {"done":true,"assumptions":[],"needShared":[]}',
          ].join('\n'),
        });
      } catch (e) {
        if (e instanceof RateLimitError || e instanceof AiUnavailableError) throw e;
        return null;
      }
      const head = await d.mainGit.head();
      const m = await wgit.mergeKeep(mainBranch, `merge: nhánh chính (file chung) vào ${branch}`);
      if (!m.ok) {
        await wgit.abortMerge();
        return null;
      }
      return head;
    });

  const maxMerges = i.runMode === 'auto' ? BUILD_FIX_ROUNDS + 1 : BUILD_FIX_ROUNDS;
  let merges = 0;
  let feedback: string | undefined;
  let extraZone: string[] = [];
  let result: BuildPartResult | null = null;
  for (;;) {
    if (!(await mergeOf(d.mainGit, branch))) {
      result = await runBuildSession({ ...i, dir: wt, git: wgit, finalize: 'branch', feedback, extraZone, onShared });
      extraZone = [];
    }
    const out = await d.queue.run(async (): Promise<Outcome> => {
      for (const n of await recoverMain(d)) i.note(n);
      let pre: string | null;
      const done = await mergeOf(d.mainGit, branch);
      const tip = (await d.mainGit.raw(['rev-parse', branch])).trim();
      if (done) pre = done.pre;
      else if (await d.mainGit.isAncestor(tip)) {
        // Nhánh không có gì mới so với nhánh chính (worker không đổi file): không có lần ghép nào để làm hay hoàn tác (I4).
        pre = null;
      } else {
        pre = await d.mainGit.head();
        i.note(`đang ghép ${branch}`);
        const m = await d.mainGit.merge(branch, `merge: module ${id} (${ids})`);
        if (!m.ok) {
          // Ghép nhánh chính vào worktree ngay trong hàng ghép (nhánh chính chưa bị module khác đổi/hoàn tác giữa chừng, I6),
          // để nguyên dấu xung đột cho worker giải; diff của worker tính từ đúng HEAD nhánh chính đã ghép vào.
          const wm = await wgit.mergeKeep(mainBranch, `merge: nhánh chính vào ${branch}`);
          return { kind: 'conflict', conflicts: wm.conflicts, mainHead: pre, clean: wm.ok };
        }
      }
      i.note('G4 sau ghép');
      const g4 = await d.mainG4(i.signal);
      if (!g4.passed) {
        if (!pre) throw new AwaitUserError('M3', `Module ${id} đã ghép nhưng G4 trên nhánh chính trượt và không hoàn tác tự động được (đã có commit sau lần ghép). Xem log rồi bấm Chạy tiếp.`);
        await d.mainGit.resetHard(pre);
        return { kind: 'g4', g4 };
      }
      const commit = (await mergeOf(d.mainGit, branch))?.commit ?? (await d.mainGit.head());
      const tasksMd = join(d.mainDir, 'docs', 'TASKS.md');
      if (existsSync(tasksMd)) writeFileSync(tasksMd, tickTasks(readFileSync(tasksMd, 'utf8'), i.part.taskIds), 'utf8');
      const dec = join(d.mainDir, 'DECISIONS.md');
      const notes = result?.assumptions ?? (await i.progress.load())?.assumptions ?? [];
      if (existsSync(dec) && notes.length) writeFileSync(dec, appendDecisions(readFileSync(dec, 'utf8'), i.part.taskIds[0]!, notes), 'utf8');
      await d.mainGit.commitAll(`chore(build): ${ids} đạt G4 sau ghép module ${id}`);
      // Xóa tiến độ trước khi gỡ worktree: dừng giữa chừng không để lại tiến độ trỏ vào worktree đã mất (I5).
      await i.progress.clear();
      await d.mainGit.worktreeRemove(wt);
      await d.mainGit.branchDelete(branch);
      return { kind: 'ok', commit, g4 };
    });

    if (out.kind === 'ok') {
      i.note('đã ghép');
      return {
        part: id,
        tasks: i.part.taskIds,
        commit: out.commit,
        rounds: (result?.rounds ?? 0) + merges,
        g4: out.g4,
        mode: 'parallel',
        branch,
        reverted: result?.reverted ?? [],
        assumptions: result?.assumptions ?? [],
        tokensIn: result?.tokensIn ?? 0,
        tokensOut: result?.tokensOut ?? 0,
        cacheReadTokens: result?.cacheReadTokens ?? 0,
        freshSessions: result?.freshSessions ?? 0,
      };
    }
    merges++;
    if (merges > maxMerges) throw new AwaitUserError('M3', `Module ${id} chưa ghép được vào nhánh chính sau ${merges - 1} vòng sửa (worktree ${wt} còn giữ). Xem log rồi bấm Chạy tiếp.`);
    if (out.kind === 'conflict') {
      // Nhánh chính đã được ghép vào worktree trong hàng ghép; diff của worker tính từ HEAD nhánh chính đó.
      await i.progress.update({ base: out.mainHead });
      extraZone = out.conflicts;
      feedback = out.clean
        ? `Nhánh chính vừa có thay đổi mới, AIPSO đã ghép vào thư mục của bạn. Kiểm lại (lint, typecheck, build, test) rồi báo xong.`
        : `Ghép vào nhánh chính bị xung đột ở: ${out.conflicts.join(', ')}. AIPSO đã ghép nhánh chính vào thư mục của bạn; mở các file đó, giải các dấu <<<<<<< ======= >>>>>>> (giữ thay đổi của cả hai bên), rồi kiểm lại.`;
    } else {
      const bad = out.g4.steps.find((s) => !s.ok);
      feedback = [
        'Sau khi ghép vào nhánh chính (cùng các module đã xong), G4 trượt nên AIPSO đã hoàn tác lần ghép.',
        ...(bad ? [`Bước ${bad.id} lỗi, log cuối:`, '```', bad.tail.split('\n').slice(-60).join('\n'), '```'] : []),
        'Sửa trong vùng sở hữu để khớp với nhánh chính.',
      ].join('\n');
    }
  }
}
