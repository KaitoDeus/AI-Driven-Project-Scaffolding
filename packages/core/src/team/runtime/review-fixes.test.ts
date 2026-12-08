import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { G4Report } from '@aipso/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildPart } from '../../assemble/modules';
import { AwaitUserError } from '../types';
import { fakeAgent, KHUNG, memoryProgress, ORDERS, type Act } from './build-fakes';
import { runBuildSession, type BuildSessionInput } from './build-session';
import { fakeShell } from './fake-shell';
import { G3Blocked } from './g3-checks';
import { gitAt } from './git';
import { cleanupTemp, tempDir, tempRepo } from './temp-repo';
import { MergeQueue, runModuleParallel, type ParallelDeps, type ParallelInput } from './worktree';

vi.setConfig({ testTimeout: 120_000 });
afterEach(cleanupTemp);

const PASS: G4Report = { passed: true, steps: [{ id: 'lint', ok: true, ms: 1, tail: '' }], hdsdMissing: [] };
const write = (cwd: string, p: string, c: string) => {
  mkdirSync(join(cwd, p, '..'), { recursive: true });
  writeFileSync(join(cwd, p), c);
};

async function parallelSetup() {
  const dir = await tempRepo({ ...KHUNG, 'shared.ts': 'gốc\n' });
  const deps: ParallelDeps = { mainDir: dir, wtRoot: join(tempDir(), 'wt'), mainGit: gitAt(dir), queue: new MergeQueue(), mainG4: async () => PASS };
  return { dir, deps, git: gitAt(dir) };
}

function pInput(part: BuildPart, acts: Act[]) {
  const { agent, calls } = fakeAgent(acts, `s-${part.moduleId}`);
  const progress = memoryProgress();
  const i: ParallelInput = {
    part, mode: 'parallel', agent, shell: fakeShell(), permissions: { allow: [], deny: [] }, progress, runMode: 'review',
    logDir: join(tempDir(), 'log'), note: () => undefined, commitMessage: `feat(${part.moduleId}): ${part.taskIds[0]}`, g4: async () => PASS,
  };
  return { i, calls, progress };
}

function sInput(dir: string, acts: Act[], over: Partial<BuildSessionInput> = {}) {
  const { agent, calls } = fakeAgent(acts);
  const progress = memoryProgress();
  const i: BuildSessionInput = {
    dir, part: ORDERS, mode: 'sequential', agent, shell: fakeShell(), git: gitAt(dir), permissions: { allow: [], deny: [] }, progress,
    runMode: 'review', logDir: join(tempDir(), 'log'), note: () => undefined, commitMessage: 'feat(orders): T05', finalize: 'main', g4: async () => PASS, ...over,
  };
  return { i, calls, progress };
}

