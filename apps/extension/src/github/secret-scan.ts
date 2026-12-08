// Quét bí mật trước khi đẩy (M5). Cùng quy tắc với scripts/secret-scan.mjs (skill git-push-safety): sửa một bên thì sửa cả hai.
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { git } from './git.js';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'runs', '.golden', 'coverage', '.turbo', 'playwright-report', 'test-results', '.aipso']);
const MAX_BYTES = 2 * 1024 * 1024;
/** Mật khẩu demo được phép trong chuỗi kết nối DB local (đã công khai trong .env.example). */
const DEMO_PASSWORDS = new Set(['app', 'postgres', 'password', 'dev', 'test', 'example', 'changeme', 'aipso', 'secret']);

const CONTENT_RULES: { re: RegExp; msg: string }[] = [
  { re: /sk-ant-[A-Za-z0-9_-]{20,}/g, msg: 'Anthropic API key' },
  { re: /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g, msg: 'OpenAI API key' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/g, msg: 'GitHub token' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, msg: 'AWS access key' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, msg: 'Google API key' },
  { re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, msg: 'Slack token' },
  { re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g, msg: 'Khóa riêng (private key)' },
];
const FILE_RULES: { test: (n: string) => boolean; msg: string }[] = [
  { test: (n) => /^\.env(\..+)?$/.test(n) && !/\.(example|sample|template)$/.test(n), msg: 'File .env (chứa cấu hình thật)' },
  { test: (n) => /\.(pem|key|p12|pfx|keystore|jks)$/i.test(n), msg: 'File khóa/chứng chỉ' },
  { test: (n) => /^id_(rsa|dsa|ecdsa|ed25519)$/.test(n), msg: 'Khóa SSH riêng' },
  { test: (n) => /^(credentials|\.credentials)\.json$|^\.netrc$|^\.npmrc$|^\.pgpass$/.test(n), msg: 'File thông tin đăng nhập' },
  { test: (n) => n === 'settings.local.json', msg: 'Cấu hình cục bộ Claude Code' },
];

const mask = (s: string) => `${s.slice(0, 4)}…(${s.length} ký tự)`;

/** File sẽ đẩy: git repo thì theo git (tôn trọng .gitignore), chưa là repo thì duyệt cây (bỏ node_modules, dist…). */
async function listFiles(root: string): Promise<string[]> {
  if (existsSync(join(root, '.git'))) {
    return (await git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  }
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(p);
      } else out.push(relative(root, p).split('\\').join('/'));
    }
  };
  await walk(root);
  return out;
}

/** Trả danh sách phát hiện dạng "file:dòng loại [4 ký tự đầu…]"; rỗng là sạch. Không bao giờ trả giá trị bí mật. */
export async function scanSecrets(root: string): Promise<string[]> {
  const findings: string[] = [];
  const add = (file: string, line: number, msg: string, sample = '') => findings.push(`${file}${line ? `:${line}` : ''} ${msg}${sample ? ` [${sample}]` : ''}`);
  for (const rel of await listFiles(root)) {
    const name = basename(rel);
    for (const r of FILE_RULES) if (r.test(name)) add(rel, 0, r.msg);
    const abs = join(root, rel);
    let buf: Buffer;
    try {
      if ((await stat(abs)).size > MAX_BYTES) continue;
      buf = await readFile(abs);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    buf.toString('utf8').split(/\r?\n/).forEach((text, i) => {
      if (text.includes('secret-scan:allow')) return;
      for (const r of CONTENT_RULES) for (const m of text.matchAll(r.re)) add(rel, i + 1, r.msg, mask(m[0]));
      for (const m of text.matchAll(/\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|amqp):\/\/([^:\s/@]+):([^@\s]+)@([^/\s:]+)/gi)) {
        const pass = decodeURIComponent(m[3]!);
        const local = /^(localhost|127\.0\.0\.1|db|postgres|redis|mysql)$/i.test(m[4]!);
        if (!(local && DEMO_PASSWORDS.has(pass.toLowerCase()))) add(rel, i + 1, `Chuỗi kết nối ${m[1]} có mật khẩu thật`, mask(pass));
      }
    });
  }
  return findings;
}
