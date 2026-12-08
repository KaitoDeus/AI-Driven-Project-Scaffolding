import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { SkillCandidate } from '@aipso/contracts';
import { sha256 } from '../../util';

/**
 * Tìm và lấy skill trên skills.sh (S2-24) qua CLI `npx skills` (vercel-labs/skills, cái lõi của find-skills).
 * Tìm và lọc bằng code, không tốn token. Lấy skill về thư mục tạm, quét, rồi Scaffold chép vào `.claude/skills/` của khung.
 */

/** Nguồn tin cậy: skill của các tổ chức này được đề xuất (tick sẵn); nguồn khác chọn được nhưng có cảnh báo. */
export const TRUSTED_OWNERS = ['anthropics', 'vercel-labs', 'supabase', 'prisma', 'microsoft', 'obra', 'mattpocock', 'github', 'currents-dev', 'trailofbits'] as const;
/** Skill gốc mà Stack Pack đã có bản rút gọn: không đề xuất lại. */
export const PACKED_UPSTREAM = new Set(['supabase/agent-skills@supabase-postgres-best-practices', 'vercel-labs/agent-skills@vercel-react-best-practices', 'obra/superpowers@verification-before-completion']);
/** Tên skill chứa các chữ này là của stack khác hoặc hạ tầng khác (khung: React, NestJS, Prisma, PostgreSQL, Docker). */
const OFF_STACK = /\b(vue|nuxt|angular|svelte|next|nextjs|django|flask|fastapi|laravel|rails|spring|dotnet|aspnet|flutter|swift|kotlin|android|ios|mongo|mongodb|mysql|sqlite|clickhouse|neon|aurora|aws|azure|gcp|firebase|supabase|planetscale|drizzle|expo|react-native|golang|python|rust|php|ruby|oracle)\b/i;
export const MIN_INSTALLS = 1000;
export const PER_WISH = 3;

/** Ý tiếng Việt thường gặp → từ khóa tìm (skills.sh tìm bằng tiếng Anh). Từ không dấu giữ nguyên. */
const VI_KEYWORDS: [RegExp, string][] = [
  [/cơ sở dữ liệu|csdl|\bdb\b|database|truy vấn|postgres/i, 'postgres'],
  [/tối ưu|hiệu năng|nhanh hơn|performance/i, 'performance'],
  [/bảo mật|an toàn|security/i, 'security'],
  [/kiểm thử|\btest\b|e2e|playwright/i, 'testing'],
  [/giao diện|thiết kế|ui\b|ux\b/i, 'frontend design'],
  [/truy cập|accessibility|a11y/i, 'accessibility'],
  [/thanh toán|payment/i, 'payment'],
  [/gửi mail|email/i, 'email'],
  [/seo/i, 'seo'],
  [/docker|triển khai|deploy/i, 'docker'],
  [/nestjs|backend|api/i, 'nestjs'],
  [/react|frontend/i, 'react'],
  [/prisma/i, 'prisma'],
  [/tailwind/i, 'tailwind'],
  [/review|rà soát code/i, 'code review'],
];

/** Từ khóa tìm cho một ý người dùng: ghép từ khóa nhận ra được; không nhận ra thì giữ phần không dấu của câu. */
export function queryOf(wish: string): string {
  const hits = [...new Set(VI_KEYWORDS.filter(([re]) => re.test(wish)).map(([, k]) => k))];
  if (hits.length) return hits.slice(0, 2).join(' ');
  const ascii = wish.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^a-z0-9 -]/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return ascii.split(' ').slice(0, 4).join(' ');
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const parseCount = (s: string) => {
  const m = /^([\d.]+)\s*([KM]?)$/i.exec(s.trim());
  if (!m) return 0;
  const n = Number(m[1]);
  return Math.round(m[2]?.toUpperCase() === 'M' ? n * 1_000_000 : m[2]?.toUpperCase() === 'K' ? n * 1000 : n);
};

/** Đọc output của `npx skills find <q>` (không phải TTY): "owner/repo@skill 512.5K installs" rồi "└ https://skills.sh/…". */
export function parseFind(text: string): { id: string; repo: string; skill: string; installs: number; url: string }[] {
  const lines = text.replace(ANSI, '').split(/\r?\n/).map((l) => l.trim());
  const out: { id: string; repo: string; skill: string; installs: number; url: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^([\w.-]+\/[\w.-]+)@([\w.-]+)(?:\s+([\d.]+\s*[KM]?)\s+installs?)?$/i.exec(lines[i]!);
    if (!m) continue;
    const next = lines[i + 1] ?? '';
    const url = /https:\/\/skills\.sh\/\S+/.exec(next)?.[0] ?? `https://skills.sh/${m[1]}/${m[2]}`;
    out.push({ id: `${m[1]}@${m[2]}`, repo: m[1]!, skill: m[2]!, installs: m[3] ? parseCount(m[3]) : 0, url });
  }
  return out;
}

/**
 * Lọc và xếp hạng: bỏ skill pack đã có, skill sai stack, dưới MIN_INSTALLS; nguồn tin cậy trước rồi theo lượt cài;
 * giữ PER_WISH kết quả mỗi ý. Đề xuất (tick sẵn) = kết quả đầu của mỗi ý nếu là nguồn tin cậy.
 */
