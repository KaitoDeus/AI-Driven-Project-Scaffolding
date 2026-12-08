import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { ProjectFile, STORE_PATHS } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';

export interface BackupLimits {
  /** aipso.backup.maxRuns */
  maxRuns: number;
  /** aipso.backup.maxMB */
  maxMB: number;
}

/** Không chép: file tạm, khóa chạy, nhật ký sự kiện (không lên git, có thể rất dài). */
function keep(srcRoot: string, file: string): boolean {
  const rel = relative(srcRoot, file).split(sep).join('/');
  if (rel === STORE_PATHS.tmp || rel.startsWith(`${STORE_PATHS.tmp}/`)) return false;
  if (rel === STORE_PATHS.lock) return false;
  return !/^runs\/[^/]+\/events\.jsonl$/.test(rel);
}

async function sizeOf(path: string): Promise<number> {
  const st = await stat(path);
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const name of await readdir(path)) total += await sizeOf(join(path, name));
  return total;
}

async function listRuns(projectBackups: string): Promise<string[]> {
  try {
    return (await readdir(projectBackups, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

/**
 * Chép .aipso/ vào backups/<projectId>/<runId>/.aipso (mục 6.2 thiết kế extension), rồi xóa bản cũ nhất
 * cho tới khi không vượt maxRuns và maxMB. Luôn giữ bản vừa chép.
 */
export async function backupAipso(projectDir: string, backupRoot: string, projectId: string, runId: string, limits: BackupLimits): Promise<void> {
  const src = new AipsoStore(projectDir).root;
  const dest = join(backupRoot, projectId, runId, '.aipso');
  await mkdir(dest, { recursive: true });
  await cp(src, dest, { recursive: true, filter: (f) => keep(src, f) });

  const base = join(backupRoot, projectId);
  let runs = await listRuns(base);
  while (runs.length > Math.max(1, limits.maxRuns)) {
    await rm(join(base, runs.shift()!), { recursive: true, force: true });
  }
  const maxBytes = limits.maxMB * 1024 * 1024;
  runs = await listRuns(base);
  let total = 0;
  for (const r of runs) total += await sizeOf(join(base, r));
  while (total > maxBytes && runs.length > 1) {
    const old = runs.shift()!;
    total -= await sizeOf(join(base, old));
    await rm(join(base, old), { recursive: true, force: true });
  }
}

/** Thư mục bản sao mới nhất (chứa .aipso/) của dự án, null nếu chưa có. */
export async function latestBackup(backupRoot: string, projectId: string): Promise<string | null> {
  const runs = await listRuns(join(backupRoot, projectId));
  return runs.length ? join(backupRoot, projectId, runs.at(-1)!) : null;
}

/** Khôi phục .aipso/ từ bản sao (UC-13). Không ghi đè .aipso/ đang có; bản sao hỏng thì báo lỗi, không ghi gì. */
export async function restoreAipso(backupDir: string, projectDir: string): Promise<void> {
  const target = new AipsoStore(projectDir).root;
  const exists = await stat(target).then(() => true, () => false);
  if (exists) throw new Error('Thư mục đã có .aipso/, không ghi đè.');
  try {
    await new AipsoStore(backupDir).readJson(STORE_PATHS.project, ProjectFile);
  } catch (e) {
    throw new Error(`Bản sao hỏng hoặc sai cấu trúc, không khôi phục: ${(e as Error).message}`, { cause: e });
  }
  await cp(join(backupDir, '.aipso'), target, { recursive: true });
}
