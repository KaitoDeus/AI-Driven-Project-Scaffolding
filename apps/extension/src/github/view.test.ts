import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STORE_SCHEMA_VERSION } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AipsoStore } from '../store/aipso-store.js';
import { initRepo } from './git.js';
import { buildGithubView } from './view.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI ghv ')); });
afterEach(() => rm(dir, { recursive: true, force: true }));
const memo = { busy: null, error: null, notice: null, scan: null };
const meta = { kind: 'x', owner: 'scaffold', schemaVersion: 1, inputs: {}, hash: 'a'.repeat(64), runId: 'r', producedAt: '2026-12-05T00:00:00.000Z' };

describe('buildGithubView (M5)', () => {
  it('chưa có dự án → project null; chưa dựng khung → khungDir null', async () => {
    expect((await buildGithubView(null, memo)).project).toBeNull();
    const store = new AipsoStore(dir);
    await store.init({ schemaVersion: STORE_SCHEMA_VERSION, id: '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61', name: 'Quán cà phê', description: 'Web đặt món cho quán', aipsoVersion: 't', createdAt: '2026-12-01T00:00:00.000Z', steps: { analyze: 'done', design: 'done', scaffold: 'pending', build: 'pending' } });
    expect((await buildGithubView(dir, memo)).project).toEqual({ name: 'Quán cà phê', slug: null, khungDir: null });
  });

  it('có khung (outDir) có git: thư mục khung, tên repo <slug>-aipso, nhánh main', async () => {
    const store = new AipsoStore(dir);
    await store.init({ schemaVersion: STORE_SCHEMA_VERSION, id: '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61', name: 'Quán cà phê', description: 'Web đặt món cho quán', aipsoVersion: 't', createdAt: '2026-12-01T00:00:00.000Z', steps: { analyze: 'done', design: 'done', scaffold: 'done', build: 'pending' } });
    await store.writeJson('design/scaffold.json', { meta, data: { slug: 'quan-ca-phe', outDir: 'cafe' } });
    await mkdir(join(dir, 'cafe'));
    await writeFile(join(dir, 'cafe', 'README.md'), '# x');
    await initRepo(join(dir, 'cafe'));
    const v = await buildGithubView(dir, memo);
    expect(v.project?.khungDir).toBe(join(dir, 'cafe'));
    expect(v.repoName).toBe('quan-ca-phe-aipso');
    expect(v.git?.branch).toBe('main');
    expect(v.record).toBeNull();
  });
});

describe('buildGithubView: công tắc và kết quả kiểm theo nhánh', () => {
  it('đọc input/github-options.json (mặc định tắt) và kết quả build từng phần có nhánh', async () => {
    const store = new AipsoStore(dir);
    await store.init({ schemaVersion: STORE_SCHEMA_VERSION, id: '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61', name: 'Quán cà phê', description: 'Web đặt món cho quán', aipsoVersion: 't', createdAt: '2026-12-01T00:00:00.000Z', steps: { analyze: 'done', design: 'done', scaffold: 'done', build: 'done' } });
    await store.writeJson('design/scaffold.json', { meta, data: { slug: 'quan-ca-phe', outDir: 'cafe' } });
    await mkdir(join(dir, 'cafe'));
    await writeFile(join(dir, 'cafe', 'README.md'), '# x');
    await initRepo(join(dir, 'cafe'));
    expect((await buildGithubView(dir, memo)).options).toEqual({ autoPush: false, pushModuleBranches: false, repoName: null, topics: [], branch: null });
    await store.writeJson('input/github-options.json', { autoPush: true, pushModuleBranches: false });
    const part = (p: string, branch: string | null, passed: boolean) => ({ meta: { ...meta, owner: 'build' }, data: { part: p, tasks: ['T04'], commit: 'abcdef1234', rounds: 1, g4: { passed, steps: [], hdsdMissing: [] }, mode: branch ? 'parallel' : 'sequential', branch, reverted: [], assumptions: [], tokensIn: 1, tokensOut: 1 } });
    await store.writeJson('modules/orders/module.json', part('orders', 'mod/orders', true));
    await store.writeJson('modules/_foundation/module.json', part('_foundation', null, true));
    const v = await buildGithubView(dir, memo);
    expect(v.options.autoPush).toBe(true);
    expect(v.checks).toEqual([{ branch: 'mod/orders', part: 'orders', tasks: ['T04'], g4: true, rounds: 1, commit: 'abcdef1' }]);
  });
});
