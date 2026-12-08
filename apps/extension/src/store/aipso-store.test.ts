import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectFile, RunEvent } from '@aipso/contracts';
import { AipsoStore, AipsoStoreError } from './aipso-store.js';

const project: ProjectFile = {
  schemaVersion: 1,
  id: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  name: 'Quán Cà Phê Online',
  description: 'Website cho quán cà phê: khách đặt món, nhân viên nhận đơn.',
  aipsoVersion: '0.1.0',
  createdAt: '2026-12-03T08:00:00.000Z',
  steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' },
};

let dir: string;
let store: AipsoStore;
beforeEach(async () => {
  // Đường dẫn có dấu tiếng Việt và khoảng trắng như thư mục người dùng thật.
  dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI '));
  store = new AipsoStore(dir);
  await store.init(project);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('AipsoStore', () => {
  it('init xong đọc lại được project.json', async () => {
    expect(store.root).toBe(join(dir, '.aipso'));
    const p = await store.readJson('project.json', ProjectFile);
    expect(p.name).toBe('Quán Cà Phê Online');
  });

  it('tạo đủ thư mục, README và .gitignore có run.lock', async () => {
    const names = await readdir(store.root);
    for (const d of ['input', 'spec', 'design', 'modules', 'issues', 'requests', 'runs', 'metrics', 'tmp', 'README.md']) expect(names).toContain(d);
    const gi = await readFile(join(store.root, '.gitignore'), 'utf8');
    expect(gi.split('\n')).toContain('run.lock');
  });

  it('project.json sai cấu trúc thì báo INVALID kèm tên file', async () => {
    await writeFile(join(store.root, 'project.json'), '{"schemaVersion":1}');
    const err = await store.readJson('project.json', ProjectFile).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AipsoStoreError);
    expect((err as AipsoStoreError).code).toBe('INVALID');
    expect((err as AipsoStoreError).message).toContain('project.json');
  });

  it('file không phải JSON thì báo INVALID', async () => {
    await writeFile(join(store.root, 'project.json'), '{hỏng');
    await expect(store.readJson('project.json', ProjectFile)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('file không có thì báo NOT_FOUND', async () => {
    await expect(store.readJson('input/features.json', ProjectFile)).rejects.toMatchObject({ code: 'NOT_FOUND', file: 'input/features.json' });
  });

  it('writeJson ghi qua file tạm, không để lại .tmp, kết thúc bằng LF', async () => {
    await store.writeJson('metrics/summary.json', { runs: 1 });
    expect((await readdir(join(store.root, 'tmp'))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    const text = await readFile(join(store.root, 'metrics', 'summary.json'), 'utf8');
    expect(text).toBe('{\n  "runs": 1\n}\n');
  });

  it('writeJson tạo thư mục cha còn thiếu', async () => {
    await store.writeJson('runs/r1/run.json', { ok: true });
    expect(JSON.parse(await readFile(join(store.root, 'runs', 'r1', 'run.json'), 'utf8'))).toEqual({ ok: true });
  });

  it('appendJsonl hai lần cho ra 2 dòng JSON hợp lệ', async () => {
    const ev: RunEvent = { at: '2026-12-03T08:00:00.000Z', agent: 'spec', kind: 'start', message: 'Bắt đầu' };
    await store.appendJsonl('runs/r1/events.jsonl', ev);
    await store.appendJsonl('runs/r1/events.jsonl', { ...ev, kind: 'done' });
    const lines = (await readFile(join(store.root, 'runs', 'r1', 'events.jsonl'), 'utf8')).trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => RunEvent.parse(JSON.parse(l)).kind)).toEqual(['start', 'done']);
  });

  it('chặn đường dẫn ra ngoài .aipso', async () => {
    await expect(store.writeJson('../ngoai.json', {})).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('pruneRuns', () => {
  it('giữ keep lần chạy mới nhất (runId sắp theo thời gian), xóa các lần cũ hơn', async () => {
    for (const id of ['20261201-000000-aaaa', '20261202-000000-bbbb', '20261203-000000-cccc', '20261204-000000-dddd']) {
      await store.writeJson(`runs/${id}/run.json`, { id });
    }
    const removed = await store.pruneRuns(2);
    expect(removed).toEqual(['20261201-000000-aaaa', '20261202-000000-bbbb']);
    expect((await readdir(join(store.root, 'runs'))).sort()).toEqual(['20261203-000000-cccc', '20261204-000000-dddd']);
  });

  it('chưa có runs/ hoặc ít hơn keep → không xóa gì', async () => {
    expect(await store.pruneRuns(5)).toEqual([]);
  });
});
