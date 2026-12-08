import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARTIFACT_PATHS, artifactOf, BuildRequest, buildPartPath, RunOptions, ScaffoldReport, STORE_PATHS } from '@aipso/contracts';
import { buildPlan } from '@aipso/core/team';
import type { AipsoStore } from '../store/aipso-store.js';

/**
 * Yêu cầu build (UC-19): input/build.json (bấm "Build đủ chức năng" ở M4) hoặc "Xong khung thì build luôn" ở M1
 * (lần lượt, số worker của M1; ghi build.json để các lần chạy sau nhất quán). null = chỉ dựng khung.
 */
export async function loadBuildRequest(store: AipsoStore, now: () => Date): Promise<BuildRequest | null> {
  const saved = await store.readJson(STORE_PATHS.buildRequest, BuildRequest).catch(() => null);
  if (saved) return saved;
  const run = await store.readJson(STORE_PATHS.runOptions, RunOptions).catch(() => null);
  if (!run?.buildAfterScaffold) return null;
  const req: BuildRequest = { mode: 'sequential', workers: run.workers, requestedAt: now().toISOString(), rescaffoldOk: false };
  await store.writeJson(STORE_PATHS.buildRequest, req);
  return req;
}

/** Đã có phần build xong hoặc đang dở: dựng lại khung phải hỏi người dùng (spec mục 7.2). */
export async function buildStarted(store: AipsoStore): Promise<boolean> {
  const dir = join(store.root, 'modules');
  const parts = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
  for (const m of parts) {
    if (existsSync(join(store.root, buildPartPath(m))) || existsSync(join(store.root, STORE_PATHS.buildProgress(m)))) return true;
  }
  return false;
}

/** Xác nhận dựng lại khung chỉ dùng một lần. */
export async function clearRescaffoldOk(store: AipsoStore): Promise<void> {
  const req = await store.readJson(STORE_PATHS.buildRequest, BuildRequest).catch(() => null);
  if (req?.rescaffoldOk) await store.writeJson(STORE_PATHS.buildRequest, { ...req, rescaffoldOk: false });
}

/** Kế hoạch build từ blueprint.json của khung (cùng cách chia với docs/TASKS.md); null khi chưa có khung. */
export async function loadBuildPlan(projectDir: string, store: AipsoStore): Promise<{ plan: ReturnType<typeof buildPlan>; khungDir: string } | null> {
  const sc = await store.readJson(ARTIFACT_PATHS.scaffold, artifactOf(ScaffoldReport)).catch(() => null);
  if (!sc) return null;
  const khungDir = join(projectDir, sc.data.outDir);
  const file = join(khungDir, 'blueprint.json');
  if (!existsSync(file)) return null;
  const bp = JSON.parse(readFileSync(file, 'utf8')) as Parameters<typeof buildPlan>[0];
  return { plan: buildPlan(bp), khungDir };
}
