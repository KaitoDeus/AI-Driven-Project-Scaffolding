import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { G3_STEPS, type G3Step, type G3StepId } from '@aipso/contracts';
import type { Shell } from './shell';

/** G3 không chạy được vì môi trường (Docker tắt, cổng bận): Agent tổng dừng, người dùng sửa rồi bấm Chạy tiếp. */
export class G3Blocked extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'G3Blocked';
  }
}

const MIN = 60_000;
const INSTALL_MS = 15 * MIN;
const STEP_MS = 5 * MIN;
const BACKEND_PORT = 4000;
const DB_PORT = 5432;
const HEALTH_URL = `http://localhost:${BACKEND_PORT}/api/health`;

export interface G3CheckOptions {
  /** Chạy từ bước này (sau một vòng sửa: từ lint, không cài lại). */
  from?: G3StepId;
  /** Chỉ chạy các bước này (theo thứ tự G3). Không có health thì không kiểm Docker và cổng (G4 của module). */
  only?: G3StepId[];
  /** Thư mục ghi log đầy đủ của từng bước (<bước>.log). */
  logDir?: string;
  signal?: AbortSignal;
  /** Chờ health tối đa (mặc định 60 giây) và khoảng thăm dò (mặc định 1 giây). */
  healthTimeoutMs?: number;
  pollMs?: number;
}

const COMMANDS: Record<Exclude<G3StepId, 'install' | 'health'>, string[]> = {
  lint: ['run', 'lint'],
  typecheck: ['run', 'typecheck'],
  build: ['run', 'build'],
  test: ['test'],
};

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error('Đã hủy G3 theo yêu cầu.');
}

/** Health đạt khi /api/health trả 200 và db "ok" (khung kiểm PostgreSQL bằng SELECT 1). */
function healthy(res: { status: number; body: string } | null): boolean {
  if (!res || res.status !== 200) return false;
  try {
    return (JSON.parse(res.body) as { db?: unknown }).db === 'ok';
  } catch {
    return false;
  }
}

async function health(dir: string, shell: Shell, o: G3CheckOptions): Promise<G3Step> {
  const t0 = Date.now();
  const log = (name: string) => (o.logDir ? join(o.logDir, `${name}.log`) : undefined);
  const up = await shell.run('npm', ['run', 'db:up'], { cwd: dir, timeoutMs: STEP_MS, logFile: log('db-up'), signal: o.signal });
  checkAborted(o.signal);
  if (up.code !== 0) return { id: 'health', ok: false, ms: Date.now() - t0, tail: `npm run db:up lỗi (mã ${up.code}):\n${up.tail}` };

  const backend = shell.start('node', ['backend/dist/main.js'], { cwd: dir, logFile: log('backend') });
  let exitCode: number | null = null;
  void backend.exited.then((c) => (exitCode = c));
  try {
    const deadline = Date.now() + (o.healthTimeoutMs ?? MIN);
    const pollMs = o.pollMs ?? 1000;
    for (;;) {
      checkAborted(o.signal);
      const last = await shell.httpGet(HEALTH_URL, 3000);
      if (last && healthy(last)) return { id: 'health', ok: true, ms: Date.now() - t0, tail: last.body };
      // Đợi một nhịp để tiến trình kịp báo thoát (backend lỗi khi khởi động thì trượt ngay, không chờ hết giờ).
      await new Promise((r) => setTimeout(r, pollMs));
      if (exitCode !== null) {
        return { id: 'health', ok: false, ms: Date.now() - t0, tail: `Backend dừng khi khởi động (mã ${exitCode}):\n${backend.tail()}` };
      }
      if (Date.now() >= deadline) {
        const got = last ? `${last.status} ${last.body}` : 'không kết nối được';
        return { id: 'health', ok: false, ms: Date.now() - t0, tail: `${HEALTH_URL} chưa báo db ok sau ${Math.round((o.healthTimeoutMs ?? MIN) / 1000)} giây (lần cuối: ${got}).\n${backend.tail()}` };
      }
    }
  } finally {
    await backend.stop();
  }
}

