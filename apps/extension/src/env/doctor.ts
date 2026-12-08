import { execFile } from 'node:child_process';
import type { AiMode, EnvCheck, EnvReport, EnvStatus, EnvToolId } from '@aipso/contracts';
import { resolveAgyBin } from '@aipso/llm';

export type Exec = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export type SysInfo = {
  totalMemGB: number;
  freeMemGB: number;
  freeDiskGB: number;
  editorVersion: string;
  editorName: string;
  githubSignedIn: boolean;
  /** Settings aipso.ai.mode */
  aiMode: AiMode;
  /** Đã có API key Anthropic trong SecretStorage */
  apiKeySet: boolean;
  /** Đã có API key Google Gemini trong SecretStorage */
  geminiKeySet?: boolean;
  /** Đã có token đăng nhập Antigravity CLI (~/.gemini/antigravity-cli/antigravity-oauth-token). */
  agyOAuthSet?: boolean;
  /** Số model vscode.lm hiện có trong editor. */
  vscodeLmCount?: number;
  /** Edge/Chrome có sẵn để Agent UX/UI chụp mockup (null khi không thấy). */
  browserPath?: string | null;
};

const NOT_FOUND = 127;
const TIMEOUT_MS = 15_000;

function run(file: string, args: string[]): Promise<{ code: number | string; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(file, args, { shell: false, windowsHide: true, timeout: TIMEOUT_MS, encoding: 'utf8' }, (err, stdout, stderr) => {
      const code = err ? ((err as NodeJS.ErrnoException).code ?? (err as { status?: number }).status ?? 1) : 0;
      done({ code: typeof code === 'number' || typeof code === 'string' ? code : 1, stdout: stdout ?? '', stderr: stderr ?? '' });
    });
  });
}

/**
 * Chạy lệnh kiểm tra không qua shell. Trên Windows, công cụ cài qua npm là file .cmd (ví dụ claude.cmd)
 * không chạy trực tiếp được, nên thử lại qua cmd.exe với tham số cố định do code đặt.
 * Lệnh không tồn tại thì trả code 127.
 */
export const defaultExec: Exec = async (cmd, args) => {
  const resolved = cmd === 'agy' ? (resolveAgyBin() ?? cmd) : cmd;
  const first = await run(resolved, args);
  if (first.code !== 'ENOENT' && first.code !== 'EINVAL') return { ...first, code: typeof first.code === 'number' ? first.code : 1 };
  if (process.platform !== 'win32') return { code: NOT_FOUND, stdout: '', stderr: '' };
  // Hỏi where.exe trước (không phụ thuộc ngôn ngữ của Windows); không thấy thì coi là chưa cài.
  const where = await run('where.exe', [resolved]);
  if (where.code !== 0) return { code: NOT_FOUND, stdout: '', stderr: '' };
  const viaCmd = await run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', resolved, ...args]);
  return { code: typeof viaCmd.code === 'number' ? viaCmd.code : 1, stdout: viaCmd.stdout, stderr: viaCmd.stderr };
};

