import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { z } from 'zod';
import { ProjectFile, STORE_DIRS, STORE_GITIGNORE, STORE_PATHS } from '@aipso/contracts';
import { AipsoStoreError } from './errors.js';

export { AipsoStoreError } from './errors.js';

const README = `# .aipso

Thư mục dữ liệu của AIPSO cho dự án này: đề tài, chức năng đã duyệt, kết quả phân tích, thiết kế,
nhật ký từng lần chạy và số liệu cho Dashboard.

Không sửa tay các file trong thư mục này. AIPSO kiểm cấu trúc mọi file khi đọc; file sai cấu trúc
sẽ làm lần chạy dừng lại. Không có bí mật (API key, token) trong thư mục này.
`;

/** Đọc ghi .aipso/ an toàn: ghi file tạm rồi đổi tên, nhật ký chỉ ghi thêm, kiểm zod khi đọc. */
export class AipsoStore {
  readonly #root: string;

  constructor(projectDir: string) {
    this.#root = join(projectDir, '.aipso');
  }

  get root(): string {
    return this.#root;
  }

  async init(project: ProjectFile): Promise<void> {
    for (const d of STORE_DIRS) await mkdir(join(this.#root, d), { recursive: true });
    await this.writeJson(STORE_PATHS.project, ProjectFile.parse(project));
    await this.#writeText('README.md', README);
    await this.#writeText('.gitignore', `${STORE_GITIGNORE.join('\n')}\n`);
  }

  async readJson<T>(rel: string, schema: z.ZodType<T>): Promise<T> {
    const file = this.#path(rel);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new AipsoStoreError('NOT_FOUND', rel, `Không tìm thấy .aipso/${rel}`);
      throw e;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new AipsoStoreError('INVALID', rel, `.aipso/${rel} không phải JSON hợp lệ`);
    }
    const r = schema.safeParse(raw);
    if (!r.success) {
      const issue = r.error.issues[0];
      const where = issue && issue.path.length ? issue.path.join('.') : '(gốc)';
      throw new AipsoStoreError('INVALID', rel, `.aipso/${rel} sai cấu trúc ở ${where}: ${issue?.message ?? 'không rõ'}`);
    }
    return r.data;
  }

  async writeJson(rel: string, data: unknown): Promise<void> {
    await this.#writeText(rel, `${JSON.stringify(data, null, 2)}\n`);
  }

  /** Ghi văn bản (vd. bản văn bản của tài liệu yêu cầu trong input/sources/), cùng cách ghi an toàn. */
  async writeText(rel: string, text: string): Promise<void> {
    await this.#writeText(rel, text);
  }

  /** Tên file (không gồm thư mục con) trong một thư mục của .aipso/; [] khi chưa có thư mục. */
  async list(relDir: string): Promise<string[]> {
    try {
      const entries = await readdir(this.#path(relDir), { withFileTypes: true });
      return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** Mã các lần chạy trong runs/, cũ trước mới sau (runId bắt đầu bằng thời gian UTC); [] khi chưa có. */
  async runIds(): Promise<string[]> {
    try {
      return (await readdir(this.#path('runs'), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** Giữ keep lần chạy mới nhất trong runs/ (runId bắt đầu bằng thời gian UTC nên sắp theo tên là theo thời gian); trả các runId đã xóa. */
  async pruneRuns(keep: number): Promise<string[]> {
    const ids = await this.runIds();
    const old = ids.slice(0, Math.max(0, ids.length - Math.max(1, keep)));
    for (const id of old) await rm(this.#path(`runs/${id}`), { recursive: true, force: true });
    return old;
  }

  async appendJsonl(rel: string, line: unknown): Promise<void> {
    const file = this.#path(rel);
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
  }

  /** Ghi file tạm trong .aipso/tmp rồi đổi tên, để tắt ngang không làm hỏng file đích. */
  async #writeText(rel: string, text: string): Promise<void> {
    const file = this.#path(rel);
    const tmpDir = join(this.#root, STORE_PATHS.tmp);
    await mkdir(tmpDir, { recursive: true });
    await mkdir(dirname(file), { recursive: true });
    const tmp = join(tmpDir, `${basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      await writeFile(tmp, text, 'utf8');
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  #path(rel: string): string {
    const abs = resolve(this.#root, rel);
    const r = relative(this.#root, abs);
    if (!r || r.startsWith('..') || isAbsolute(r)) throw new AipsoStoreError('INVALID', rel, `Đường dẫn nằm ngoài .aipso/: ${rel}`);
    return abs;
  }
}
