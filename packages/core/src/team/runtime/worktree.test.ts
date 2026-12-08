import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { G4Report } from '@aipso/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildPart } from '../../assemble/modules';
import { RateLimitError } from '../types';
import { fakeAgent, KHUNG, memoryProgress, ORDERS, type Act } from './build-fakes';
import { fakeShell } from './fake-shell';
import { gitAt } from './git';
import { cleanupTemp, tempDir, tempRepo } from './temp-repo';
import { MergeQueue, recoverMain, runModuleParallel, type ParallelDeps, type ParallelInput } from './worktree';

vi.setConfig({ testTimeout: 120_000 });
afterEach(cleanupTemp);

const USERS: BuildPart = { key: 'mod:users', moduleId: 'users', taskIds: ['T04'], dependsOn: [], zone: ['backend/src/modules/users/**'], restricted: true };
const PASS: G4Report = { passed: true, steps: [{ id: 'lint', ok: true, ms: 1, tail: '' }], hdsdMissing: [] };
const FAIL = (tail: string): G4Report => ({ passed: false, steps: [{ id: 'build', ok: false, ms: 1, tail }], hdsdMissing: [] });
const write = (cwd: string, p: string, c: string) => {
  mkdirSync(join(cwd, p, '..'), { recursive: true });
  writeFileSync(join(cwd, p), c);
};

/** G4 trên nhánh chính giả: ghi khoảng thời gian chạy (kiểm không chồng nhau), trả lần lượt theo danh sách. */
function mainG4(results: G4Report[] = [PASS]) {
  const spans: [number, number][] = [];
  let n = 0;
  const fn = async () => {
    const s = Date.now();
    await new Promise((r) => setTimeout(r, 30));
    spans.push([s, Date.now()]);
    return results[Math.min(n++, results.length - 1)]!;
  };
  return { fn, spans };
}

async function setup(g4 = mainG4()) {
  const dir = await tempRepo({ ...KHUNG, '.gitignore': 'node_modules/\n.env\n' });
  mkdirSync(join(dir, 'node_modules'));
  writeFileSync(join(dir, 'node_modules', 'keep.txt'), 'giữ');
  writeFileSync(join(dir, '.env'), 'X=1\n');
  const queue = new MergeQueue();
  const deps: ParallelDeps = { mainDir: dir, wtRoot: join(tempDir(), 'wt'), mainGit: gitAt(dir), queue, mainG4: g4.fn };
  return { dir, deps, g4, git: gitAt(dir) };
}

function input(part: BuildPart, acts: Act[], over: Partial<ParallelInput> = {}) {
  const { agent, calls } = fakeAgent(acts, `s-${part.moduleId}`);
  const progress = memoryProgress();
  const i: ParallelInput = {
    part,
    mode: 'parallel',
    agent,
    shell: fakeShell(),
    permissions: { allow: ['Edit'], deny: [] },
    progress,
    runMode: 'review',
    logDir: join(tempDir(), 'log'),
    note: () => undefined,
    commitMessage: `feat(${part.moduleId}): ${part.taskIds[0]} Module ${part.moduleId}`,
    g4: async () => PASS,
    ...over,
  };
  return { i, calls, progress };
}

