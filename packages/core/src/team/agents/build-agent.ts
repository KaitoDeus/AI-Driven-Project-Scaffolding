import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { dirname, join } from 'node:path';
import { ARTIFACT_PATHS, BuildPartResult, BuildPreflight, buildPartPath, STORE_PATHS, type BuildRequest, type G3Report } from '@aipso/contracts';
import type { BuildPart, buildPlan } from '../../assemble/modules';
import { sha256 } from '../../util';
import { briefPath, writeBuildContext } from '../runtime/build-context';
import { fileProgress, runBuildSession } from '../runtime/build-session';
import type { CodeAgent } from '../runtime/code-agent';
import { runG4 } from '../runtime/g4';
import { gitAt } from '../runtime/git';
import type { Shell } from '../runtime/shell';
import { MergeQueue, runModuleParallel, type ParallelDeps } from '../runtime/worktree';
import { AwaitUserError, type AgentContext, type TeamTask } from '../types';

/** Phần chạy thật mà runner tiêm vào (test dùng bản giả). */
export interface BuildRuntime {
  shell: Shell;
  codeAgent: CodeAgent;
  projectDir: string;
  /** Thư mục .aipso của dự án: tiến độ, log, worktree (tmp/wt). */
  aipsoDir: string;
  /** Thư mục khung (tuyệt đối): repo git, nhánh chính. */
  khungDir: string;
  model?: string;
  strongerModel?: string;
  sys?: { freeDiskGb(): Promise<number>; freeRamGb(): Promise<number> };
  /** Chuẩn bị worktree (mặc định: prisma generate trong backend của worktree). */
  prepare?(wt: string): Promise<void>;
}

export interface BuildOptions {
  request: BuildRequest;
  plan: ReturnType<typeof buildPlan>;
  rt: BuildRuntime;
  runMode: 'auto' | 'review';
}

export const MIN_DISK_GB = 3;
export const MIN_RAM_GB = 1;

/** Cấm riêng của Build (thêm vào deny của khung): Agent tổng commit, không cài gói mới, không reset DB. */
const BUILD_DENY = ['Bash(git commit:*)', 'Bash(git push:*)', 'Bash(git reset:*)', 'Bash(git checkout:*)', 'Bash(git merge:*)', 'Bash(git stash:*)', 'Bash(npm install:*)', 'Bash(npm i:*)', 'Bash(npm ci:*)', 'Bash(npm add:*)', 'Bash(npm uninstall:*)', 'Bash(npm update:*)', 'Bash(npm prune:*)', 'Bash(npm run db:reset:*)', 'Bash(npx prisma migrate reset:*)', 'Edit(acceptance/**)', 'Edit(PROMPT.md)', 'Edit(CONSTITUTION.md)', 'Edit(backend/prisma/schema.prisma)', 'Edit(.aipso/**)'];
/** Song song: module khác chạy cùng lúc trên cùng máy (cổng, DB dùng chung). */
const PARALLEL_DENY = ['Bash(npm run dev:*)', 'Bash(npm run db:*)', 'Bash(npx playwright:*)', 'Bash(npm run acceptance:*)', 'Bash(docker:*)', 'Bash(docker compose:*)'];
const BASE_ALLOW = ['Read', 'Glob', 'Grep', 'Edit', 'Write'];

function nodeSys() {
  return {
    freeDiskGb: async () => {
      try {
        const s = statfsSync(process.cwd());
        return (s.bavail * s.bsize) / 1024 ** 3;
      } catch {
        return Number.POSITIVE_INFINITY;
      }
    },
    freeRamGb: async () => freemem() / 1024 ** 3,
  };
}

