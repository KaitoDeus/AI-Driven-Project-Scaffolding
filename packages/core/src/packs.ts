import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const ForbiddenPattern = z.object({
  id: z.string(),
  pattern: z.string(),
  files: z.array(z.string()).min(1),
  message: z.string(),
  correct: z.string(),
});
export type ForbiddenPattern = z.infer<typeof ForbiddenPattern>;

const VersionNote = z.object({ topic: z.string(), wrong: z.string(), right: z.string() });
export type VersionNote = z.infer<typeof VersionNote>;

const LayerManifest = z.object({
  id: z.string(),
  layer: z.enum(['core', 'frontend', 'backend', 'database']),
  language: z.string().optional(),
  version: z.string(),
  versions: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  permissions: z.object({ allow: z.array(z.string()), deny: z.array(z.string()) }).default({ allow: [], deny: [] }),
  forbiddenPatterns: z.array(ForbiddenPattern).default([]),
  versionNotes: z.array(VersionNote).default([]),
});

const ComboManifest = z.object({
  id: z.string(),
  combo: z.string(),
  version: z.string(),
  tier: z.number().int(),
  verified: z.boolean(),
  verificationNote: z.string(),
  layers: z.array(z.string()).min(1),
  toolchain: z.object({ node: z.string(), packageManager: z.string() }),
  ports: z.object({ frontend: z.number(), backend: z.number(), database: z.number() }),
  urls: z.object({ frontend: z.string(), api: z.string() }),
  commands: z.record(z.string(), z.string()),
  stackDescription: z.array(z.string()),
  defaults: z.record(z.string(), z.string()),
  env: z.record(z.string(), z.string()),
  docker: z.object({ image: z.string(), user: z.string(), password: z.string(), db: z.string() }),
  taskCommands: z.object({ init: z.string(), schema: z.string(), seed: z.string(), beModule: z.string(), feShell: z.string() }),
  taskHints: z.record(z.string(), z.string()).default({}),
  /** Bộ sinh code khung tất định (vd "s1") – không có thì Agent tự khởi tạo */
  scaffold: z.string().optional(),
  /** npm overrides cho lỗ hổng bắc cầu đã kiểm chứng (ghi rõ trong STACK.md) */
  overrides: z.record(z.string(), z.string()).default({}),
});

export interface PackFile {
  path: string;
  content: string;
  template: boolean;
  layer: string;
}

export interface ComposedPack extends z.infer<typeof ComboManifest> {
  layerManifests: z.infer<typeof LayerManifest>[];
  versions: Record<string, Record<string, string>>;
  permissions: { allow: string[]; deny: string[] };
  forbiddenPatterns: ForbiddenPattern[];
  versionNotes: Record<string, VersionNote[]>;
  files: PackFile[];
}

/** Thư mục stack-packs: biến môi trường AIPSO_PACKS_DIR hoặc tìm ngược từ vị trí package. */
export function defaultPacksDir(): string {
  if (process.env.AIPSO_PACKS_DIR) return resolve(process.env.AIPSO_PACKS_DIR);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    const candidate = join(dir, 'stack-packs');
    if (existsSync(join(candidate, 'core', 'pack.json'))) return candidate;
    dir = dirname(dir);
  }
  throw new Error('Không tìm thấy thư mục stack-packs (đặt AIPSO_PACKS_DIR)');
}

function readFiles(root: string, layer: string): PackFile[] {
  const out: PackFile[] = [];
  if (!existsSync(root)) return out;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else {
        const rel = relative(root, p).split('\\').join('/');
        const template = rel.endsWith('.eta');
        out.push({ path: template ? rel.slice(0, -4) : rel, content: readFileSync(p, 'utf8'), template, layer });
      }
    }
  };
  walk(root);
  return out;
}

/** Stack Composer: ghép core + layer + combo theo danh mục cố định (R-CATALOG). */
export function loadComposedPack(packId: string, packsDir = defaultPacksDir()): ComposedPack {
  const comboDir = join(packsDir, 'combos', packId);
  if (!existsSync(join(comboDir, 'pack.json'))) throw new Error(`Stack pack "${packId}" chưa có (Giai đoạn 1 chỉ hỗ trợ react-nestjs-postgres)`);
  const combo = ComboManifest.parse(JSON.parse(readFileSync(join(comboDir, 'pack.json'), 'utf8')));
  const layerManifests = combo.layers.map((id) =>
    LayerManifest.parse(JSON.parse(readFileSync(join(packsDir, id, 'pack.json'), 'utf8'))),
  );

  const versions: Record<string, Record<string, string>> = {};
  const allow = new Set<string>();
  const deny = new Set<string>();
  const forbiddenPatterns: ForbiddenPattern[] = [];
  const versionNotes: Record<string, VersionNote[]> = {};
  const byPath = new Map<string, PackFile>();

  for (const m of layerManifests) {
    for (const [group, pkgs] of Object.entries(m.versions)) versions[group] = { ...(versions[group] ?? {}), ...pkgs };
    m.permissions.allow.forEach((p) => allow.add(p));
    m.permissions.deny.forEach((p) => deny.add(p));
    forbiddenPatterns.push(...m.forbiddenPatterns);
    versionNotes[m.id] = m.versionNotes;
    for (const f of readFiles(join(packsDir, m.id, 'files'), m.id)) byPath.set(f.path, f);
  }
  for (const f of readFiles(join(comboDir, 'files'), combo.id)) byPath.set(f.path, f);

  return {
    ...combo,
    layerManifests,
    versions,
    permissions: { allow: [...allow].sort(), deny: [...deny].sort() },
    forbiddenPatterns,
    versionNotes,
    files: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
}
