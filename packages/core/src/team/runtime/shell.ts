import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { connect } from 'node:net';
import { dirname } from 'node:path';

/** Số dòng cuối giữ lại trong kết quả (log đầy đủ ghi ra file). */
export const TAIL_LINES = 40;

export interface RunResult {
  code: number;
  /** TAIL_LINES dòng cuối của stdout + stderr. */
  tail: string;
  ms: number;
  timedOut: boolean;
}

/** Lệnh hệ thống mà G3 (và Build Agent) dùng; tiêm vào để test dùng bản giả. */
export interface Shell {
  run(cmd: string, args: string[], o: { cwd: string; timeoutMs: number; logFile?: string; signal?: AbortSignal }): Promise<RunResult>;
  /** Tiến trình nền (backend để kiểm health); stop() dừng cả cây tiến trình con. */
  start(cmd: string, args: string[], o: { cwd: string; logFile?: string }): { exited: Promise<number>; stop(): Promise<void>; tail(): string };
  portFree(port: number): Promise<boolean>;
  /** null khi không kết nối được hoặc quá thời gian. */
  httpGet(url: string, timeoutMs: number): Promise<{ status: number; body: string } | null>;
}

const ESC = String.fromCharCode(27);
const ANSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
const stripAnsi = (s: string) => s.replace(ANSI_RE, '');

const WIN = process.platform === 'win32';
/** npm, npx trên Windows là file .cmd: Node 22 chỉ chạy được qua shell. */
const viaShell = (cmd: string) => WIN && /^(npm|npx)(\.cmd)?$/i.test(cmd);
const quote = (a: string) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

/** Giữ n dòng cuối, không nối cả đầu ra vào bộ nhớ (npm install in rất nhiều). */
class TailBuffer {
  #lines: string[] = [];
  #partial = '';
  push(chunk: string): void {
    const parts = (this.#partial + chunk).split(/\r?\n/);
    this.#partial = parts.pop() ?? '';
    for (const l of parts) {
      this.#lines.push(l);
      if (this.#lines.length > TAIL_LINES) this.#lines.shift();
    }
  }
  text(): string {
    const all = this.#partial ? [...this.#lines, this.#partial].slice(-TAIL_LINES) : this.#lines;
    return all.join('\n');
  }
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

function launch(cmd: string, args: string[], cwd: string, logFile?: string) {
  const shell = viaShell(cmd);
  const child = shell
    ? spawn([cmd, ...args.map(quote)].join(' '), { cwd, shell: true, windowsHide: true })
    : spawn(cmd, args, { cwd, windowsHide: true, detached: !WIN });
  const tail = new TailBuffer();
  let log: WriteStream | undefined;
  if (logFile) {
    mkdirSync(dirname(logFile), { recursive: true });
    log = createWriteStream(logFile);
  }
  const onData = (raw: string) => {
    const s = stripAnsi(raw);
    tail.push(s);
    log?.write(s);
  };
  // setEncoding giải mã theo luồng: ký tự UTF-8 nhiều byte bị cắt giữa hai đoạn dữ liệu không bị vỡ.
  child.stdout?.setEncoding('utf8').on('data', onData);
  child.stderr?.setEncoding('utf8').on('data', onData);
  // Chỉ trả kết quả khi file log đã ghi xong (log.end() là bất đồng bộ; đọc log ngay sau đó có thể thiếu dòng).
  const finish = (code: number, resolve: (n: number) => void) => (log ? log.end(() => resolve(code)) : resolve(code));
  const exited = new Promise<number>((resolve) => {
    child.on('error', (e) => {
      tail.push(`\n${e.message}\n`);
      finish(127, resolve);
    });
    child.on('close', (code) => finish(code ?? 1, resolve));
  });
  return { child, tail, exited };
}

function canConnect(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = connect({ port, host });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(1000, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

export function nodeShell(): Shell {
  return {
    async run(cmd, args, o) {
      const t0 = Date.now();
      const { child, tail, exited } = launch(cmd, args, o.cwd, o.logFile);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        tail.push(`\nQuá thời gian ${Math.round(o.timeoutMs / 1000)} giây, đã dừng lệnh.\n`);
        killTree(child);
      }, o.timeoutMs);
      const onAbort = () => killTree(child);
      o.signal?.addEventListener('abort', onAbort, { once: true });
      if (o.signal?.aborted) onAbort();
      const code = await exited;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      return { code: timedOut && code === 0 ? 1 : code, tail: tail.text(), ms: Date.now() - t0, timedOut };
    },
    start(cmd, args, o) {
      const { child, tail, exited } = launch(cmd, args, o.cwd, o.logFile);
      return {
        exited,
        tail: () => tail.text(),
        stop: async () => {
          killTree(child);
          await exited;
        },
      };
    },
    // Kết nối được là có chương trình đang nghe (kể cả nghe trên :: hoặc 0.0.0.0 như Docker), tức cổng bận.
    portFree: async (port) => !(await canConnect(port, '127.0.0.1')) && !(await canConnect(port, '::1')),
    async httpGet(url, timeoutMs) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        return { status: res.status, body: await res.text() };
      } catch {
        return null;
      }
    },
  };
}