/**
 * Sáu bước G3 chạy thật trên khung (UC-18): install, lint, typecheck, build, test, health (bật DB, chạy backend, chờ
 * /api/health báo db ok). Dừng ở bước lỗi đầu tiên. Docker tắt, cổng backend bận: ném G3Blocked.
 */
export async function runG3Checks(dir: string, shell: Shell, o: G3CheckOptions = {}): Promise<G3Step[]> {
  const from = G3_STEPS.indexOf(o.from ?? 'install');
  const ids = G3_STEPS.slice(from).filter((id) => !o.only || o.only.includes(id));
  if (ids.includes('health')) await checkEnv(dir, shell, o);
  const steps: G3Step[] = [];
  for (const id of ids) {
    checkAborted(o.signal);
    let step: G3Step;
    if (id === 'health') step = await health(dir, shell, o);
    else {
      const args = id === 'install' ? [existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install'] : COMMANDS[id];
      const r = await shell.run('npm', args, { cwd: dir, timeoutMs: id === 'install' ? INSTALL_MS : STEP_MS, logFile: o.logDir ? join(o.logDir, `${id}.log`) : undefined, signal: o.signal });
      checkAborted(o.signal);
      step = { id, ok: r.code === 0, ms: r.ms, tail: r.tail };
    }
    steps.push(step);
    if (!step.ok) break;
  }
  return steps;
}

async function checkEnv(dir: string, shell: Shell, o: G3CheckOptions): Promise<void> {
  const docker = await shell.run('docker', ['info'], { cwd: dir, timeoutMs: MIN, signal: o.signal });
  checkAborted(o.signal);
  if (docker.code !== 0) throw new G3Blocked('Docker chưa chạy. Bật Docker Desktop rồi bấm Chạy tiếp.');
  if (!(await shell.portFree(BACKEND_PORT))) throw new G3Blocked(`Cổng ${BACKEND_PORT} đang bận. Tắt chương trình đang dùng cổng đó rồi bấm Chạy tiếp.`);
  // Cổng 5432 bận: là DB của chính khung (lần chạy trước) thì db:up tự xử lý; DB của dự án khác hay Postgres cài trên máy
  // thì dừng báo người dùng. Không để Agent sửa khung đổi cổng (lỗi môi trường, không phải lỗi khung; L-12).
  if (!(await shell.portFree(DB_PORT))) {
    const owner = await dbPortOwner(dir, shell, o);
    if (owner === 'self') return;
    throw new G3Blocked(
      owner
        ? `Cổng ${DB_PORT} đang bị database của dự án khác chiếm (container ${owner.name}${owner.dir ? `, thư mục ${owner.dir}` : ''}). Tắt container đó trong Docker Desktop rồi bấm Chạy tiếp.`
        : `Cổng ${DB_PORT} đang bận bởi chương trình ngoài Docker (vd. PostgreSQL cài trên máy). Tắt chương trình đó rồi bấm Chạy tiếp.`,
    );
  }
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Ai giữ cổng DB: container của chính khung ('self'), container khác (tên, thư mục compose), hoặc null (ngoài Docker). */
async function dbPortOwner(dir: string, shell: Shell, o: G3CheckOptions): Promise<'self' | { name: string; dir: string | null } | null> {
  const r = await shell.run('docker', ['ps', '--filter', `publish=${DB_PORT}`, '--format', 'json'], { cwd: dir, timeoutMs: MIN, signal: o.signal });
  checkAborted(o.signal);
  if (r.code !== 0) return null;
  for (const line of r.tail.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const c = JSON.parse(line) as { Names?: string; Labels?: string };
      const wd = (c.Labels ?? '').split(',').find((l) => l.startsWith('com.docker.compose.project.working_dir='))?.split('=').slice(1).join('=') ?? null;
      if (wd && norm(wd) === norm(dir)) return 'self';
      return { name: c.Names ?? '?', dir: wd };
    } catch {
      // dòng không phải JSON: bỏ qua
    }
  }
  return null;
}