/** Quyền của phiên build: lấy từ .claude/settings.json của khung, bỏ git commit/init (Agent tổng làm), cộng cấm của build. */
export function buildPermissions(khung: string, mode: BuildRequest['mode'], part: BuildPart): { allow: string[]; deny: string[] } {
  let p: { allow?: string[]; deny?: string[] } = {};
  try {
    p = (JSON.parse(readFileSync(join(khung, '.claude', 'settings.json'), 'utf8')) as { permissions?: typeof p }).permissions ?? {};
  } catch {
    /* khung không có settings: chỉ dùng quyền mặc định */
  }
  const allow = [...new Set([...BASE_ALLOW, ...(p.allow ?? []).filter((x) => !/^Bash\(git (add|commit|init)/.test(x) && !/^Bash\(npm (install|ci|i|add|uninstall|update|prune)\b/.test(x))])];
  const docsDeny = part.key === 'integration' ? [] : ['Edit(docs/**)'];
  const deny = [...new Set([...(p.deny ?? []), ...BUILD_DENY, ...docsDeny, ...(mode === 'parallel' && part.key.startsWith('mod:') ? PARALLEL_DENY : [])])];
  return { allow, deny };
}

/** Khối task trong docs/TASKS.md (bỏ dấu tick): đổi nội dung task thì phần đó build lại. */
function taskBlock(md: string, id: string): string {
  const start = md.search(new RegExp(`^- \\[[ xX]\\] \\*\\*${id} –`, 'm'));
  if (start < 0) return id;
  const rest = md.slice(start + 1);
  const next = rest.search(/^- \[[ xX]\] \*\*T\d+ –|^## /m);
  return (next < 0 ? md.slice(start) : md.slice(start, start + 1 + next)).replace(/^- \[[xX]\]/, '- [ ]');
}

function titleOf(md: string, id: string): string {
  return new RegExp(`\\*\\*${id} – (.+?)\\*\\*`).exec(md)?.[1] ?? '';
}

const kindOf = (p: BuildPart) => (p.key.startsWith('mod:') ? `build:${p.moduleId}` : `build:${p.key}`);
const partDir = (p: BuildPart) => (p.key.startsWith('mod:') ? p.moduleId! : `_${p.key}`);
const scopeOf = (p: BuildPart) => (p.key === 'foundation' ? 'nen-tang' : p.key === 'integration' ? 'tich-hop' : p.moduleId!);

/**
 * Các việc của bước "Build đủ chức năng" (UC-19, spec mục 6.2–6.3): build-preflight → build-foundation → build-module:<m>
 * (lần lượt: chuỗi theo thứ tự phụ thuộc; song song: chờ đúng module phụ thuộc, mỗi module một worktree) → build-integration.
 * Mỗi việc là một phiên Claude Code có công cụ, kiểm vùng sở hữu, G4, commit; chạy tiếp bỏ qua phần đã có commit.
 */
export function buildTeamTasks(o: BuildOptions): TeamTask[] {
  const { rt, plan, request } = o;
  const khung = rt.khungDir;
  const sys = rt.sys ?? nodeSys();
  const git = gitAt(khung);
  const queue = new MergeQueue();
  const tasksMd = () => (existsSync(join(khung, 'docs', 'TASKS.md')) ? readFileSync(join(khung, 'docs', 'TASKS.md'), 'utf8') : '');
  const md = tasksMd();
  const logDir = (ctx: AgentContext, p: BuildPart) => join(rt.aipsoDir, 'runs', ctx.runId, 'build', partDir(p));
  const parallel = request.mode === 'parallel';
  const deps: ParallelDeps = {
    mainDir: khung,
    wtRoot: join(rt.aipsoDir, 'tmp', 'wt'),
    mainGit: git,
    queue,
    mainG4: (signal) => runG4(khung, rt.shell, { integration: false, logDir: join(rt.aipsoDir, 'tmp', 'g4-main'), signal }),
    prepare:
      rt.prepare ??
      (async (wt) => {
        await rt.shell.run('npm', ['exec', '-w', 'backend', '--', 'prisma', 'generate'], { cwd: wt, timeoutMs: 5 * 60_000 });
      }),
  };

  const preflight: TeamTask<BuildPreflight> = {
    id: 'build-preflight',
    agent: 'build',
    step: 'build',
    inputs: ['g3'],
    output: { kind: 'buildPreflight', path: ARTIFACT_PATHS.buildPreflight, schema: BuildPreflight },
    run: async (ctx) => {
      if ((ctx.inputs.g3 as G3Report).status !== 'passed') throw new AwaitUserError('M4', 'Khung chưa qua G3 nên chưa build được. Xem mục "Chạy thử khung (G3)" ở M4.');
      const disk = await sys.freeDiskGb();
      if (disk < MIN_DISK_GB) throw new AwaitUserError('M4', `Ổ đĩa còn ${disk.toFixed(1)} GB, cần ít nhất ${MIN_DISK_GB} GB để build. Dọn ổ đĩa rồi bấm Chạy tiếp.`);
      const ram = await sys.freeRamGb();
      if (ram < MIN_RAM_GB) throw new AwaitUserError('M4', `RAM trống còn ${ram.toFixed(1)} GB, cần ít nhất ${MIN_RAM_GB} GB. Đóng bớt ứng dụng rồi bấm Chạy tiếp.`);
      const docker = await rt.shell.run('docker', ['info'], { cwd: khung, timeoutMs: 60_000, signal: ctx.signal });
      if (docker.code !== 0) throw new AwaitUserError('M4', 'Docker chưa chạy. Bật Docker Desktop rồi bấm Chạy tiếp.');
      let gitInitialized = false;
      // Lần ghép dở từ lần chạy song song trước: hủy trước khi commit, không kết thúc nhầm nó.
      if ((await git.isRepo()) && (await git.mergeInProgress())) await git.abortMerge();
      if (!(await git.isRepo())) {
        await git.init();
        gitInitialized = true;
      }
      // Khung nằm ngay thư mục dự án (outDir "."): dữ liệu AIPSO không vào git của khung, không bị kiểm vùng hay stash.
      if (existsSync(join(khung, '.aipso'))) {
        const exclude = join(khung, '.git', 'info', 'exclude');
        const cur = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
        if (!/^\/\.aipso\/$/m.test(cur)) {
          mkdirSync(dirname(exclude), { recursive: true });
          writeFileSync(exclude, `${cur.trimEnd()}${cur.trim() ? '\n' : ''}/.aipso/\n`, 'utf8');
        }
        await git.raw(['rm', '-r', '-q', '--cached', '--ignore-unmatch', '.aipso']);
      }
      // Gói ngữ cảnh từng phần + trang mẫu đã duyệt (M11): ghi trước commit để mọi phiên (cả worktree) đọc được.
      const parts = [plan.foundation, ...plan.modules, plan.integration].map((part) => ({ part, dir: partDir(part) }));
      writeBuildContext({ khung, aipsoDir: rt.aipsoDir, parts, g3: ctx.inputs.g3 as G3Report });
      await git.commitAll(gitInitialized ? 'chore: khung AIPSO' : 'chore: khung trước khi build');
      return { ok: true as const, gitInitialized, freeDiskGb: Math.round(disk * 10) / 10, freeRamGb: Math.round(ram * 10) / 10 };
    },
  };

  const partTask = (p: BuildPart, inputs: string[]): TeamTask<BuildPartResult> => ({
    id: p.key.startsWith('mod:') ? `build-module:${p.moduleId}` : `build-${p.key}`,
    agent: 'build',
    step: 'build',
    inputs,
    version: sha256(p.taskIds.map((id) => taskBlock(md, id)).join('\n') + JSON.stringify(p.zone)),
    output: { kind: kindOf(p), path: buildPartPath(partDir(p)), schema: BuildPartResult },
    gateId: 'G4',
    stillValid: async (r) => git.isAncestor(r.commit),
    run: async (ctx) => {
      const title = titleOf(tasksMd(), p.taskIds[0]!);
      const ids = p.taskIds.length > 1 ? `${p.taskIds[0]}–${p.taskIds.at(-1)}` : p.taskIds[0]!;
      const integration = p.key === 'integration';
      const common = {
        part: p,
        mode: request.mode,
        agent: rt.codeAgent,
        shell: rt.shell,
        permissions: buildPermissions(khung, request.mode, p),
        progress: fileProgress(join(rt.aipsoDir, STORE_PATHS.buildProgress(partDir(p)))),
        model: rt.model,
        strongerModel: rt.strongerModel,
        runMode: o.runMode,
        logDir: logDir(ctx, p),
        signal: ctx.signal,
        commitMessage: `feat(${scopeOf(p)}): ${ids} ${title}`.trim(),
        onTokens: (tin: number, tout: number) => ctx.usage(tin, tout),
        // Bước kiểm trước khi build của lần chạy cũ (trước khi có gói ngữ cảnh) không ghi file: phiên tự đọc tài liệu như trước.
        brief: existsSync(join(khung, briefPath(partDir(p)))) ? briefPath(partDir(p)) : null,
      };
      if (parallel && p.key.startsWith('mod:')) {
        return runModuleParallel(
          {
            ...common,
            note: (s) => ctx.progress(`mod/${p.moduleId} · ${s}`),
            g4: (dir) => runG4(dir, rt.shell, { integration: false, logDir: join(logDir(ctx, p), 'g4'), signal: ctx.signal }),
          },
          deps,
        );
      }
      // Phần chạy trên nhánh chính (lần lượt, hoặc nền tảng/tích hợp của chế độ song song): chờ hàng ghép rảnh.
      return queue.run(async () => {
        // Lần ghép dở từ lần chạy song song trước (dừng giữa lúc ghép): hủy, không để commit của phần này kết thúc nhầm nó.
        // Không stash: cây bẩn ở đây là phần đang dở của chính chế độ lần lượt.
        if (await git.mergeInProgress()) {
          await git.abortMerge();
          ctx.progress('đã hủy lần ghép dở trên nhánh chính');
        }
        return runBuildSession({
          ...common,
          dir: khung,
          git,
          finalize: 'main',
          note: (s) => ctx.progress(s),
          g4: (dir) => runG4(dir, rt.shell, { integration, logDir: join(logDir(ctx, p), 'g4'), signal: ctx.signal }),
        });
      });
    },
  });

  const mods = plan.modules;
  const modTasks = mods.map((m, i) =>
    partTask(m, parallel ? ['build:foundation', ...m.dependsOn.filter((d) => mods.some((x) => x.moduleId === d)).map((d) => `build:${d}`)] : [i ? kindOf(mods[i - 1]!) : 'build:foundation']),
  );
  const integrationInputs = !mods.length ? ['build:foundation'] : parallel ? mods.map(kindOf) : [kindOf(mods.at(-1)!)];
  return [preflight, partTask(plan.foundation, ['buildPreflight', 'g3']), ...modTasks, partTask(plan.integration, integrationInputs)] as TeamTask[];
}
