#!/usr/bin/env node
// Quét bí mật trước khi đẩy lên GitHub (skill: git-push-safety).
//   node scripts/secret-scan.mjs [thư mục]      → mặc định thư mục hiện tại
// Chỉ quét các file SẼ được đẩy:
//   - là git repo: `git ls-files --cached --others --exclude-standard` (tôn trọng .gitignore)
//   - chưa là git repo: duyệt cây, bỏ qua node_modules/dist/.git/runs/.golden
// Thoát 1 nếu có phát hiện mức CHẶN, 0 nếu sạch. Không in giá trị bí mật (chỉ in 4 ký tự đầu).
// Bỏ qua một dòng có chủ đích: thêm chú thích `secret-scan:allow` trên cùng dòng.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'runs', '.golden', 'coverage', '.turbo', 'playwright-report', 'test-results']);
const MAX_BYTES = 2 * 1024 * 1024;

/** Mật khẩu demo được phép trong chuỗi kết nối DB (dev local, đã công khai trong .env.example). */
const DEMO_PASSWORDS = new Set(['app', 'postgres', 'password', 'dev', 'test', 'example', 'changeme', 'aipso', 'secret']);

const CONTENT_RULES = [
  { id: 'anthropic-key', re: /sk-ant-[A-Za-z0-9_-]{20,}/g, msg: 'Anthropic API key' },
  { id: 'openai-key', re: /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g, msg: 'OpenAI API key' },
  { id: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/g, msg: 'GitHub token' },
  { id: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/g, msg: 'AWS access key' },
  { id: 'google-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, msg: 'Google API key' },
  { id: 'slack-token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, msg: 'Slack token' },
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g, msg: 'Khóa riêng (private key)' },
];

const FILE_RULES = [
  { test: (n) => /^\.env(\..+)?$/.test(n) && !/\.(example|sample|template)$/.test(n), msg: 'File .env (chứa cấu hình thật)' },
  { test: (n) => /\.(pem|key|p12|pfx|keystore|jks)$/i.test(n), msg: 'File khóa/chứng chỉ' },
  { test: (n) => /^id_(rsa|dsa|ecdsa|ed25519)$/.test(n), msg: 'Khóa SSH riêng' },
  { test: (n) => /^(credentials|\.credentials)\.json$|^\.netrc$|^\.npmrc$|^\.pgpass$/.test(n), msg: 'File thông tin đăng nhập' },
  { test: (n) => n === 'settings.local.json', msg: 'Cấu hình cục bộ Claude Code' },
];

function listFiles() {
  if (existsSync(join(root, '.git'))) {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' });
    return out.split('\0').filter(Boolean);
  }
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(p); } else files.push(relative(root, p).replaceAll('\\', '/'));
    }
  };
  walk(root);
  return files;
}

const mask = (s) => `${s.slice(0, 4)}…(${s.length} ký tự)`;
const findings = [];
const add = (file, line, rule, sample) => findings.push({ file, line, rule, sample });

for (const rel of listFiles()) {
  const name = basename(rel);
  for (const r of FILE_RULES) if (r.test(name)) add(rel, 0, r.msg, '');
  const abs = join(root, rel);
  let buf;
  try { if (statSync(abs).size > MAX_BYTES) continue; buf = readFileSync(abs); } catch { continue; }
  if (buf.includes(0)) continue; // file nhị phân
  const lines = buf.toString('utf8').split(/\r?\n/);
  lines.forEach((text, i) => {
    if (text.includes('secret-scan:allow')) return;
    for (const r of CONTENT_RULES) for (const m of text.matchAll(r.re)) add(rel, i + 1, r.msg, mask(m[0]));
    for (const m of text.matchAll(/\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|amqp):\/\/([^:\s/@]+):([^@\s]+)@([^/\s:]+)/gi)) {
      const pass = decodeURIComponent(m[3]);
      const local = /^(localhost|127\.0\.0\.1|db|postgres|redis|mysql)$/i.test(m[4]);
      if (!(local && DEMO_PASSWORDS.has(pass.toLowerCase()))) add(rel, i + 1, `Chuỗi kết nối ${m[1]} có mật khẩu thật`, mask(pass));
    }
  });
}

if (!findings.length) {
  console.log(`✅ secret-scan: sạch – không thấy bí mật trong ${root}`);
  process.exit(0);
}
console.error(`⛔ secret-scan: ${findings.length} phát hiện – KHÔNG ĐƯỢC ĐẨY cho tới khi xử lý:`);
for (const f of findings) console.error(`  - ${f.file}${f.line ? `:${f.line}` : ''}  ${f.rule}${f.sample ? `  [${f.sample}]` : ''}`);
console.error('Cách xử lý: xóa bí mật khỏi file (đưa vào .env đã gitignore), thêm file vào .gitignore, hoặc nếu chắc chắn là dữ liệu demo thì thêm chú thích "secret-scan:allow" trên dòng đó.');
process.exit(1);
