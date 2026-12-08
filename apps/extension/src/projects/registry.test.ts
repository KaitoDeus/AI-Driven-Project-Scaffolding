import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STORE_SCHEMA_VERSION, type ProjectFile, type RunFile } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AipsoStore } from '../store/aipso-store.js';
import { ProjectRegistry } from './registry.js';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI reg ')); });
afterEach(() => rm(root, { recursive: true, force: true }));

const ID = '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61';
const ID2 = '8a2d1d1f-4a6c-4b1b-8b54-2e3a4d5c6b72';
const now = () => new Date('2026-12-04T02:00:00.000Z');

async function project(dir: string, steps: Partial<ProjectFile['steps']> = {}, id = ID) {
  const p: ProjectFile = {
    schemaVersion: STORE_SCHEMA_VERSION, id, name: 'Quán Cà Phê Online', description: 'Website cho quán cà phê', aipsoVersion: 't',
    createdAt: '2026-12-01T00:00:00.000Z', steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending', ...steps },
  };
  await new AipsoStore(dir).init(p);
  return p;
}
async function run(dir: string, r: Partial<RunFile> & { id: string }) {
  await new AipsoStore(dir).writeJson(`runs/${r.id}/run.json`, { startedAt: '2026-12-03T00:00:00.000Z', finishedAt: '2026-12-03T00:05:00.000Z', status: 'done', fromStep: 'analyze', tokensIn: 100, tokensOut: 20, ...r });
}