describe('sửa theo review cuối', () => {
  it('C1: xung đột khi ghép module có vùng giới hạn: code module khác trên nhánh chính còn nguyên, tiếp đúng phiên', async () => {
    const s = await parallelSetup();
    const A: BuildPart = { key: 'mod:users', moduleId: 'users', taskIds: ['T04'], dependsOn: [], zone: ['backend/src/modules/users/**', 'shared.ts'], restricted: true };
    const B: BuildPart = { ...ORDERS, zone: ['backend/src/modules/orders/**', 'shared.ts'] };
    let aDone!: () => void;
    const aMerged = new Promise<void>((r) => (aDone = r));
    const a = pInput(A, [(cwd) => {
      write(cwd, 'backend/src/modules/users/u.ts', 'u\n');
      write(cwd, 'shared.ts', 'của A\n');
    }]);
    let n = 0;
    const b = pInput(B, [async (cwd) => {
      n++;
      if (n === 1) {
        await aMerged;
        write(cwd, 'backend/src/modules/orders/o.ts', 'o\n');
        write(cwd, 'shared.ts', 'của B\n');
      } else write(cwd, 'shared.ts', 'của A\ncủa B\n');
    }]);
    const pb = runModuleParallel(b.i, s.deps);
    await runModuleParallel(a.i, s.deps);
    aDone();
    const rb = await pb;
    expect(readFileSync(join(s.dir, 'backend/src/modules/users/u.ts'), 'utf8')).toBe('u\n');
    expect(readFileSync(join(s.dir, 'shared.ts'), 'utf8')).toBe('của A\ncủa B\n');
    expect(readFileSync(join(s.dir, 'docs/TASKS.md'), 'utf8')).toContain('- [x] **T04');
    expect(rb.reverted).toEqual([]);
    expect(b.calls.at(-1)!.resume).toBe('s-orders');
  });

  it('I4: module không đổi gì ở chế độ song song: không lỗi, kết quả là HEAD nhánh chính', async () => {
    const s = await parallelSetup();
    const a = pInput(ORDERS, [() => undefined]);
    const r = await runModuleParallel(a.i, s.deps);
    expect(r.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(readFileSync(join(s.dir, 'docs/TASKS.md'), 'utf8')).toContain('- [x] **T05');
  });

  it('I5: tiến độ của worktree (đổi song song → lần lượt) không được dùng trên nhánh chính: phiên mới, không hoàn tác module khác', async () => {
    const dir = await tempRepo(KHUNG);
    const git = gitAt(dir);
    const old = await git.head();
    write(dir, 'backend/src/modules/users/u.ts', 'module khác đã ghép\n');
    await git.commitAll('merge: module users (T04)');
    const s = sInput(dir, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'o\n')]);
    await s.progress.update({ base: old, sessionId: 's-worktree', worktree: join(tempDir(), 'wt', 'orders'), branch: 'mod/orders' });
    await runBuildSession(s.i);
    expect(s.calls[0]!.resume).toBeUndefined();
    expect(readFileSync(join(dir, 'backend/src/modules/users/u.ts'), 'utf8')).toBe('module khác đã ghép\n');
  });

  it('I5: --resume báo không còn phiên: bỏ mã phiên, chạy phiên mới, không tốn vòng sửa', async () => {
    const dir = await tempRepo(KHUNG);
    let first = true;
    const s = sInput(dir, [(cwd, o) => {
      if (first && o.resume) {
        first = false;
        return { code: 1, text: 'No conversation found with session ID: s-cu' };
      }
      write(cwd, 'backend/src/modules/orders/o.ts', 'o\n');
      return undefined;
    }]);
    await s.progress.update({ base: await gitAt(dir).head(), sessionId: 's-cu' });
    const r = await runBuildSession(s.i);
    expect(s.calls[1]!.resume).toBeUndefined();
    expect(r.rounds).toBe(0);
  });

  it('I8: G4 bị chặn bởi môi trường (Docker tắt, cổng bận) → dừng chờ người dùng, không làm lại', async () => {
    const dir = await tempRepo(KHUNG);
    const s = sInput(dir, [() => undefined], { g4: async () => { throw new G3Blocked('Cổng 4000 đang bận.'); } });
    await expect(runBuildSession(s.i)).rejects.toBeInstanceOf(AwaitUserError);
  });

  it('I9: file ngoài vùng người dùng sửa trước khi chạy tiếp được giữ và commit, không bị hoàn tác', async () => {
    const dir = await tempRepo(KHUNG);
    write(dir, 'frontend/src/router.tsx', 'người dùng sửa\n');
    const s = sInput(dir, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'o\n')]);
    const r = await runBuildSession(s.i);
    expect(readFileSync(join(dir, 'frontend/src/router.tsx'), 'utf8')).toBe('người dùng sửa\n');
    expect(r.reverted).toEqual([]);
  });

  it('C2: khung nằm ngay thư mục dự án: thay đổi trong .aipso/ không bị tính là vi phạm, không bị xóa', async () => {
    const dir = await tempRepo(KHUNG);
    write(dir, '.aipso/project.json', '{}\n');
    const s = sInput(dir, [(cwd) => {
      write(cwd, 'backend/src/modules/orders/o.ts', 'o\n');
      write(cwd, '.aipso/runs/r1/log.txt', 'log\n');
    }]);
    const r = await runBuildSession(s.i);
    expect(existsSync(join(dir, '.aipso/runs/r1/log.txt'))).toBe(true);
    expect(r.reverted).toEqual([]);
    expect((await gitAt(dir).raw(['show', '--name-only', '--format=', 'HEAD'])).split('\n').some((p) => p.startsWith('.aipso/'))).toBe(false);
  });
});

describe('lỗi nhỏ sau review', () => {
  it('dừng giữa lúc ghi tick và commit: lần sau không hoàn tác tick/giả định của Agent tổng', async () => {
    const dir = await tempRepo(KHUNG);
    write(dir, 'docs/TASKS.md', readFileSync(join(dir, 'docs/TASKS.md'), 'utf8').replace('- [ ] **T05', '- [x] **T05'));
    const s = sInput(dir, [(cwd) => write(cwd, 'backend/src/modules/orders/o.ts', 'o\n')]);
    const r = await runBuildSession(s.i);
    expect(r.reverted).toEqual([]);
    expect(s.calls).toHaveLength(1);
    expect(readFileSync(join(dir, 'docs/TASKS.md'), 'utf8').match(/- \[x\] \*\*T05/g)).toHaveLength(1);
  });

  it('.env bị Agent sửa (gitignore nên git không thấy): khôi phục và báo vi phạm', async () => {
    const dir = await tempRepo({ ...KHUNG, '.gitignore': 'node_modules/\n.env\n' });
    write(dir, '.env', 'DATABASE_URL=postgres://dung\n');
    const s = sInput(dir, [(cwd) => {
      write(cwd, 'backend/src/modules/orders/o.ts', 'o\n');
      write(cwd, '.env', 'DATABASE_URL=postgres://sai\n');
    }, () => undefined]);
    const r = await runBuildSession(s.i);
    expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('DATABASE_URL=postgres://dung\n');
    expect(r.reverted).toContain('.env');
  });

  it('chạy tiếp thẳng vào bước ghép: giả định của worker vẫn vào DECISIONS.md', async () => {
    const s = await parallelSetup();
    const base = await s.git.head();
    const a = pInput(ORDERS, [() => undefined]);
    const wt = join(s.deps.wtRoot, 'orders');
    await s.git.worktreeAdd(wt, 'mod/orders', base);
    write(wt, 'backend/src/modules/orders/o.ts', 'o\n');
    await gitAt(wt).commitAll('feat(orders): T05');
    await s.git.merge('mod/orders', 'merge: module orders (T05)');
    await a.progress.update({ base, sessionId: 's-orders', worktree: wt, branch: 'mod/orders', assumptions: ['Giờ mở cửa | 7h | đề không nói'] });
    await runModuleParallel(a.i, s.deps);
    expect(readFileSync(join(s.dir, 'DECISIONS.md'), 'utf8')).toContain('Giờ mở cửa | 7h | đề không nói');
  });
});
