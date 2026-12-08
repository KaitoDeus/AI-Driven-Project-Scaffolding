import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ARTIFACT_PATHS, GithubRecord, ProjectFile, ProjectIndex, RunFile, RunOptions, STORE_PATHS, TopicFile, type ProjectIndexEntry, type AipsoProjectStatus, type ProjectSummary } from '@aipso/contracts';
import { readDashboard } from './dashboard.js';
import { AipsoStore } from '../store/aipso-store.js';
import { latestBackup } from './backup.js';

/** So đường dẫn thư mục trên Windows: không phân biệt hoa thường, \ và /, dấu / cuối. */
export const sameDir = (a: string, b: string) => {
  const n = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return n(a) === n(b);
};

const NEXT: Record<AipsoProjectStatus, string | null> = {
  new: 'Đề xuất chức năng',
  running: null,
  paused: 'Chạy tiếp',
  done: 'Build đủ chức năng',
  failed: 'Xem lỗi rồi chạy lại',
  missing: 'Tìm lại thư mục',
};

/** Đọc một trường của artifact .aipso/ mà không cần schema đầy đủ (M0 chỉ cần số đếm); hỏng hoặc thiếu thì null. */
async function peek<T>(store: AipsoStore, rel: string, pick: (data: Record<string, unknown>) => T | undefined): Promise<T | null> {
  try {
    const raw = JSON.parse(await readFile(join(store.root, rel), 'utf8')) as { data?: Record<string, unknown> };
    return (raw.data && pick(raw.data)) ?? null;
  } catch {
    return null;
  }
}
const len = (x: unknown) => (Array.isArray(x) ? x.length : undefined);

/** Dòng quy mô dưới tên dự án ở M0: khung (module, requirement) → chức năng đã chốt → chức năng đề xuất. */
/** Số liệu tổng cho thẻ dự án ở M0: lần chạy, token, task, G4 (giống Dashboard), nguồn, cách chạy, repo đã đẩy. */
async function statsOf(e: ProjectIndexEntry, store: AipsoStore, createdAt: string): Promise<NonNullable<ProjectSummary['stats']>> {
  const row = (await readDashboard([{ id: e.id, name: e.name, dir: e.dir }], null)).perProject[0];
  const topic = await store.readJson(STORE_PATHS.topic, TopicFile).catch(() => null);
  const opts = await store.readJson(STORE_PATHS.runOptions, RunOptions).catch(() => null);
  const gh = await store.readJson(STORE_PATHS.github, GithubRecord).catch(() => null);
  return {
    createdAt,
    runs: row?.runs ?? 0,
    tokens: row?.tokens ?? 0,
    tasksDone: row?.tasksDone ?? 0,
    tasksTotal: row?.tasksTotal ?? 0,
    g4Passed: row?.g4Passed ?? 0,
    g4Total: row?.g4Total ?? 0,
    source: !topic ? null : topic.source.kind === 'docs' ? { kind: 'docs', label: `${topic.source.files.length} tài liệu yêu cầu` } : { kind: 'knowledge', label: topic.source.system },
    runMode: opts?.runMode ?? null,
    github: gh ? `${gh.owner}/${gh.name}` : null,
  };
}

async function detailOf(store: AipsoStore): Promise<string | null> {
  const counts = await peek(store, ARTIFACT_PATHS.scaffold, (d) => d.counts as { modules?: number; requirements?: number } | undefined);
  if (counts?.modules) return `${counts.modules} module · ${counts.requirements ?? 0} requirement`;
  const confirmed = await peek(store, ARTIFACT_PATHS.confirmed, (d) => len(d.features));
  if (confirmed) return `${confirmed} chức năng đã chốt`;
  const proposed = await peek(store, ARTIFACT_PATHS.proposal, (d) => len(d.features));
  return proposed ? `${proposed} chức năng đề xuất` : null;
}

/** Chỉ mục dự án AIPSO trên máy (globalStorage/projects.json, FR-25) và tóm tắt cho M0. */
export class ProjectRegistry {
  readonly file: string;
  readonly backupRoot: string;

  constructor(globalDir: string, private readonly now: () => Date = () => new Date()) {
    this.file = join(globalDir, 'projects.json');
    this.backupRoot = join(globalDir, 'backups');
  }

  async list(): Promise<ProjectIndexEntry[]> {
    try {
      return ProjectIndex.parse(JSON.parse(await readFile(this.file, 'utf8'))).projects;
    } catch {
      return [];
    }
  }

  async #save(projects: ProjectIndexEntry[]): Promise<void> {
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ projects }, null, 2)}\n`, 'utf8');
    await rename(tmp, this.file);
  }

  async upsert(p: { id: string; name: string; dir: string }): Promise<void> {
    const at = this.now().toISOString();
    const all = await this.list();
    const cur = all.find((x) => x.id === p.id);
    if (cur) Object.assign(cur, { name: p.name, dir: p.dir, lastOpenedAt: at });
    else all.push({ id: p.id, name: p.name, dir: p.dir, addedAt: at, lastOpenedAt: at });
    await this.#save(all);
  }

  async remove(id: string): Promise<void> {
    await this.#save((await this.list()).filter((p) => p.id !== id));
  }

  async findByDir(dir: string): Promise<ProjectIndexEntry | undefined> {
    return (await this.list()).find((p) => sameDir(p.dir, dir));
  }

  async get(id: string): Promise<ProjectIndexEntry | undefined> {
    return (await this.list()).find((p) => p.id === id);
  }

  async summaries(): Promise<ProjectSummary[]> {
    return Promise.all((await this.list()).map((e) => this.#summarize(e)));
  }

  async #summarize(e: ProjectIndexEntry): Promise<ProjectSummary> {
    const hasBackup = (await latestBackup(this.backupRoot, e.id)) !== null;
    const store = new AipsoStore(e.dir);
    const project = await store.readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
    if (!project) {
      return { id: e.id, name: e.name, dir: e.dir, status: 'missing', steps: null, lastRun: null, next: hasBackup ? 'Khôi phục' : NEXT.missing, updatedAt: e.lastOpenedAt, hasBackup };
    }
    const ids = await readdir(join(store.root, 'runs')).then((x) => x.sort(), () => [] as string[]);
    const last = ids.length ? await store.readJson(STORE_PATHS.run(ids.at(-1)!), RunFile).catch(() => null) : null;
    const s = project.steps;
    let status: AipsoProjectStatus = 'new';
    if (last) status = last.status === 'done' ? (s.scaffold === 'done' ? 'done' : 'paused') : last.status;
    else if (s.scaffold === 'done') status = 'done';
    return {
      id: e.id,
      name: project.name,
      dir: e.dir,
      status,
      steps: s,
      lastRun: last ? { id: last.id, status: last.status, at: last.finishedAt ?? last.startedAt, tokens: last.tokensIn + last.tokensOut } : null,
      next: NEXT[status],
      updatedAt: last ? (last.finishedAt ?? last.startedAt) : e.lastOpenedAt,
      hasBackup,
      detail: await detailOf(store),
      pauseReason: last?.status === 'paused' ? (last.pauseReason ?? null) : null,
      pauseScreen: last?.status === 'paused' ? (last.pauseScreen ?? null) : null,
      stats: await statsOf(e, store, project.createdAt),
    };
  }
}