describe('ProjectRegistry', () => {
  it('thêm, cập nhật theo id (không trùng), gỡ; ghi file chỉ mục', async () => {
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'A', dir: 'D:/a' });
    await reg.upsert({ id: ID, name: 'A2', dir: 'D:/a2' });
    await reg.upsert({ id: ID2, name: 'B', dir: 'D:/b' });
    expect((await reg.list()).map((p) => [p.name, p.dir])).toEqual([['A2', 'D:/a2'], ['B', 'D:/b']]);
    expect(JSON.parse(await readFile(join(root, 'projects.json'), 'utf8')).projects).toHaveLength(2);
    await reg.remove(ID);
    expect((await reg.list()).map((p) => p.id)).toEqual([ID2]);
  });

  it('file chỉ mục hỏng → coi như rỗng, không ném lỗi', async () => {
    await writeFile(join(root, 'projects.json'), '{hỏng');
    expect(await new ProjectRegistry(root, now).list()).toEqual([]);
  });

  it('tóm tắt: dự án mới → new, việc tiếp "Đề xuất chức năng"', async () => {
    const dir = join(root, 'p1');
    await project(dir);
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'Quán Cà Phê Online', dir });
    const [s] = await reg.summaries();
    expect(s).toMatchObject({ status: 'new', next: 'Đề xuất chức năng', lastRun: null, hasBackup: false });
  });

  it('tóm tắt: lần chạy mới nhất tạm dừng → paused, việc tiếp "Chạy tiếp", token cộng vào/ra', async () => {
    const dir = join(root, 'p1');
    await project(dir, { analyze: 'done', design: 'paused' });
    await run(dir, { id: '20261202-000000-aaaa', status: 'done' });
    await run(dir, { id: '20261203-000000-bbbb', status: 'paused', finishedAt: '2026-12-03T01:00:00.000Z' });
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'x', dir });
    const [s] = await reg.summaries();
    expect(s).toMatchObject({ status: 'paused', next: 'Chạy tiếp', lastRun: { id: '20261203-000000-bbbb', status: 'paused', tokens: 120 }, updatedAt: '2026-12-03T01:00:00.000Z' });
    expect(s!.steps?.design).toBe('paused');
    // Số liệu tổng cho thẻ dự án ở M0: cộng mọi lần chạy; chưa có topic, cách chạy, repo thì null.
    expect(s!.stats).toEqual({ createdAt: '2026-12-01T00:00:00.000Z', runs: 2, tokens: 240, tasksDone: 0, tasksTotal: 0, g4Passed: 0, g4Total: 0, source: null, runMode: null, github: null });
  });

  it('tóm tắt M0: nguồn đầu vào, cách chạy, repo GitHub đã đẩy', async () => {
    const dir = join(root, 'p2');
    await project(dir);
    const st = new AipsoStore(dir);
    await st.writeJson('input/topic.json', { name: 'Quán', description: 'Website cho quán cà phê', source: { kind: 'knowledge', system: 'Bán hàng đồ uống' }, uiStyle: 'am-cung', autoUi: false });
    await st.writeJson('input/run-options.json', { runMode: 'review', budgetTokens: null, budgetMinutes: null, workers: 2, buildAfterScaffold: false });
    await st.writeJson('github.json', { owner: 'nhom4', name: 'quan-aipso', url: 'https://github.com/nhom4/quan-aipso', pushedAt: '2026-12-03T00:00:00.000Z', commit: 'abc1234', branch: 'main' });
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'x', dir });
    const [s] = await reg.summaries();
    expect(s!.stats).toMatchObject({ source: { kind: 'knowledge', label: 'Bán hàng đồ uống' }, runMode: 'review', github: 'nhom4/quan-aipso' });
  });

  it('tóm tắt M0: chờ ở màn nào (M2/M3/M11) và dòng quy mô từ khung, chức năng đã chốt hoặc đề xuất', async () => {
    const dir = join(root, 'p1');
    await project(dir, { analyze: 'done', design: 'paused' });
    await run(dir, { id: '20261203-000000-bbbb', status: 'paused', pauseReason: 'review', pauseScreen: 'M3' });
    const store = new AipsoStore(dir);
    const meta = { kind: 'x', owner: 'spec', schemaVersion: 1, inputs: {}, hash: 'a'.repeat(64), runId: 'r', producedAt: '2026-12-03T00:00:00.000Z' };
    await store.writeJson('spec/proposal.json', { meta, data: { features: [{}, {}, {}] } });
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'x', dir });
    expect((await reg.summaries())[0]).toMatchObject({ pauseReason: 'review', pauseScreen: 'M3', detail: '3 chức năng đề xuất' });
    await store.writeJson('spec/confirmed.json', { meta, data: { features: [{}, {}] } });
    expect((await reg.summaries())[0]!.detail).toBe('2 chức năng đã chốt');
    await store.writeJson('design/scaffold.json', { meta, data: { counts: { modules: 6, requirements: 18, entities: 9, endpoints: 20, pages: 7 } } });
    expect((await reg.summaries())[0]!.detail).toBe('6 module · 18 requirement');
  });

  it('tóm tắt: xong tới bước dựng khung → done, việc tiếp "Build đủ chức năng"', async () => {
    const dir = join(root, 'p1');
    await project(dir, { analyze: 'done', design: 'done', scaffold: 'done' });
    await run(dir, { id: '20261203-000000-bbbb', status: 'done' });
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'x', dir });
    expect((await reg.summaries())[0]).toMatchObject({ status: 'done', next: 'Build đủ chức năng' });
  });

  it('tóm tắt: thư mục mất .aipso/ → missing; có bản sao thì việc tiếp là "Khôi phục"', async () => {
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'x', dir: join(root, 'khong-co') });
    expect((await reg.summaries())[0]).toMatchObject({ status: 'missing', next: 'Tìm lại thư mục', steps: null });
    await mkdir(join(root, 'backups', ID, '20261203-000000-bbbb', '.aipso'), { recursive: true });
    expect((await reg.summaries())[0]).toMatchObject({ status: 'missing', next: 'Khôi phục', hasBackup: true });
  });

  it('findByDir so đường dẫn không phân biệt hoa thường và dấu gạch (Windows)', async () => {
    const reg = new ProjectRegistry(root, now);
    await reg.upsert({ id: ID, name: 'x', dir: 'D:\\Projects\\Quan' });
    expect((await reg.findByDir('d:/projects/quan/'))?.id).toBe(ID);
  });
});
