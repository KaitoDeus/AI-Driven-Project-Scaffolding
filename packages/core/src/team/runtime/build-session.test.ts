import type { BuildPart } from '../../assemble/modules';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AwaitUserError, RateLimitError } from '../types';
import { BUILD_SYSTEM, runBuildSession, type BuildSessionInput } from './build-session';
import { fakeAgent, KHUNG, memoryProgress, ORDERS, type Act } from './build-fakes';
import { fakeShell, type FakeShellScript } from './fake-shell';
import { runG4 } from './g4';
import { gitAt } from './git';
import { cleanupTemp, tempDir, tempRepo } from './temp-repo';

vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanupTemp);

const FOUNDATION: BuildPart = { key: 'foundation', moduleId: null, taskIds: ['T01', 'T02', 'T03'], dependsOn: [], zone: [], restricted: false };
const write = (cwd: string, p: string, c: string) => writeFileSync(join(cwd, p), c);

async function setup(acts: Act[], shell: FakeShellScript = {}, over: Partial<BuildSessionInput> = {}) {
  const dir = await tempRepo(KHUNG);
  const { agent, calls } = fakeAgent(acts);
  const sh = fakeShell(shell);
  const progress = memoryProgress();
  const notes: string[] = [];
  const input: BuildSessionInput = {
    dir,
    part: ORDERS,
    mode: 'sequential',
    agent,
    shell: sh,
    git: gitAt(dir),
    permissions: { allow: ['Read', 'Edit'], deny: [] },
    progress,
    model: 'm-thuong',
    strongerModel: 'm-manh',
    runMode: 'review',
    logDir: join(tempDir(), 'log'),
    note: (s) => notes.push(s),
    commitMessage: 'feat(orders): T05 Module orders',
    finalize: 'main',
    g4: (d) => runG4(d, sh, { integration: false, logDir: join(tempDir(), 'g4') }),
    ...over,
  };
  return { dir, input, calls, sh, progress, notes, git: gitAt(dir) };
}

