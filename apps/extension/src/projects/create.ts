import { randomUUID } from 'node:crypto';
import { copyFile, mkdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { ProjectFile, STORE_PATHS, STORE_SCHEMA_VERSION, type KnowledgeSystem, type NewProjectForm, type TopicFile } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';
import type { ProjectRegistry } from './registry.js';

/** Thư mục đã có dự án AIPSO (UC-04 1a): mở dự án đó thay vì tạo mới. */
export class ProjectExistsError extends Error {
  constructor(readonly projectId: string, readonly dir: string) {
    super('Thư mục này đã có dự án AIPSO.');
  }
}

export interface CreateDeps {
  registry: ProjectRegistry;
  now: () => Date;
  aipsoVersion: string;
  newId?: () => string;
  /** Tìm loại hệ thống trong bộ tri thức (có sẵn + của tôi) để chép vào dự án; không có thì không chép. */
  knowledge?: (name: string) => Promise<KnowledgeSystem | null>;
}

/** Tên file không trùng trong docs/: SRS.md, SRS-2.md, SRS-3.md… */
function uniqueName(name: string, used: Set<string>): string {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let out = name;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${stem}-${i}${ext}`;
  used.add(out.toLowerCase());
  return out;
}

/** Tạo dự án AIPSO mới (UC-04): .aipso/project.json, input/topic.json, input/run-options.json, chép tài liệu yêu cầu, thêm vào chỉ mục. */
export async function createProject(form: NewProjectForm, d: CreateDeps): Promise<{ id: string; dir: string }> {
  const store = new AipsoStore(form.dir);
  const existing = await store.readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
  if (existing) throw new ProjectExistsError(existing.id, form.dir);

  const project: ProjectFile = {
    schemaVersion: STORE_SCHEMA_VERSION,
    id: (d.newId ?? randomUUID)(),
    name: form.topic.name,
    description: form.topic.description,
    aipsoVersion: d.aipsoVersion,
    createdAt: d.now().toISOString(),
    steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' },
  };
  await store.init(project);

  let source: TopicFile['source'];
  if (form.source.kind === 'docs') {
    const docsDir = join(store.root, STORE_PATHS.docs);
    await mkdir(docsDir, { recursive: true });
    const used = new Set<string>();
    const files: string[] = [];
    for (const p of form.source.paths) {
      const name = uniqueName(basename(p), used);
      await copyFile(p, join(docsDir, name));
      files.push(name);
    }
    source = { kind: 'docs', files };
  } else {
    source = { kind: 'knowledge', system: form.source.system };
    // Chép loại hệ thống vào dự án (M10): dự án tự chứa, sửa bộ tri thức sau này không đổi dự án đã tạo.
    const k = await d.knowledge?.(form.source.system);
    if (k) await store.writeJson(STORE_PATHS.knowledge, k);
  }
  const topic: TopicFile = { ...form.topic, source };
  await store.writeJson(STORE_PATHS.topic, topic);
  await store.writeJson(STORE_PATHS.runOptions, form.run);
  await d.registry.upsert({ id: project.id, name: project.name, dir: form.dir });
  return { id: project.id, dir: form.dir };
}