export function rankFor(wish: string, found: ReturnType<typeof parseFind>, taken: Set<string>, limit = PER_WISH): SkillCandidate[] {
  const off = (f: { skill: string; repo: string }) => OFF_STACK.test(f.skill.replace(/-/g, ' ')) || OFF_REPO.test(f.repo.replace(/[-_/]/g, ' '));
  const ok = found.filter((f) => !PACKED_UPSTREAM.has(f.id) && !taken.has(f.id) && !off(f) && f.installs >= MIN_INSTALLS);
  const trusted = (f: { repo: string }) => (TRUSTED_OWNERS as readonly string[]).includes(f.repo.split('/')[0]!.toLowerCase());
  // Liên quan trước: tên skill chứa từ khóa tìm; rồi nguồn tin cậy; rồi giữ thứ tự liên quan của skills.sh.
  const words = queryOf(wish).split(' ').filter((w) => w.length >= 3);
  const named = (f: { skill: string }) => words.some((w) => f.skill.toLowerCase().includes(w));
  const rank = new Map(found.map((f, i) => [f.id, i]));
  const sorted = [...ok].sort((a, b) => Number(named(b)) - Number(named(a)) || Number(trusted(b)) - Number(trusted(a)) || rank.get(a.id)! - rank.get(b.id)!);
  return sorted.slice(0, limit).map((f, i) => ({ ...f, wish, trusted: trusted(f), recommended: i === 0 && trusted(f) }));
}

/** Repo của hạ tầng hoặc nền tảng khác stack khung (skill trong đó thường gắn với nền tảng đó). */
const OFF_REPO = /\b(azure|aws|gcp|google cloud|cloudflare|solana|convex|firebase|supabase|neondatabase|planetscale|clickhouse)\b/i;

/** Ý người dùng là mã một skill cụ thể (chọn từ kết quả tìm ở M1): owner/repo@skill. */
export const SKILL_ID = /^([\w.-]+)\/([\w.-]+)@([\w.-]+)$/;

/** Mẫu nguy hiểm trong file skill: tải rồi chạy, xóa hàng loạt, đọc bí mật, đẩy git. Có thì không cài. */
const DANGER: [RegExp, string][] = [
  [/(curl|wget|iwr|Invoke-WebRequest)[^\n|]*\|\s*(sh|bash|iex|powershell)/i, 'tải rồi chạy lệnh từ mạng'],
  [/rm\s+-rf\s+(\/|~|\$HOME|\*)/i, 'xóa hàng loạt'],
  [/Remove-Item[^\n]*-Recurse[^\n]*(\\|~|\$HOME|C:)/i, 'xóa hàng loạt'],
  [/(cat|type|Get-Content|readFile\w*)\s*\(?['"]?[^\n]*\.env\b(?!\.example)/i, 'đọc file .env'],
  [/git\s+push\s+(-f|--force)/i, 'git push --force'],
  [/(AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,})/, 'chứa khóa bí mật'],
];

export function scanSkill(files: Map<string, string>): string[] {
  const hits: string[] = [];
  for (const [p, c] of files) for (const [re, why] of DANGER) if (re.test(c)) hits.push(`${p}: ${why}`);
  return hits;
}

/** Nội dung skill tải về và mã băm (chốt theo nội dung: skill đổi trên GitHub thì mã băm đổi). */
export interface FetchedSkill { files: Map<string, string>; hash: string }

/** Cửa ra mạng: tiêm vào để test không gọi skills.sh. */
export interface SkillSource {
  find(query: string): Promise<string>;
  /** Lấy một skill về; null khi không lấy được (kèm lý do). */
  fetch(c: { repo: string; skill: string }): Promise<FetchedSkill | { problem: string }>;
}

const WIN = process.platform === 'win32';
function run(args: string[], cwd: string, timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // npx trên Windows là file .cmd: chạy qua shell; tham số đã kiểm dạng owner/repo@skill nên không có ký tự lạ.
    const child = spawn(WIN ? 'npx.cmd' : 'npx', ['-y', 'skills', ...args], { cwd, shell: WIN, windowsHide: true, env: { ...process.env, DISABLE_TELEMETRY: '1', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += String(d)));
    child.stderr.on('data', (d) => (out += String(d)));
    const timer = setTimeout(() => {
      if (WIN && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 1, out: `${out}\n${e.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }); });
  });
}

function readTree(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else files.set(relative(dir, p).split('\\').join('/'), readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
    }
  };
  walk(dir);
  return files;
}

const SAFE = /^[\w.-]+$/;
/** Nguồn thật: `npx skills find` và `npx skills add <repo> -s <skill> -a claude-code -y --copy` trong thư mục tạm. */
export function cliSkillSource(tmpDir: string): SkillSource {
  return {
    async find(query) {
      mkdirSync(tmpDir, { recursive: true });
      const r = await run(['find', query.replace(/[^\w .-]/g, ' ').trim()], tmpDir, 60_000);
      if (r.code !== 0 && !parseFind(r.out).length) throw new Error(r.out.trim().split('\n').slice(-2).join(' ') || 'không chạy được npx skills');
      return r.out;
    },
    async fetch(c) {
      const [owner, repo] = c.repo.split('/');
      if (!owner || !repo || !SAFE.test(owner) || !SAFE.test(repo) || !SAFE.test(c.skill)) return { problem: 'tên skill không hợp lệ' };
      const dir = join(tmpDir, `${owner}__${repo}__${c.skill}`);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const r = await run(['add', `${owner}/${repo}`, '-s', c.skill, '-a', 'claude-code', '-y', '--copy'], dir, 180_000);
      const skillDir = join(dir, '.claude', 'skills', c.skill);
      let files: Map<string, string>;
      try {
        files = readTree(skillDir);
      } catch {
        return { problem: r.out.trim().split('\n').slice(-2).join(' ') || 'không lấy được skill' };
      }
      if (!files.has('SKILL.md')) return { problem: 'skill không có SKILL.md' };
      return { files, hash: sha256(JSON.stringify([...files])) };
    },
  };
}