describe('runBuildSession: một phần build lần lượt (B3)', () => {
  it('đạt ngay: commit có mã task, TASKS.md được tick, DECISIONS.md có giả định, xóa tiến độ', async () => {
    const s = await setup([(cwd) => {
      write(cwd, 'backend/src/modules/orders/orders.service.ts', 'svc\n');
      return { text: 'xong\n{"done":true,"assumptions":["Sắp xếp | Mới nhất trước | Best practice"],"needShared":[]}' };
    }]);
    const base = await s.git.head();
    const r = await runBuildSession(s.input);
    expect(r.rounds).toBe(0);
    expect(r.g4.passed).toBe(true);
    expect(r.commit).not.toBe(base);
    expect((await s.git.raw(['log', '-1', '--format=%s'])).trim()).toBe('feat(orders): T05 Module orders');
    expect(readFileSync(join(s.dir, 'docs/TASKS.md'), 'utf8')).toContain('- [x] **T05 – Module orders**');
    expect(readFileSync(join(s.dir, 'docs/TASKS.md'), 'utf8')).toContain('- [ ] **T04');
    expect(readFileSync(join(s.dir, 'DECISIONS.md'), 'utf8')).toContain('| D001 | T05 | Sắp xếp | Mới nhất trước | Best practice |');
    expect(await s.git.dirty()).toBe(false);
    expect(s.progress.value).toBeNull();
    expect(s.calls[0]!.settingSources).toBe('project,local');
    expect(s.calls[0]!.prompt).toContain('T05');
    expect(s.calls[0]!.prompt).toContain('backend/src/modules/orders/**');
  });

  it('G4 trượt lần 1 → tiếp đúng phiên kèm log lỗi → đạt, rounds 1', async () => {
    const s = await setup([(cwd) => write(cwd, 'backend/src/modules/orders/a.ts', '1\n'), (cwd) => write(cwd, 'backend/src/modules/orders/a.ts', '2\n')], {
      results: { 'npm run lint': [{ code: 1, tail: 'error  no-unused-vars  a.ts' }, { code: 0 }] },
    });
    const r = await runBuildSession(s.input);
    expect(r.rounds).toBe(1);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]!.resume).toBe('s1');
    expect(s.calls[1]!.prompt).toContain('no-unused-vars');
  });

  it('sửa file ngoài vùng sở hữu: hoàn tác, ghi reverted, vòng sau nêu file đó', async () => {
    const s = await setup([
      (cwd) => {
        write(cwd, 'backend/src/modules/orders/a.ts', '1\n');
        write(cwd, 'frontend/src/router.tsx', 'đổi\n');
      },
      () => undefined,
    ]);
    const r = await runBuildSession(s.input);
    expect(readFileSync(join(s.dir, 'frontend/src/router.tsx'), 'utf8')).toBe('router\n');
    expect(r.reverted).toEqual(['frontend/src/router.tsx']);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]!.prompt).toContain('frontend/src/router.tsx');
    expect((await s.git.raw(['show', '--name-only', '--format=', 'HEAD'])).split('\n')).not.toContain('frontend/src/router.tsx');
  });

  it('đổi dependencies trong package.json: bị hoàn tác', async () => {
    const s = await setup([(cwd) => write(cwd, 'backend/package.json', '{"dependencies":{"a":"2.0.0"},"scripts":{"test":"jest"}}\n'), () => undefined], {}, { part: { ...ORDERS, zone: [], restricted: false } });
    const r = await runBuildSession(s.input);
    expect(readFileSync(join(s.dir, 'backend/package.json'), 'utf8')).toContain('"a":"1.0.0"');
    expect(r.reverted).toEqual(['backend/package.json']);
  });

  it('429 (rate): ném RateLimitError, tiến độ giữ mã phiên', async () => {
    const s = await setup([() => ({ code: 1, limited: true, limitKind: 'rate', text: '429' })]);
    await expect(runBuildSession(s.input)).rejects.toBeInstanceOf(RateLimitError);
    expect(s.progress.value?.sessionId).toBe('s1');
  });

  it('tạm dừng giữa phiên: ném, giữ tiến độ; chạy lại tiếp đúng phiên với lời "Tiếp tục"', async () => {
    const ctl = new AbortController();
    const s = await setup([(cwd) => {
      write(cwd, 'backend/src/modules/orders/dang-do.ts', 'x\n');
      ctl.abort();
      return { code: 1, text: '' };
    }, () => undefined], {}, { signal: ctl.signal });
    await expect(runBuildSession(s.input)).rejects.toThrow(/tạm dừng/i);
    expect(s.progress.value?.sessionId).toBe('s1');
    const r = await runBuildSession({ ...s.input, signal: undefined });
    expect(s.calls[1]!.resume).toBe('s1');
    expect(s.calls[1]!.prompt).toMatch(/Tiếp tục/);
    expect(r.g4.passed).toBe(true);
    expect((await s.git.raw(['show', '--name-only', '--format=', 'HEAD'])).split('\n')).toContain('backend/src/modules/orders/dang-do.ts');
  });

  it('hết vòng: review → AwaitUserError; auto → vòng 3 dùng model mạnh hơn', async () => {
    const fail = { results: { 'npm run lint': { code: 1, tail: 'lỗi mãi' } } };
    const s = await setup([() => undefined], fail);
    await expect(runBuildSession(s.input)).rejects.toBeInstanceOf(AwaitUserError);
    expect(s.calls).toHaveLength(3);
    const a = await setup([() => undefined], fail, { runMode: 'auto' });
    await expect(runBuildSession(a.input)).rejects.toBeInstanceOf(AwaitUserError);
    expect(a.calls).toHaveLength(4);
    expect(a.calls[3]!.model).toBe('m-manh');
    expect(a.calls[0]!.model).toBe('m-thuong');
  });

  it('Agent chưa báo xong (done false) dù G4 đạt: nhắc làm tiếp, không commit sớm', async () => {
    const s = await setup([() => ({ text: '{"done":false,"assumptions":[],"needShared":[]}' }), () => undefined]);
    const r = await runBuildSession(s.input);
    expect(s.calls).toHaveLength(2);
    expect(r.rounds).toBe(1);
  });

  it('quy tắc chung qua system prompt ở mọi lượt (cả lượt tiếp tục); lệnh lọc log được phép; prompt trỏ gói ngữ cảnh', async () => {
    const s = await setup([(cwd) => write(cwd, 'backend/src/modules/orders/a.ts', '1\n'), (cwd) => write(cwd, 'backend/src/modules/orders/a.ts', '2\n')], {
      results: { 'npm run lint': [{ code: 1, tail: 'lỗi lint' }, { code: 0 }] },
    }, { brief: 'docs/build/orders.md' });
    await runBuildSession(s.input);
    expect(s.calls.map((c) => c.appendSystemPrompt)).toEqual([BUILD_SYSTEM, BUILD_SYSTEM]);
    expect(BUILD_SYSTEM).toContain('KHÔNG git commit');
    expect(BUILD_SYSTEM).toContain('tail -n 60');
    expect(s.calls[0]!.allow).toEqual(expect.arrayContaining(['Read', 'Edit', 'Bash(tail:*)', 'Bash(grep:*)']));
    expect(s.calls[0]!.prompt).toContain('Đọc `docs/build/orders.md` trước');
    // Quy tắc chung không lặp lại trong prompt lượt đầu.
    expect(s.calls[0]!.prompt).not.toContain('KHÔNG git commit');
  });

  it('token cache cộng riêng vào kết quả phần build', async () => {
    const s = await setup([(cwd) => {
      write(cwd, 'backend/src/modules/orders/a.ts', '1\n');
      return { tokensIn: 1_000, cacheReadTokens: 900 };
    }]);
    const r = await runBuildSession(s.input);
    expect(r.tokensIn).toBe(1_000);
    expect(r.cacheReadTokens).toBe(900);
    expect(r.freshSessions).toBe(0);
  });

  it('phần nền tảng: mỗi task một phiên; xong task mới mở phiên mới cho task kế (kèm file đã đổi, giả định); G4 một lần ở cuối', async () => {
    const s = await setup([
      (cwd) => {
        write(cwd, 'backend/src/modules/orders/a.ts', '1\n');
        return { text: '{"done":true,"assumptions":["A | B | C"],"needShared":[]}' };
      },
      (cwd) => write(cwd, 'backend/src/modules/orders/b.ts', '2\n'),
      (cwd) => write(cwd, 'frontend/src/router.tsx', 'r2\n'),
    ], {}, { part: FOUNDATION, commitMessage: 'feat: T01–T03 Nền tảng' });
    const r = await runBuildSession(s.input);
    expect(s.calls.map((c) => c.resume ?? null)).toEqual([null, null, null]);
    expect(s.calls[0]!.prompt).toContain('Làm task T01');
    expect(s.calls[0]!.prompt).toContain('KHÔNG làm task sau');
    expect(s.calls[1]!.prompt).toContain('Làm task T02');
    expect(s.calls[1]!.prompt).toContain('T01 đã xong ở phiên trước');
    expect(s.calls[1]!.prompt).toContain('backend/src/modules/orders/a.ts');
    expect(s.calls[1]!.prompt).toContain('A | B | C');
    expect(s.calls[2]!.prompt).toContain('T01, T02 đã xong');
    expect(s.calls.every((c) => c.appendSystemPrompt === BUILD_SYSTEM)).toBe(true);
    expect(s.notes.filter((n) => n.startsWith('G4'))).toHaveLength(1);
    expect(s.notes).toContain('T01 xong · phiên mới cho T02');
    expect(r.freshSessions).toBe(2);
    expect(r.rounds).toBe(0);
    expect(r.assumptions).toEqual(['A | B | C']);
    expect(await s.git.dirty()).toBe(false);
  });

  it('task chưa xong (dù phiên dài): tiếp đúng phiên, không cắt giữa task; xong rồi mới sang phiên mới', async () => {
    const s = await setup([
      () => ({ text: '{"done":false,"assumptions":[],"needShared":[]}', contextTokens: 400_000 }),
      () => undefined,
      () => undefined,
      () => undefined,
    ], {}, { part: FOUNDATION });
    const r = await runBuildSession(s.input);
    expect(s.calls.map((c) => c.resume ?? null)).toEqual([null, 's1', null, null]);
    expect(s.calls[1]!.prompt).toContain('T01 chưa xong');
    expect(r.rounds).toBe(1);
    expect(r.freshSessions).toBe(2);
  });

  it('phần một task (module) phiên dài mà chưa xong: tiếp đúng phiên, không mở phiên mới', async () => {
    const s = await setup([
      () => ({ text: '{"done":false,"assumptions":[],"needShared":[]}', contextTokens: 400_000 }),
      (cwd) => write(cwd, 'backend/src/modules/orders/a.ts', '1\n'),
    ]);
    const r = await runBuildSession(s.input);
    expect(s.calls[1]!.resume).toBe('s1');
    expect(r.freshSessions).toBe(0);
    expect(r.rounds).toBe(1);
  });

  it('chạy tiếp phần nền tảng đang dở ở T02: tiếp đúng phiên của T02, giữ giả định của T01', async () => {
    const s = await setup([() => undefined, () => undefined], {}, { part: FOUNDATION });
    s.progress.value = { sessionId: 's9', base: await s.git.head(), round: 0, worktree: null, branch: null, stash: null, assumptions: ['X | Y | Z'], step: 1 };
    const r = await runBuildSession(s.input);
    expect(s.calls[0]!.resume).toBe('s9');
    expect(s.calls[0]!.prompt).toContain('Tiếp tục T02');
    expect(s.calls[1]!.resume).toBeUndefined();
    expect(s.calls[1]!.prompt).toContain('Làm task T03');
    expect(r.assumptions).toContain('X | Y | Z');
  });

  it('task giữa phần chưa xong sau hết vòng: dừng chờ người dùng, nêu đúng task', async () => {
    const s = await setup([() => ({ text: '{"done":false,"assumptions":[],"needShared":[]}' })], {}, { part: FOUNDATION });
    await expect(runBuildSession(s.input)).rejects.toThrow(/T01 chưa xong sau 2 vòng/);
  });

  it('lần lượt: xin file chung → được mở vùng cho đúng file đó (không phải file cấm)', async () => {
    const s = await setup([
      () => ({ text: '{"done":false,"assumptions":[],"needShared":[{"path":"frontend/src/router.tsx","why":"thêm route"},{"path":"docs/API.md","why":"x"}]}' }),
      (cwd) => {
        write(cwd, 'frontend/src/router.tsx', 'route mới\n');
        write(cwd, 'docs/API.md', 'sửa\n');
      },
      () => undefined,
    ]);
    const r = await runBuildSession(s.input);
    expect(readFileSync(join(s.dir, 'frontend/src/router.tsx'), 'utf8')).toBe('route mới\n');
    expect(r.reverted).toEqual(['docs/API.md']);
  });
});
