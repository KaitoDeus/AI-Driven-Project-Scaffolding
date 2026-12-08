import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { GitInfo } from '@aipso/contracts';

const run = promisify(execFile);

/** Tác giả commit do AIPSO tạo khi máy chưa đặt user.name/email (không dùng thông tin cá nhân của người dùng). */
const AUTHOR = ['-c', 'user.name=AIPSO', '-c', 'user.email=aipso@users.noreply.github.com'];

/** Chạy git không qua shell; env thêm (vd. header xác thực) chỉ đi qua biến môi trường, không vào tham số lệnh. */
export async function git(cwd: string, args: string[], env: Record<string, string> = {}, timeout = 60_000): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd,
    timeout,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...env },
  });
  return stdout;
}

/** Có đặt user.name/email chưa; chưa thì commit bằng tên AIPSO. */
async function author(cwd: string): Promise<string[]> {
  const name = await git(cwd, ['config', 'user.name']).catch(() => '');
  return name.trim() ? [] : AUTHOR;
}

/** "Khởi tạo git": nhánh main, commit đầu toàn bộ khung (tôn trọng .gitignore của khung). */
export async function initRepo(dir: string): Promise<void> {
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['add', '-A']);
  await git(dir, [...(await author(dir)), 'commit', '-q', '-m', 'chore: khung project AIPSO']);
}

/** Commit mọi thay đổi chưa commit; không có gì thì trả false. */
export async function commitAll(dir: string, message: string): Promise<boolean> {
  await git(dir, ['add', '-A']);
  if (!(await git(dir, ['status', '--porcelain'])).trim()) return false;
  await git(dir, [...(await author(dir)), 'commit', '-q', '-m', message]);
  return true;
}

/** owner/tên từ URL remote GitHub (https hoặc ssh). */
export function ownerRepoOf(url: string): { owner: string; name: string } | null {
  const m = /github\.com[/:]([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? { owner: m[1]!, name: m[2]! } : null;
}

/** Đọc git của thư mục khung cho M5; chưa là git repo thì null. */
export async function readRepo(dir: string): Promise<GitInfo | null> {
  if (!existsSync(join(dir, '.git'))) return null;
  const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'main')).trim();
  const names = (await git(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').map((s) => s.trim()).filter(Boolean);
  const merged = new Set((await git(dir, ['branch', '--format=%(refname:short)', '--merged', branch]).catch(() => '')).split('\n').map((s) => s.trim()));
  const branches = await Promise.all(
    names.map(async (name) => ({
      name,
      commits: Number((await git(dir, ['rev-list', '--count', name]).catch(() => '0')).trim()) || 0,
      merged: merged.has(name),
      current: name === branch,
    })),
  );
  branches.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
  const log = await git(dir, ['log', '-n', '10', '--format=%h%x1f%s%x1f%cI']).catch(() => '');
  const commits = log
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, subject, at] = l.split('\x1f');
      return { hash: hash!, subject: subject ?? '', at: at ?? '' };
    });
  const dirty = (await git(dir, ['status', '--porcelain'])).split('\n').filter(Boolean).length;
  const url = (await git(dir, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
  const or = url ? ownerRepoOf(url) : null;
  return { branch, branches, commits, dirty, remote: or ? { ...or, url: `https://github.com/${or.owner}/${or.name}` } : null };
}
