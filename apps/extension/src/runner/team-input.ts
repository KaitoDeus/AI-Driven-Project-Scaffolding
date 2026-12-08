import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import {
  Answers,
  Approvals,
  ARTIFACT_PATHS,
  FeatureList,
  KnowledgeSystem,
  RunOptions,
  sourceTextPath,
  STORE_PATHS,
  TopicFile,
  type ProjectFile,
} from '@aipso/contracts';
import { toSource, type ScaffoldWriter, type TeamBudget, type TeamInput } from '@aipso/core/team';
import { z } from 'zod';
import { AipsoStore, AipsoStoreError } from '../store/aipso-store.js';

/** Mỗi việc thử tối đa bấy nhiêu lần trước khi tạm dừng (chặn tốn token vô hạn khi làm lại mãi không đạt). */
export const MAX_ATTEMPTS_PER_TASK = 4;

async function optional<T>(store: AipsoStore, rel: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    return await store.readJson(rel, schema);
  } catch (e) {
    if (e instanceof AipsoStoreError && e.code === 'NOT_FOUND') return null;
    throw e;
  }
}

export interface LoadedInput {
  input: TeamInput;
  approvals: Approvals;
  budget: TeamBudget;
}

/** Yêu cầu sửa giao diện ở M11 (mỗi dòng một yêu cầu); dòng hỏng thì bỏ qua. */
async function readRequests(store: AipsoStore): Promise<string[]> {
  const text = await readFile(join(store.root, STORE_PATHS.uiRequests), 'utf8').catch(() => '');
  return text.split('\n').flatMap((l) => {
    try {
      const t = (JSON.parse(l) as { text?: unknown }).text;
      return typeof t === 'string' && t.trim() ? [t.trim()] : [];
    } catch {
      return [];
    }
  });
}

/** Đọc đầu vào của lần chạy từ .aipso/input/ (UC-04): đề tài, tài liệu, chức năng và câu trả lời ở M2, cách chạy, ngân sách. */
export async function loadTeamInput(store: AipsoStore, project: ProjectFile): Promise<LoadedInput> {
  const topic = await store.readJson(STORE_PATHS.topic, TopicFile);
  const run = await optional(store, STORE_PATHS.runOptions, RunOptions);
  const docs: TeamInput['docs'] = [];
  if (topic.source.kind === 'docs') {
    // Chuyển tài liệu (Word, PDF có lớp chữ, Markdown) sang văn bản có vị trí cho Agent Trích xuất (UC-20),
    // lưu bản văn bản vào .aipso/input/sources/ để người dùng đối chiếu nguồn.
    for (const name of topic.source.files) {
      const bytes = await readFile(join(store.root, STORE_PATHS.docs, name)).catch(() => null);
      const source = bytes ? await toSource(name, bytes) : { name, blocks: [], text: '', problem: `${name}: không đọc được tài liệu. Kiểm tra file có mở được không rồi đưa lại.` };
      if (source.text) await store.writeText(sourceTextPath(name), source.text);
      docs.push(source);
    }
  }
  return {
    input: {
      projectId: project.id,
      topic,
      docs,
      features: await optional(store, STORE_PATHS.features, FeatureList),
      answers: await optional(store, STORE_PATHS.answers, Answers),
      runMode: run?.runMode ?? 'auto',
      agents: run?.agents ?? { accept: true, critic: true, ux: true },
      askLevel: run?.askLevel ?? 'basic',
      dirName: basename(dirname(store.root)),
      uiChoice: (await optional(store, STORE_PATHS.uiChoice, z.object({ direction: z.string() })))?.direction ?? null,
      archChoice: (await optional(store, STORE_PATHS.archChoice, z.object({ pattern: z.string() })))?.pattern ?? null,
      uiRequests: await readRequests(store),
      // Bộ tri thức đã chép lúc tạo dự án (M10); dự án cũ không có.
      knowledge: await optional(store, STORE_PATHS.knowledge, KnowledgeSystem),
    },
    approvals: (await optional(store, ARTIFACT_PATHS.approvals, Approvals)) ?? {},
    budget: {
      ...(run?.budgetTokens ? { maxTokens: run.budgetTokens } : {}),
      ...(run?.budgetMinutes ? { maxMs: run.budgetMinutes * 60_000 } : {}),
      maxAttemptsPerTask: MAX_ATTEMPTS_PER_TASK,
    },
  };
}

const Manifest = z.object({ files: z.array(z.string()) });
export const SCAFFOLD_MANIFEST = 'design/scaffold-files.json';

/** Đường dẫn khung phải tương đối, không ra ngoài thư mục dự án, không ghi vào .aipso/ hay .git/. */
export function safeRel(rel: string): string | null {
  if (!rel || isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return null;
  const n = normalize(rel).split(sep).join('/');
  if (n.startsWith('../') || n === '..' || n.startsWith('/')) return null;
  const top = n.split('/')[0]!.toLowerCase();
  if (top === '.aipso' || top === '.git') return null;
  return n;
}

/**
 * Ghi khung vào thư mục dự án. File có sẵn mà AIPSO chưa từng ghi và nội dung khác thì không ghi đè (báo lại);
 * file AIPSO ghi lần trước thì cập nhật. Danh sách file đã ghi lưu ở .aipso/design/scaffold-files.json.
 */
export function fsScaffoldWriter(projectDir: string, store: AipsoStore): ScaffoldWriter {
  return {
    write: async (files) => {
      const before = new Set((await optional(store, SCAFFOLD_MANIFEST, Manifest))?.files ?? []);
      const mine: string[] = [];
      const skipped: string[] = [];
      let written = 0;
      for (const [raw, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
        const rel = safeRel(raw);
        if (!rel) {
          skipped.push(raw);
          continue;
        }
        const abs = join(projectDir, rel);
        const cur = await readFile(abs, 'utf8').catch(() => null);
        if (cur !== null && cur !== content && !before.has(rel)) {
          skipped.push(rel);
          continue;
        }
        mine.push(rel);
        if (cur === content) continue;
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, content, 'utf8');
        written++;
      }
      await store.writeJson(SCAFFOLD_MANIFEST, { files: mine });
      return { written, skipped };
    },
  };
}
