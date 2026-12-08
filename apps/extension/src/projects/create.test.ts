import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NewProjectForm } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProject, ProjectExistsError } from './create.js';
import { ProjectRegistry } from './registry.js';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI m1 ')); });
afterEach(() => rm(root, { recursive: true, force: true }));

const form = (over: Partial<NewProjectForm> = {}): NewProjectForm => ({
  topic: { name: 'Quán Cà Phê Online', description: 'Website cho quán cà phê: khách xem menu, đặt món.', uiStyle: 'am-cung', autoUi: false },
  source: { kind: 'knowledge', system: 'Bán hàng đồ uống' },
  dir: join(root, 'quan-ca-phe'),
  run: { runMode: 'auto', budgetTokens: null, budgetMinutes: 90, workers: 3, buildAfterScaffold: false, agents: { accept: true, critic: true, ux: true }, askLevel: 'basic' },
  preset: 'balanced',
  models: {},
  ...over,
});
const deps = () => ({ registry: new ProjectRegistry(join(root, 'global'), () => new Date('2026-12-04T02:00:00.000Z')), now: () => new Date('2026-12-04T02:00:00.000Z'), aipsoVersion: '0.1.0', newId: () => '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61' });

describe('createProject', () => {
  it('tạo .aipso/ với project.json, input/topic.json, input/run-options.json và thêm vào chỉ mục', async () => {
    const d = deps();
    const r = await createProject(form(), d);
    const aipso = join(root, 'quan-ca-phe', '.aipso');
    expect(JSON.parse(await readFile(join(aipso, 'project.json'), 'utf8'))).toMatchObject({ id: r.id, name: 'Quán Cà Phê Online', aipsoVersion: '0.1.0', steps: { analyze: 'pending' } });
    expect(JSON.parse(await readFile(join(aipso, 'input', 'topic.json'), 'utf8'))).toMatchObject({ source: { kind: 'knowledge', system: 'Bán hàng đồ uống' }, uiStyle: 'am-cung' });
    expect(JSON.parse(await readFile(join(aipso, 'input', 'run-options.json'), 'utf8'))).toEqual({ runMode: 'auto', budgetTokens: null, budgetMinutes: 90, workers: 3, buildAfterScaffold: false, agents: { accept: true, critic: true, ux: true }, askLevel: 'basic' });
    expect((await d.registry.list()).map((p) => p.dir)).toEqual([join(root, 'quan-ca-phe')]);
  });

  it('bắt đầu từ bộ tri thức: chép loại hệ thống vào .aipso/input/knowledge.json (M10); không tìm thấy thì không chép', async () => {
    const { findKnowledge } = await import('@aipso/contracts');
    await createProject(form(), { ...deps(), knowledge: async (n: string) => findKnowledge(n, []) });
    const kb = JSON.parse(await readFile(join(root, 'quan-ca-phe', '.aipso', 'input', 'knowledge.json'), 'utf8'));
    expect(kb).toMatchObject({ id: 'ban-hang-do-uong', name: 'Bán hàng đồ uống' });
    expect(kb.features).toContain('Hẹn giờ lấy');
    await createProject(form({ dir: join(root, 'khac') }), { ...deps(), knowledge: async () => null });
    await expect(readFile(join(root, 'khac', '.aipso', 'input', 'knowledge.json'), 'utf8')).rejects.toThrow();
  });

  it('tài liệu yêu cầu được chép vào .aipso/input/docs/, trùng tên thì đánh số', async () => {
    await mkdir(join(root, 'src', 'a'), { recursive: true });
    await mkdir(join(root, 'src', 'b'), { recursive: true });
    await writeFile(join(root, 'src', 'a', 'SRS.md'), '# SRS A');
    await writeFile(join(root, 'src', 'b', 'SRS.md'), '# SRS B');
    await createProject(form({ source: { kind: 'docs', paths: [join(root, 'src', 'a', 'SRS.md'), join(root, 'src', 'b', 'SRS.md')] } }), deps());
    const docs = join(root, 'quan-ca-phe', '.aipso', 'input', 'docs');
    expect((await readdir(docs)).sort()).toEqual(['SRS-2.md', 'SRS.md']);
    const topic = JSON.parse(await readFile(join(root, 'quan-ca-phe', '.aipso', 'input', 'topic.json'), 'utf8'));
    expect(topic.source).toEqual({ kind: 'docs', files: ['SRS.md', 'SRS-2.md'] });
  });

  it('thư mục đã có .aipso/ → ProjectExistsError kèm id, không ghi đè', async () => {
    await createProject(form(), deps());
    const e = await createProject(form({ topic: { ...form().topic, name: 'Khác hẳn' } }), deps()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProjectExistsError);
    expect((e as ProjectExistsError).projectId).toBe('7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61');
    expect(JSON.parse(await readFile(join(root, 'quan-ca-phe', '.aipso', 'project.json'), 'utf8')).name).toBe('Quán Cà Phê Online');
  });
});
