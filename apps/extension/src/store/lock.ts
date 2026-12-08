import { open, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { STORE_PATHS } from '@aipso/contracts';
import { AipsoStoreError } from './errors.js';

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: tiến trình tồn tại nhưng không có quyền gửi tín hiệu.
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function holderPid(file: string): Promise<number | null> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as { pid?: unknown };
    return typeof raw.pid === 'number' && Number.isInteger(raw.pid) && raw.pid > 0 ? raw.pid : null;
  } catch {
    return null;
  }
}

/**
 * Mỗi dự án chỉ một lần chạy: tạo .aipso/run.lock bằng cờ 'wx'.
 * Lock của tiến trình còn sống thì từ chối (LOCKED); lock của tiến trình đã chết hoặc hỏng thì lấy lại.
 * Trả hàm nhả lock.
 */
export async function acquireLock(root: string, isAlive: (pid: number) => boolean = processAlive): Promise<() => Promise<void>> {
  const file = join(root, STORE_PATHS.lock);
  const body = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fh = await open(file, 'wx');
      try {
        await fh.writeFile(body, 'utf8');
      } finally {
        await fh.close();
      }
      return async () => {
        await rm(file, { force: true });
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const pid = await holderPid(file);
      if (pid !== null && isAlive(pid)) {
        throw new AipsoStoreError('LOCKED', STORE_PATHS.lock, `Dự án đang có một lần chạy khác (tiến trình ${pid}).`);
      }
      await rm(file, { force: true });
    }
  }
  throw new AipsoStoreError('LOCKED', STORE_PATHS.lock, 'Không lấy được run.lock, thử lại sau.');
}
