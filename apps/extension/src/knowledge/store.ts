import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BUILTIN_KNOWLEDGE, freeId, freeName, KnowledgeFile, KnowledgeSystem, knowledgeId, mergeKnowledge } from '@aipso/contracts';

/** Lỗi người dùng cần sửa (hiện ở M10). */
export class KnowledgeError extends Error {}

/** File nhập tối đa 1 MB (bộ tri thức chỉ là danh sách chữ). */
const MAX_IMPORT_BYTES = 1024 * 1024;
const builtin = (id: string) => BUILTIN_KNOWLEDGE.find((k) => k.id === id);
const zodMessage = (e: unknown) => (e && typeof e === 'object' && 'issues' in e ? ((e as { issues: { message: string }[] }).issues.map((i) => i.message).join('; ') || 'Cấu trúc không hợp lệ') : String(e));

/** Bộ tri thức "Của tôi" (M10) ở globalStorage/knowledge.json; loại có sẵn nằm trong mã, chỉ đọc. */
export class KnowledgeStore {
  readonly file: string;

  constructor(globalDir: string) {
    this.file = join(globalDir, 'knowledge.json');
  }

  async mine(): Promise<KnowledgeSystem[]> {
    try {
      return KnowledgeFile.parse(JSON.parse(await readFile(this.file, 'utf8'))).systems;
    } catch {
      return [];
    }
  }

  async #write(systems: KnowledgeSystem[]): Promise<void> {
    const parsed = KnowledgeFile.safeParse({ schemaVersion: 1, systems });
    if (!parsed.success) throw new KnowledgeError(zodMessage(parsed.error));
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(parsed.data, null, 2)}\n`, 'utf8');
    await rename(tmp, this.file);
  }

  /** Mọi tên, mã đang dùng (có sẵn + của tôi), trừ loại đang sửa. */
  #taken(mine: KnowledgeSystem[], except?: string) {
    const all = [...BUILTIN_KNOWLEDGE, ...mine.filter((k) => k.id !== except)];
    return { names: all.map((k) => k.name), ids: all.map((k) => k.id) };
  }

  /** "Thêm loại hệ thống": loại mới có một chức năng mẫu để qua kiểm cấu trúc. */
  async add(): Promise<KnowledgeSystem> {
    const mine = await this.mine();
    const t = this.#taken(mine);
    const name = freeName('Loại hệ thống mới', t.names, 'số');
    const k: KnowledgeSystem = { id: freeId(knowledgeId(name), t.ids), name, copiedFrom: null, features: ['Đăng ký, đăng nhập'], roles: [], nfr: [] };
    await this.#write([...mine, k]);
    return k;
  }

  /** "Sao chép": từ loại có sẵn hoặc của tôi, thành loại của tôi sửa được. */
  async copy(id: string): Promise<KnowledgeSystem> {
    const mine = await this.mine();
    const src = builtin(id) ?? mine.find((k) => k.id === id);
    if (!src) throw new KnowledgeError('Không tìm thấy loại hệ thống để sao chép.');
    const t = this.#taken(mine);
    // "X (bản sao)", rồi "X (bản sao 2)", "X (bản sao 3)"…
    const used = new Set(t.names.map((n) => n.toLowerCase()));
    let name = `${src.name.slice(0, 48)} (bản sao)`;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${src.name.slice(0, 46)} (bản sao ${i})`;
    const k: KnowledgeSystem = { ...structuredClone(src), id: freeId(knowledgeId(name), t.ids), name, copiedFrom: src.name };
    await this.#write([...mine, k]);
    return k;
  }

  /** Lưu loại của tôi (kiểm cấu trúc, tên không trùng); đổi tên thì đổi mã. */
  async save(id: string, next: KnowledgeSystem): Promise<KnowledgeSystem> {
    if (builtin(id)) throw new KnowledgeError('Loại có sẵn chỉ đọc. Bấm Sao chép để có bản sửa được.');
    const mine = await this.mine();
    const i = mine.findIndex((k) => k.id === id);
    if (i < 0) throw new KnowledgeError('Không tìm thấy loại hệ thống cần lưu.');
    const t = this.#taken(mine, id);
    const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
    if (t.names.some((n) => fold(n) === fold(next.name))) throw new KnowledgeError(`Đã có loại hệ thống trùng tên "${next.name.trim()}".`);
    const parsed = KnowledgeSystem.safeParse({ ...next, id: freeId(knowledgeId(next.name), t.ids) });
    if (!parsed.success) throw new KnowledgeError(zodMessage(parsed.error));
    const out = [...mine];
    out[i] = parsed.data;
    await this.#write(out);
    return parsed.data;
  }

  async remove(id: string): Promise<void> {
    if (builtin(id)) throw new KnowledgeError('Không xóa được loại có sẵn.');
    await this.#write((await this.mine()).filter((k) => k.id !== id));
  }

  /** "Xuất": mọi loại của tôi ra một file JSON. */
  async exportTo(path: string): Promise<number> {
    const mine = await this.mine();
    await writeFile(path, `${JSON.stringify({ schemaVersion: 1, systems: mine }, null, 2)}\n`, 'utf8');
    return mine.length;
  }

  /** "Nhập": kiểm cấu trúc trước khi lưu, trùng tên thì đổi tên. Trả số loại đã nhập. */
  async importFrom(path: string): Promise<number> {
    const size = (await stat(path)).size;
    if (size > MAX_IMPORT_BYTES) throw new KnowledgeError('File bộ tri thức quá lớn (tối đa 1 MB).');
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      throw new KnowledgeError('File không đọc được: cần file JSON xuất từ AIPSO (Bộ tri thức → Xuất).');
    }
    const parsed = KnowledgeFile.safeParse(raw);
    if (!parsed.success) throw new KnowledgeError(`File sai cấu trúc: ${zodMessage(parsed.error)}`);
    const mine = await this.mine();
    await this.#write(mergeKnowledge(mine, parsed.data.systems));
    return parsed.data.systems.length;
  }
}
