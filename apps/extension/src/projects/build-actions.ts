import { BuildRequest, RunOptions, STORE_PATHS } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';

/** M4 "Build đủ chức năng": ghi input/build.json (chế độ người dùng chọn, số worker của M1), giữ xác nhận dựng lại khung. */
export async function requestBuild(dir: string, mode: BuildRequest['mode'], now: Date): Promise<BuildRequest> {
  const store = new AipsoStore(dir);
  const run = await store.readJson(STORE_PATHS.runOptions, RunOptions).catch(() => null);
  const cur = await store.readJson(STORE_PATHS.buildRequest, BuildRequest).catch(() => null);
  const req: BuildRequest = { mode, workers: run?.workers ?? cur?.workers ?? 3, requestedAt: now.toISOString(), rescaffoldOk: cur?.rescaffoldOk ?? false };
  await store.writeJson(STORE_PATHS.buildRequest, req);
  return req;
}

/** M4 "Dựng lại khung": người dùng chấp nhận ghi đè code đã build (spec mục 7.2); dùng một lần. */
export async function confirmRescaffold(dir: string, now: Date): Promise<void> {
  const store = new AipsoStore(dir);
  const cur = await store.readJson(STORE_PATHS.buildRequest, BuildRequest).catch(() => null);
  await store.writeJson(STORE_PATHS.buildRequest, { ...(cur ?? { mode: 'sequential', workers: 3, requestedAt: now.toISOString() }), rescaffoldOk: true });
}

/** Thăm dò health (mã HTTP, null = chưa kết nối được) đến khi 200 hoặc hết giờ. */
export async function waitHealthy(probe: () => Promise<number | null>, timeoutMs: number, pollMs = 1000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if ((await probe()) === 200) return true;
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** Trang mở khi bấm "Mở website": "/" nếu có; không thì trang công khai đầu tiên không có tham số; rồi trang bất kỳ không tham số. */
export function homeRoute(pages: { route: string; auth: string }[]): string {
  const plain = pages.filter((p) => p.route !== '*' && !p.route.includes(':'));
  if (plain.some((p) => p.route === '/')) return '/';
  return (plain.find((p) => p.auth === 'public') ?? plain[0])?.route ?? '/';
}