describe('build song song bằng worktree (B2)', () => {
  it('2 worker cùng xong: ghép lần lượt, G4 trên nhánh chính không chồng thời gian, tick cả hai, dọn worktree', async () => {
    const s = await setup();
    const a = input(ORDERS, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'o\n')]);
    const b = input(USERS, [(cwd) => write(cwd, 'backend/src/modules/users/u.ts', 'u\n')]);
    const [ra, rb] = await Promise.all([runModuleParallel(a.i, s.deps), runModuleParallel(b.i, s.deps)]);
    expect(ra.branch).toBe('mod/orders');
    expect(rb.branch).toBe('mod/users');
    expect(existsSync(join(s.dir, 'backend/src/modules/orders/o.ts'))).toBe(true);
    expect(existsSync(join(s.dir, 'backend/src/modules/users/u.ts'))).toBe(true);
    const subjects = (await s.git.raw(['log', '--format=%s'])).split('\n');
    expect(subjects.filter((x) => x.startsWith('merge: module'))).toHaveLength(2);
    expect(s.g4.spans).toHaveLength(2);
    const [x, y] = [...s.g4.spans].sort((p, q) => p[0] - q[0]);
    expect(y![0]).toBeGreaterThanOrEqual(x![1]);
    const tasks = readFileSync(join(s.dir, 'docs/TASKS.md'), 'utf8');
    expect(tasks).toContain('- [x] **T04');
    expect(tasks).toContain('- [x] **T05');
    expect(existsSync(join(s.deps.wtRoot, 'orders'))).toBe(false);
    expect(readFileSync(join(s.dir, 'node_modules', 'keep.txt'), 'utf8')).toBe('giữ');
    expect(await s.git.dirty()).toBe(false);
    expect(a.progress.value).toBeNull();
    // Worker chạy trong worktree, có node_modules nối sang và .env chép sang.
    expect(a.calls[0]!.cwd).toBe(join(s.deps.wtRoot, 'orders'));
  });

  it('ghép trượt G4 → hoàn tác lần ghép, worker sửa theo log, lần 2 đạt', async () => {
    const s = await setup(mainG4([FAIL('TS2304: Cannot find name Foo'), PASS]));
    const a = input(ORDERS, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', '1\n'), (cwd) => write(cwd, 'backend/src/modules/orders/o.ts', '2\n')]);
    const head0 = await s.git.head();
    const r = await runModuleParallel(a.i, s.deps);
    expect(a.calls).toHaveLength(2);
    expect(a.calls[1]!.resume).toBe('s-orders');
    expect(a.calls[1]!.prompt).toContain('TS2304');
    expect(r.rounds).toBeGreaterThanOrEqual(1);
    expect(readFileSync(join(s.dir, 'backend/src/modules/orders/o.ts'), 'utf8')).toBe('2\n');
    // Chỉ còn một commit ghép (lần trượt đã bị reset).
    const merges = (await s.git.raw(['log', '--merges', '--format=%s', `${head0}..HEAD`])).split('\n').filter(Boolean);
    expect(merges).toHaveLength(1);
  });

  it('diff vượt vùng: hoàn tác trong worktree trước khi ghép, nhánh chính không nhận', async () => {
    const s = await setup();
    const a = input(ORDERS, [(cwd) => {
      write(cwd, 'backend/src/modules/orders/o.ts', 'o\n');
      write(cwd, 'frontend/src/router.tsx', 'đổi\n');
    }, () => undefined]);
    const r = await runModuleParallel(a.i, s.deps);
    expect(r.reverted).toEqual(['frontend/src/router.tsx']);
    expect(readFileSync(join(s.dir, 'frontend/src/router.tsx'), 'utf8')).toBe('router\n');
  });

  it('xung đột git khi ghép: worker giải xung đột trong worktree rồi ghép được', async () => {
    const s = await setup();
    const free = (p: BuildPart): BuildPart => ({ ...p, zone: [], restricted: false });
    // A ghép trước; B bắt đầu cùng base, cùng sửa shared.txt.
    const a = input(free(ORDERS), [(cwd) => write(cwd, 'shared.txt', 'của A\n')]);
    let aDone!: () => void;
    const aMerged = new Promise<void>((r) => (aDone = r));
    let bRuns = 0;
    const b = input(free(USERS), [async (cwd) => {
      bRuns++;
      if (bRuns === 1) {
        await aMerged;
        write(cwd, 'shared.txt', 'của B\n');
      } else write(cwd, 'shared.txt', 'của A\ncủa B\n');
    }]);
    // B tạo worktree trước (base cũ), chờ A ghép xong mới ghi: lần ghép của B chắc chắn xung đột.
    const pb = runModuleParallel(b.i, s.deps);
    await runModuleParallel(a.i, s.deps);
    aDone();
    await pb;
    expect(readFileSync(join(s.dir, 'shared.txt'), 'utf8')).toBe('của A\ncủa B\n');
    expect(b.calls.length).toBeGreaterThanOrEqual(2);
    expect(b.calls.some((c) => c.prompt.includes('shared.txt') && c.prompt.includes('<<<<<<<'))).toBe(true);
  });

  it('429: ném RateLimitError, giữ worktree và tiến độ; chạy lại dùng lại worktree, đúng phiên', async () => {
    const s = await setup();
    let first = true;
    const a = input(ORDERS, [(cwd) => {
      write(cwd, 'backend/src/modules/orders/o.ts', 'o\n');
      if (first) {
        first = false;
        return { code: 1, limited: true, limitKind: 'rate', text: '429' };
      }
      return undefined;
    }]);
    await expect(runModuleParallel(a.i, s.deps)).rejects.toBeInstanceOf(RateLimitError);
    const wt = join(s.deps.wtRoot, 'orders');
    expect(existsSync(join(wt, 'backend/src/modules/orders/o.ts'))).toBe(true);
    expect(a.progress.value?.worktree).toBe(wt);
    await runModuleParallel(a.i, s.deps);
    expect(a.calls[1]!.resume).toBe('s-orders');
    expect(a.calls[1]!.cwd).toBe(wt);
    expect(existsSync(join(s.dir, 'backend/src/modules/orders/o.ts'))).toBe(true);
  });

  it('dừng giữa lúc ghép: MERGE_HEAD dở thì abort; đã ghép mà chưa ghi kết quả thì không ghép lần hai', async () => {
    const s = await setup();
    // Ghép dở trên nhánh chính.
    const base = await s.git.head();
    await s.git.raw(['branch', 'tam', base]);
    const tmpWt = join(tempDir(), 'tam');
    await s.git.worktreeAdd(tmpWt, 'tam', base);
    write(tmpWt, 'tam.txt', 't\n');
    await gitAt(tmpWt).commitAll('feat: tạm');
    await s.git.raw(['merge', '--no-ff', '--no-commit', 'tam']);
    expect(await s.git.mergeInProgress()).toBe(true);
    const notes = await recoverMain(s.deps);
    expect(await s.git.mergeInProgress()).toBe(false);
    expect(notes.join(' ')).toMatch(/ghép dở/);

    // Module đã ghép trước khi dừng: worker không chạy lại, chỉ G4 + ghi kết quả.
    const a = input(ORDERS, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'o\n')]);
    const wt = join(s.deps.wtRoot, 'orders');
    await s.git.worktreeAdd(wt, 'mod/orders', base);
    write(wt, 'backend/src/modules/orders/o.ts', 'o\n');
    await gitAt(wt).commitAll('feat(orders): T05');
    await s.git.merge('mod/orders', 'merge: module orders (T05)');
    await a.progress.update({ base, sessionId: 's-orders', worktree: wt, branch: 'mod/orders' });
    const r = await runModuleParallel(a.i, s.deps);
    expect(a.calls).toHaveLength(0);
    expect(s.g4.spans).toHaveLength(1);
    expect((await s.git.raw(['log', '--merges', '--format=%s'])).split('\n').filter((x) => x.includes('module orders'))).toHaveLength(1);
    expect(r.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(readFileSync(join(s.dir, 'docs/TASKS.md'), 'utf8')).toContain('- [x] **T05');
  });

  it('cây chính bẩn khi chuyển sang song song: cất bằng stash có tên, không mất code', async () => {
    const s = await setup();
    write(s.dir, 'backend/src/modules/users/dang-do.ts', 'dở\n');
    const notes = await recoverMain(s.deps);
    expect(await s.git.dirty()).toBe(false);
    expect(notes.join(' ')).toMatch(/aipso:/);
    expect(await s.git.raw(['stash', 'list'])).toMatch(/aipso:/);
  });

  it('xin file chung: phiên ngắn trên nhánh chính chỉ sửa đúng file xin, worker nhận nhánh chính mới', async () => {
    const s = await setup();
    const a = input(ORDERS, [
      () => ({ text: '{"done":false,"assumptions":[],"needShared":[{"path":"backend/src/common/x.ts","why":"thêm hàm format"}]}' }),
      (cwd) => {
        write(cwd, 'backend/src/common/x.ts', 'export const x = 1;\n');
        write(cwd, 'frontend/src/router.tsx', 'lén sửa\n');
      },
      () => undefined,
      (cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'import x\n'),
    ]);
    const r = await runModuleParallel(a.i, s.deps);
    expect(a.calls[1]!.cwd).toBe(s.dir);
    expect(readFileSync(join(s.dir, 'backend/src/common/x.ts'), 'utf8')).toBe('export const x = 1;\n');
    expect(readFileSync(join(s.dir, 'frontend/src/router.tsx'), 'utf8')).toBe('router\n');
    expect(a.calls[2]!.cwd).toBe(s.dir);
    expect(a.calls[3]!.prompt).toContain('backend/src/common/x.ts');
    expect(r.reverted).not.toContain('backend/src/common/x.ts');
    expect(existsSync(join(s.dir, 'backend/src/modules/orders/o.ts'))).toBe(true);
  });
});

describe('liên kết node_modules của worktree không bao giờ vào git', () => {
  it('đường dẫn nối liên kết được ghi vào .git/info/exclude (mẫu "node_modules/" của .gitignore không khớp symlink trên Linux)', async () => {
    const s = await setup();
    const a = input(ORDERS, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'o\n')]);
    await runModuleParallel(a.i, s.deps);
    const exclude = readFileSync(join(s.dir, '.git', 'info', 'exclude'), 'utf8');
    expect(exclude).toMatch(/^\/node_modules$/m);
    expect((await s.git.raw(['ls-files', 'node_modules'])).trim()).toBe('');
    expect(readFileSync(join(s.dir, 'node_modules', 'keep.txt'), 'utf8')).toBe('giữ');
  });
});
