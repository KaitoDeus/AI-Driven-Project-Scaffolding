import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ARTIFACT_PATHS, artifactOf, BuildPartResult, buildPartPath, GITHUB_OPTIONS_PATH, GithubOptions, GithubRecord, ProjectFile, STORE_PATHS, type BranchCheck, type GithubView } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';
import { readRepo } from './git.js';
import { repoName } from './push.js';

/** Thông tin khung để đẩy: tên, slug, thư mục khung, số chức năng đã chốt (không cần đọc cả ProjectView). */
export async function khungOf(dir: string): Promise<{ name: string; slug: string | null; khungDir: string | null; features: number }> {
  const store = new AipsoStore(dir);
  const project = await store.readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
  const raw = async (rel: string) => JSON.parse(await readFile(join(store.root, rel), 'utf8').catch(() => '{}')) as { data?: Record<string, unknown> };
  const scaffold = (await raw(ARTIFACT_PATHS.scaffold)).data as { slug?: string; outDir?: string } | undefined;
  const confirmed = (await raw(ARTIFACT_PATHS.confirmed)).data as { features?: unknown[] } | undefined;
  return {
    name: project?.name ?? '',
    slug: scaffold?.slug ?? null,
    khungDir: scaffold?.outDir ? (scaffold.outDir === '.' ? dir : join(dir, scaffold.outDir)) : null,
    features: confirmed?.features?.length ?? 0,
  };
}

/** Trạng thái tạm của M5 trong phiên (đang đẩy, lỗi, thông báo, kết quả quét gần nhất). */
export interface GithubMemo {
  busy: string | null;
  error: string | null;
  notice: string | null;
  scan: { ok: boolean; findings: string[] } | null;
}

/** Dữ liệu M5 cho dự án đang làm. */
export async function buildGithubView(dir: string | null, memo: GithubMemo): Promise<GithubView> {
  const base = { git: null, record: null, repoName: null, options: GithubOptions.parse({}), checks: [] as BranchCheck[], ...memo };
  if (!dir) return { project: null, ...base };
  const k = await khungOf(dir);
  const project = { name: k.name, slug: k.slug, khungDir: k.khungDir };
  if (!k.khungDir) return { project, ...base };
  const options = await readGithubOptions(dir);
  return {
    project,
    ...base,
    git: await readRepo(k.khungDir).catch(() => null),
    record: await new AipsoStore(dir).readJson(STORE_PATHS.github, GithubRecord).catch(() => null),
    options,
    checks: await branchChecks(dir),
    repoName: options.repoName ?? (k.slug ? repoName(k.slug) : null),
  };
}

/** Công tắc Cấu hình GitHub của dự án (mặc định tắt). */
export async function readGithubOptions(dir: string): Promise<GithubOptions> {
  return (await new AipsoStore(dir).readJson(GITHUB_OPTIONS_PATH, GithubOptions).catch(() => null)) ?? GithubOptions.parse({});
}

/** Kết quả kiểm các phần build có nhánh riêng (chế độ song song): cột Worker, Kiểm tra của bảng Nhánh. */
async function branchChecks(dir: string): Promise<BranchCheck[]> {
  const store = new AipsoStore(dir);
  const parts = await readdir(join(store.root, 'modules'), { withFileTypes: true }).then((es) => es.filter((e) => e.isDirectory()).map((e) => e.name).sort(), () => [] as string[]);
  const out: BranchCheck[] = [];
  for (const p of parts) {
    const a = await store.readJson(buildPartPath(p), artifactOf(BuildPartResult)).catch(() => null);
    if (a?.data.branch) out.push({ branch: a.data.branch, part: a.data.part, tasks: a.data.tasks, g4: a.data.g4.passed, rounds: a.data.rounds, commit: a.data.commit.slice(0, 7) });
  }
  return out;
}
