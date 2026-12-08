import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Nội dung các file khung lúc chụp: đường dẫn tương đối (dấu /) → nội dung. */
export type Snapshot = Map<string, string>;
export interface FileChange {
  path: string;
  /** null = file mới. */
  before: string | null;
  /** null = file bị xóa. */
  after: string | null;
}

/** Thư mục không chụp: thư viện, bản build, mã sinh, git. */
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'generated', 'coverage', 'playwright-report', 'test-results', '.aipso', '.metrics']);
/** File trình biên dịch tự ghi, không phải Agent sửa. */
const SKIP_FILE = /\.tsbuildinfo$/;
const MAX_BYTES = 1_000_000;

export function snapshot(dir: string): Snapshot {
  const out: Snapshot = new Map();
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(p);
      } else if (e.isFile() && !SKIP_FILE.test(e.name) && statSync(join(dir, p)).size <= MAX_BYTES) out.set(p, readFileSync(join(dir, p), 'utf8'));
    }
  };
  walk('');
  return out;
}

export function diffSnapshots(before: Snapshot, after: Snapshot): FileChange[] {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  return paths
    .map((path) => ({ path, before: before.get(path) ?? null, after: after.get(path) ?? null }))
    .filter((c) => c.before !== c.after);
}

/** File Agent sửa khung không được đụng: tài liệu đặc tả, test nghiệm thu, hợp đồng dữ liệu, lockfile, cổng cố định (R-CFG, L-12). */
const FORBIDDEN = [/^docs\//, /^acceptance\//, /^CONSTITUTION\.md$/, /^PROMPT\.md$/, /^backend\/prisma\/schema\.prisma$/, /^\.aipso\//, /(^|\/)package-lock\.json$/, /^docker-compose\.yml$/, /^scripts\/doctor\.config\.json$/];
const DEP_KEYS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'overrides'] as const;

/** Lệnh kiểm (scripts) và cấu hình jest: Agent đổi được là vô hiệu được cổng G3 ("lint": "echo ok"). */
function gatesOf(text: string | null): string {
  if (text === null) return '';
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    return JSON.stringify([j.scripts ?? null, j.jest ?? null]);
  } catch {
    return text;
  }
}

function depsOf(text: string | null): string {
  if (text === null) return '';
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    return JSON.stringify(DEP_KEYS.map((k) => j[k] ?? null));
  } catch {
    return text;
  }
}

/** Lý do vòng sửa không hợp lệ (tiếng Việt); rỗng = hợp lệ. */
export function fixViolations(changes: FileChange[]): string[] {
  const out: string[] = [];
  for (const c of changes) {
    if (FORBIDDEN.some((re) => re.test(c.path))) out.push(`Không được sửa ${c.path}`);
    else if (/(^|\/)package\.json$/.test(c.path)) {
      if (depsOf(c.before) !== depsOf(c.after)) out.push(`Không được đổi phiên bản thư viện trong ${c.path}`);
      if (gatesOf(c.before) !== gatesOf(c.after)) out.push(`Không được đổi scripts hoặc cấu hình jest trong ${c.path}`);
    }
  }
  return out;
}

function write(dir: string, path: string, text: string | null): void {
  const abs = join(dir, path);
  if (text === null) rmSync(abs, { force: true });
  else {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  }
}

/** Hoàn tác một vòng sửa: file về nội dung trước, file mới bị xóa. */
export function restore(dir: string, changes: FileChange[]): void {
  for (const c of changes) write(dir, c.path, c.before);
}

/** Áp bản vá đã lưu khi mọi file hiện đúng bản trước (khung dựng lại y như lần trước); lệch thì không ghi gì. */
export function applyPatch(dir: string, changes: FileChange[]): boolean {
  const current = (p: string) => {
    try {
      return readFileSync(join(dir, p), 'utf8');
    } catch {
      return null;
    }
  };
  if (!changes.every((c) => current(c.path) === c.before)) return false;
  for (const c of changes) write(dir, c.path, c.after);
  return true;
}

/** Dòng JSON kết thúc của Agent sửa khung: {"fixed":[...],"designIssue":null|"..."}. Không có thì coi như không kết luận. */
export function parseFixVerdict(text: string): { fixed: string[]; designIssue: string | null } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
  for (const l of lines.reverse()) {
    try {
      const j = JSON.parse(l) as { fixed?: unknown; designIssue?: unknown };
      if (Array.isArray(j.fixed)) return { fixed: j.fixed.filter((x): x is string => typeof x === 'string'), designIssue: typeof j.designIssue === 'string' && j.designIssue ? j.designIssue : null };
    } catch {
      /* dòng khác */
    }
  }
  return { fixed: [], designIssue: null };
}
