import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STORE_SCHEMA_VERSION, type ProjectFile } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AipsoStore } from '../store/aipso-store.js';
import { backupAipso, latestBackup, restoreAipso } from './backup.js';

let root: string;
let dir: string;
let backups: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI bk '));
  dir = join(root, 'du an');
  backups = join(root, 'backups');
});
afterEach(() => rm(root, { recursive: true, force: true }));

const ID = '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61';
async function project() {
  const p: ProjectFile = {
    schemaVersion: STORE_SCHEMA_VERSION, id: ID, name: 'Quán', description: 'Website cho quán cà phê', aipsoVersion: 't',
    createdAt: '2026-12-01T00:00:00.000Z', steps: { analyze: 'done', design: 'pending', scaffold: 'pending', build: 'pending' },
  };
  const s = new AipsoStore(dir);
  await s.init(p);
  await s.writeJson('runs/r1/run.json', { id: 'r1' });
  await s.appendJsonl('runs/r1/events.jsonl', { a: 1 });
  await writeFile(join(s.root, 'run.lock'), '{}');
  await writeFile(join(s.root, 'tmp', 'x.tmp'), 'x');
  return s;
}
const limits = { maxRuns: 20, maxMB: 500 };

describe('sao lưu .aipso/', () => {
  it('chép .aipso/ trừ tmp/, run.lock, events.jsonl', async () => {
    await project();
    await backupAipso(dir, backups, ID, '20261204-000000-aaaa', limits);
    const b = join(backups, ID, '20261204-000000-aaaa', '.aipso');
    expect(JSON.parse(await readFile(join(b, 'project.json'), 'utf8')).id).toBe(ID);
    expect(await readdir(join(b, 'runs', 'r1'))).toEqual(['run.json']);
    expect((await readdir(b)).includes('run.lock')).toBe(false);
    expect((await readdir(b)).includes('tmp')).toBe(false);
    expect(await latestBackup(backups, ID)).toBe(join(backups, ID, '20261204-000000-aaaa'));
  });

  it('vượt maxRuns → xóa bản cũ nhất', async () => {
    await project();
    for (const id of ['20261201-000000-aaaa', '20261202-000000-bbbb', '20261203-000000-cccc']) await backupAipso(dir, backups, ID, id, { maxRuns: 2, maxMB: 500 });
    expect((await readdir(join(backups, ID))).sort()).toEqual(['20261202-000000-bbbb', '20261203-000000-cccc']);
  });

  it('vượt maxMB → xóa bản cũ, luôn giữ bản mới nhất', async () => {
    await project();
    await writeFile(join(dir, '.aipso', 'spec-big.json'), 'x'.repeat(700_000));
    for (const id of ['20261201-000000-aaaa', '20261202-000000-bbbb']) await backupAipso(dir, backups, ID, id, { maxRuns: 20, maxMB: 1 });
    expect(await readdir(join(backups, ID))).toEqual(['20261202-000000-bbbb']);
  });

  it('khôi phục khi .aipso/ đã mất; kiểm project.json', async () => {
    await project();
    await backupAipso(dir, backups, ID, '20261204-000000-aaaa', limits);
    await rm(join(dir, '.aipso'), { recursive: true });
    await restoreAipso((await latestBackup(backups, ID))!, dir);
    expect(JSON.parse(await readFile(join(dir, '.aipso', 'project.json'), 'utf8')).id).toBe(ID);
  });

  it('không ghi đè .aipso/ đang có; bản sao hỏng thì báo lỗi', async () => {
    await project();
    await backupAipso(dir, backups, ID, '20261204-000000-aaaa', limits);
    const b = (await latestBackup(backups, ID))!;
    await expect(restoreAipso(b, dir)).rejects.toThrow(/đã có/);
    await rm(join(dir, '.aipso'), { recursive: true });
    await writeFile(join(b, '.aipso', 'project.json'), '{"id":"hỏng"}');
    await expect(restoreAipso(b, dir)).rejects.toThrow(/hỏng/);
    await expect(readdir(join(dir, '.aipso'))).rejects.toThrow();
  });

  it('chưa có bản sao → null', async () => {
    expect(await latestBackup(backups, ID)).toBeNull();
  });
});