/** Lấy số phiên bản x.y.z đầu tiên trong chuỗi, ví dụ "git version 2.47.0.windows.2" thành [2, 47, 0]. */
function version(text: string): number[] | null {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}
const atLeast = (v: number[], min: number[]) => {
  for (let i = 0; i < min.length; i++) {
    const a = v[i] ?? 0, b = min[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
};
const show = (v: number[] | null) => (v ? v.join('.') : null);

function check(id: EnvToolId, label: string, required: string, found: string | null, status: EnvStatus, installable: boolean, hint: string | null): EnvCheck {
  return { id, label, required, found, status, installable, hint };
}

/** Đăng nhập Claude (gói đang dùng) hoặc API key, tùy aipso.ai.mode. Không gọi AI nên không tốn token; không ghi email. */
async function aiCheck(exec: Exec, sys: SysInfo, claudeInstalled: boolean): Promise<EnvCheck> {
  const req = 'Đăng nhập AI hoặc API key';
  if (sys.aiMode === 'antigravity') {
    const agy = await exec('agy', ['--version']);
    const av = agy.code === 0 ? (show(version(agy.stdout)) ?? agy.stdout.trim()) : null;
    if (agy.code === 0) {
      if (sys.agyOAuthSet === false) {
        return check('ai', 'Đăng nhập AI', req, `Antigravity CLI (${av || 'agy'})`, 'warn', false, 'Đã cài "agy" nhưng chưa thấy token đăng nhập. Mở terminal chạy "agy" để đăng nhập Google.');
      }
      return check('ai', 'Đăng nhập AI', req, `Antigravity CLI (${av || 'agy'})${sys.agyOAuthSet ? ' · đã đăng nhập' : ''}`, 'ok', false, null);
    }
    if ((sys.vscodeLmCount ?? 0) > 0) {
      return check('ai', 'Đăng nhập AI', req, `Editor LM (${sys.vscodeLmCount} model)`, 'ok', false, 'Đang dùng vscode.lm của editor (cài thêm "agy" CLI để chạy đầy đủ công cụ).');
    }
    return check(
      'ai',
      'Đăng nhập AI',
      req,
      sys.agyOAuthSet ? 'Có token OAuth, thiếu lệnh agy' : null,
      'missing',
      true,
      'Chưa cài Antigravity CLI (agy) và editor chưa mở vscode.lm. Mở terminal chạy: powershell -NoProfile -Command "irm https://antigravity.google/cli/install.ps1 | iex" rồi chạy "agy", hoặc đổi nguồn AI.',
    );
  }
  if (sys.aiMode === 'gemini') {
    return sys.geminiKeySet
      ? check('ai', 'Đăng nhập AI', req, 'Google Gemini (đã lưu API key)', 'ok', false, null)
      : check('ai', 'Đăng nhập AI', req, null, 'missing', false, 'Chưa có Gemini API key. Chạy lệnh "AIPSO: Đặt Gemini API key".');
  }
  if (sys.aiMode === 'apiKey') {
    return sys.apiKeySet
      ? check('ai', 'Đăng nhập AI', req, 'API key đã lưu', 'ok', false, null)
      : check('ai', 'Đăng nhập AI', req, null, 'missing', false, 'Chưa có API key. Chạy lệnh "AIPSO: Đặt API key".');
  }
  if (!claudeInstalled) return check('ai', 'Đăng nhập AI', req, null, 'missing', false, 'Cài Claude Code trước, rồi đăng nhập.');
  const st = await exec('claude', ['auth', 'status', '--json']);
  let info: { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown } = {};
  try {
    info = JSON.parse(st.stdout) as typeof info;
  } catch {
    info = {};
  }
  if (info.loggedIn === true) {
    const plan = typeof info.subscriptionType === 'string' ? `, gói ${info.subscriptionType}` : '';
    const via = typeof info.authMethod === 'string' ? info.authMethod : 'Claude';
    return check('ai', 'Đăng nhập AI', req, `Đã đăng nhập (${via}${plan})`, 'ok', false, null);
  }
  return check('ai', 'Đăng nhập AI', req, null, 'missing', false, 'Chưa đăng nhập Claude. Mở terminal chạy "claude auth login", hoặc chọn dùng API key trong Settings.');
}

/** Kiểm 9 thành phần theo thứ tự hiển thị ở M9. Docker chỉ kiểm tra và báo, không cài. */
export async function runDoctor(exec: Exec, sys: SysInfo, now: () => Date = () => new Date()): Promise<EnvReport> {
  const checks: EnvCheck[] = [];

  const ed = version(sys.editorVersion);
  const edOk = ed !== null && atLeast(ed, [1, 107]);
  checks.push(check('editor', 'Editor', 'VS Code 1.107 hoặc Antigravity 2.6', `${sys.editorName} ${sys.editorVersion}`, edOk ? 'ok' : 'missing', false, edOk ? null : 'Cập nhật editor lên bản mới hơn.'));

  const node = await exec('node', ['--version']);
  const nv = node.code === 0 ? version(node.stdout) : null;
  const nodeOk = nv !== null && nv[0] === 22;
  checks.push(check('node', 'Node.js', '22.x', show(nv), nodeOk ? 'ok' : 'missing', true, nodeOk ? null : 'Cần Node.js 22. Bấm "Cài giúp tôi" để cài bằng winget.'));

  const git = await exec('git', ['--version']);
  const gv = git.code === 0 ? version(git.stdout) : null;
  const gitOk = gv !== null && atLeast(gv, [2, 40]);
  checks.push(check('git', 'Git', '2.40 trở lên', show(gv), gitOk ? 'ok' : 'missing', true, gitOk ? null : 'Cần Git 2.40 trở lên. Bấm "Cài giúp tôi" để cài bằng winget.'));

  const claude = await exec('claude', ['--version']);
  const cv = claude.code === 0 ? (show(version(claude.stdout)) ?? claude.stdout.trim()) : null;
  const claudeOptional = sys.aiMode === 'gemini' || sys.aiMode === 'antigravity';
  checks.push(
    check(
      'claude',
      'Claude Code',
      claudeOptional ? 'Tùy chọn (chỉ cần khi dùng Claude)' : 'Đã cài',
      cv,
      claude.code === 0 ? 'ok' : claudeOptional ? 'optional' : 'missing',
      true,
      claude.code === 0 ? null : claudeOptional ? 'Không bắt buộc với nguồn AI đang chọn.' : 'Chưa cài Claude Code. Bấm "Cài giúp tôi".',
    ),
  );

  checks.push(await aiCheck(exec, sys, claude.code === 0));

  const info = await exec('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (info.code === 0) {
    checks.push(check('docker', 'Docker Desktop', 'Đã cài và đang chạy', show(version(info.stdout)), 'ok', false, null));
  } else {
    const dv = await exec('docker', ['--version']);
    checks.push(dv.code === 0
      ? check('docker', 'Docker Desktop', 'Đã cài và đang chạy', show(version(dv.stdout)), 'warn', false, 'Đã cài, chưa chạy. Mở Docker Desktop rồi bấm "Kiểm tra lại".')
      : check('docker', 'Docker Desktop', 'Đã cài và đang chạy', null, 'missing', false, 'Chưa cài Docker Desktop. Tải tại docker.com rồi cài bằng quyền quản trị.'));
  }

  // Agent UX/UI chụp mockup bằng Edge có sẵn trên Windows 10/11 (không tải trình duyệt, NFR-16).
  const browser = sys.browserPath ? sys.browserPath.split(/[\\/]/).pop()! : null;
  checks.push(browser
    ? check('browser', 'Trình duyệt chụp mockup', 'Microsoft Edge hoặc Google Chrome', browser, 'ok', false, null)
    : check('browser', 'Trình duyệt chụp mockup', 'Microsoft Edge hoặc Google Chrome', null, 'missing', false, 'Agent UX/UI cần Edge hoặc Chrome để chụp và tự sửa mockup. Cài Microsoft Edge rồi bấm "Kiểm tra lại".'));

  // Máy 16 GB thường chỉ báo 15,x GB dùng được (phần còn lại dành cho phần cứng), nên lấy ngưỡng 15 GB.
  const ramOk = sys.totalMemGB >= 15;
  checks.push(check('ram', 'RAM', '16 GB khi build 3 worker', `${sys.totalMemGB} GB · trống ${sys.freeMemGB} GB`, ramOk ? 'ok' : 'warn', false, ramOk ? null : 'Dưới 16 GB: AIPSO giảm số worker khi build.'));

  const diskOk = sys.freeDiskGB >= 5;
  checks.push(check('disk', 'Ổ đĩa', '5 GB trống', `còn ${sys.freeDiskGB} GB`, diskOk ? 'ok' : 'missing', false, diskOk ? null : 'Giải phóng ổ đĩa để còn ít nhất 5 GB.'));

  checks.push(check('github', 'GitHub', 'Đăng nhập trong editor', sys.githubSignedIn ? 'Đã đăng nhập' : null, sys.githubSignedIn ? 'ok' : 'optional', false, sys.githubSignedIn ? null : 'Chỉ cần khi đẩy dự án lên GitHub.'));

  return { checkedAt: now().toISOString(), checks };
}
