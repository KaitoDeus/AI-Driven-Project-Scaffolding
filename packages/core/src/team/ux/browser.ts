import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { PageCheck } from '@aipso/contracts';
import { AiUnavailableError } from '../types';

const run = promisify(execFile);

const BROWSER_CANDIDATES = (env: NodeJS.ProcessEnv): string[] => {
  const pf = env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA || '';
  const list = [
    env.CHROME_PATH,
    join(pf, 'Google/Chrome/Application/chrome.exe'),
    join(pf86, 'Google/Chrome/Application/chrome.exe'),
    local && join(local, 'Google/Chrome/Application/chrome.exe'),
    join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
    join(pf, 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ];
  return [...new Set(list.filter((p): p is string => !!p && existsSync(p)))];
};

/** Chrome trước, rồi Edge (khớp cdp.mjs; Edge headless hay treo mouseWheel), sau cùng Chromium; CHROME_PATH chỉ dùng khi file có thật. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env): string | null {
  return BROWSER_CANDIDATES(env)[0] ?? null;
}

export interface InspectExecError {
  stderr?: string;
  message?: string;
  killed?: boolean;
  signal?: NodeJS.Signals | null;
  code?: unknown;
}

/** Tách dòng lỗi thật từ stderr của Node (tránh slice(-400) cắt ngay đoạn mã `; }, timeoutMs);`). */
export function formatInspectError(err: InspectExecError): string {
  const raw = (err.stderr ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) {
    if (err.killed || err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT') return 'quá thời gian chạy inspect.mjs (180s)';
    return 'không có thông báo lỗi';
  }
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const errIdx = lines.findIndex((l) => /^(?:[A-Z]\w*Error|Error):\s*.+/.test(l));
  if (errIdx >= 0) {
    const errLine = lines[errIdx]!;
    const frameLine = lines.slice(errIdx + 1).find((l) => l.startsWith('at '));
    const frameMatch = frameLine?.match(/([^/\\()\s]+:\d+):\d+\)?$/);
    const out = frameMatch ? `${errLine} (${frameMatch[1]})` : errLine;
    return out.slice(0, 300);
  }
  const clean = lines.filter((l) => !/^file:\/\/\/.+:\d+$/.test(l) && !/^\^+$/.test(l) && !/^Node\.js v\d+/.test(l));
  return (clean.join(' | ') || raw).slice(-300);
}

export interface InspectOptions {
  skillsDir: string;
  htmlPath: string;
  outDir: string;
  kind: 'app' | 'page';
  browser: string | null;
  /** Thư mục làm việc của inspect.mjs (chứa .taste-skill/direction.json do draw.mjs ghi). */
  cwd?: string;
}

const NO_BROWSER = 'Không tìm thấy Microsoft Edge hoặc Google Chrome để chụp mockup. Cài Edge rồi bấm Chạy tiếp.';

type Finding = { level: string; id: string; message?: string };

/**
 * Chụp 390/768/1440 px và đo bằng inspect.mjs + lint.mjs của taste (đóng gói sẵn), rồi đo thêm bằng cdp.mjs:
 * nút data-primary có nằm trong 900 px đầu ở 1440 px không, và lỗi console (gồm console.assert sai).
 */
export async function inspectPage(o: InspectOptions): Promise<PageCheck> {
  if (!o.browser) throw new AiUnavailableError(NO_BROWSER);
  mkdirSync(o.outDir, { recursive: true });
  const scripts = join(o.skillsDir, 'taste/scripts');
  const mode = o.kind === 'app' ? ['--app'] : [];
  // Trong VS Code, process.execPath là Electron: ELECTRON_RUN_AS_NODE để chạy script như Node.
  const baseEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', TASTE_SKILL_TMP: o.outDir };
  const makeOpts = (browserPath: string) => ({
    cwd: o.cwd ?? o.outDir,
    env: { ...baseEnv, CHROME_PATH: browserPath },
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });

  // Nếu trình duyệt chính lỗi CDP trước khi ghi report.json: thử thêm 1 lần (trình duyệt dự phòng nếu khác, hoặc chạy lại chính nó).
  const installed = existsSync(o.browser) ? BROWSER_CANDIDATES(process.env) : [];
  const alt = !process.env.CHROME_PATH || !existsSync(process.env.CHROME_PATH) ? installed.find((b) => b !== o.browser) : undefined;
  const attempts = existsSync(o.browser) ? [o.browser, alt ?? o.browser] : [o.browser];

  const reportPath = join(o.outDir, 'report.json');
  // Xóa report.json cũ (vòng trước của cùng trang) để tránh đọc nhầm kết quả cũ nếu inspect.mjs lần này lỗi.
  rmSync(reportPath, { force: true });
  let activeBrowser = o.browser;
  let lastInsp: InspectExecError = {};
  for (const browserPath of attempts) {
    activeBrowser = browserPath;
    // inspect.mjs thoát mã khác 0 khi có FAIL: vẫn đọc report.json.
    lastInsp = (await run(process.execPath, [join(scripts, 'inspect.mjs'), ...mode, o.htmlPath, '--out', o.outDir], makeOpts(browserPath)).catch((e: InspectExecError) => e)) as InspectExecError;
    if (existsSync(reportPath)) break;
  }
  if (!existsSync(reportPath)) throw new Error(`inspect.mjs không ghi báo cáo cho ${o.htmlPath}: ${formatInspectError(lastInsp)}`);
  const lint = (await run(process.execPath, [join(scripts, 'lint.mjs'), ...mode, o.htmlPath], makeOpts(activeBrowser)).catch((e: { stdout?: string }) => e)) as { stdout?: string };
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { findings: Finding[] };
  const line = (f: Finding) => `${f.id}: ${(f.message ?? '').slice(0, 200)}`;
  const lintLevel = (lint.stdout ?? '').split(/\n(?=FAIL|WARN)/);
  const lintIn = (level: string) => lintLevel.filter((b) => b.startsWith(level)).flatMap((b) => [...b.matchAll(/^\s*\[([\w-]+)\]\s*(.*)$/gm)].map((m) => `${m[1]}: ${m[2]}`.trim()));

  const shots = ([['mobile', 390], ['tablet', 768], ['desktop', 1440]] as const)
    .map(([name, w]) => ({ w, path: join(o.outDir, `${name}-fold.jpg`) }))
    .filter((s) => existsSync(s.path));

  const extra = await measure(scripts, activeBrowser, o.htmlPath);
  return {
    shots,
    fails: [...report.findings.filter((f) => f.level === 'FAIL').map(line), ...lintIn('FAIL')],
    warns: [...report.findings.filter((f) => f.level === 'WARN').map(line), ...lintIn('WARN')],
    ...extra,
  };
}

async function measure(scripts: string, browserPath: string, htmlPath: string): Promise<Pick<PageCheck, 'primaryAboveFold' | 'consoleErrors'>> {
  const prev = process.env.CHROME_PATH;
  process.env.CHROME_PATH = browserPath;
  const cdp = (await import(pathToFileURL(join(scripts, 'lib/cdp.mjs')).href)) as {
    Browser: { launch(o?: { width?: number; height?: number }): Promise<CdpBrowser> };
  };
  const b = await cdp.Browser.launch({ width: 1440, height: 900 });
  try {
    const page = await b.newPage({ width: 1440, height: 900 });
    const errors: string[] = [];
    b.on(page.sessionId, 'Runtime.consoleAPICalled', (e: { type: string; args: { value?: unknown; description?: string }[] }) => {
      if (e.type === 'error' || e.type === 'assert') errors.push(e.args.map((a) => String(a.value ?? a.description ?? '')).join(' ').trim() || e.type);
    });
    b.on(page.sessionId, 'Runtime.exceptionThrown', (e: { exceptionDetails: { text?: string; exception?: { description?: string } } }) => {
      errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text ?? 'exception');
    });
    await page.send('Runtime.enable');
    await page.goto(pathToFileURL(htmlPath).href, { settleMs: 800 });
    const bottom = (await page.eval(`(() => { const el = document.querySelector('[data-primary]'); if (!el) return null; const r = el.getBoundingClientRect(); return r.bottom + window.scrollY; })()`)) as number | null;
    await page.close();
    return { primaryAboveFold: bottom === null ? null : bottom <= 900, consoleErrors: errors };
  } finally {
    await b.close();
    if (prev === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = prev;
  }
}

interface CdpPage {
  sessionId: string;
  send(method: string, params?: object): Promise<unknown>;
  goto(url: string, o?: { settleMs?: number }): Promise<void>;
  eval(expr: string): Promise<unknown>;
  close(): Promise<void>;
}
interface CdpBrowser {
  newPage(o?: { width?: number; height?: number }): Promise<CdpPage>;
  on(sessionId: string, method: string, fn: (e: never) => void): void;
  close(): Promise<void>;
}
