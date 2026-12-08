import type { Blueprint, Module, Page } from '@aipso/blueprint';
import { pageComponent } from '../scaffold/s1';

/** Một phần build: nền tảng (T01–T03), một module, hoặc tích hợp (task cuối). */
export interface BuildPart {
  key: 'foundation' | 'integration' | `mod:${string}`;
  moduleId: string | null;
  taskIds: string[];
  /** Module công khai mà phần này phụ thuộc (đã lọc còn module có task riêng). */
  dependsOn: string[];
  /** Thư mục sở hữu (glob). Nền tảng sở hữu module đăng nhập + trang chung; tích hợp không sở hữu riêng. */
  zone: string[];
  /** true = Agent chỉ được sửa trong zone (module); false = mọi nơi trừ danh sách cấm chung (nền tảng, tích hợp). */
  restricted: boolean;
}

/** Cách chia module của khung: dùng chung cho docs/TASKS.md (buildTasks) và Build Agent. */
export interface ModuleLayout {
  /** Module chứa endpoint đăng nhập (làm ở T03), null khi đề không có. */
  auth: Module | null;
  /** Module công khai còn lại theo thứ tự phụ thuộc (mỗi module một task). */
  ordered: Module[];
  /** Module nội bộ gắn vào module chủ: mã module chủ → module nội bộ. */
  attach: Map<string, Module[]>;
  /** Route trang (khác nhóm core) → mã module sở hữu; null = nền tảng (trang không gọi API hoặc thuộc module đăng nhập). */
  pageOwner: Map<string, string | null>;
}

export function topoModules(mods: Module[], all: Module[]): Module[] {
  const ids = new Set(mods.map((m) => m.id));
  const out: Module[] = [];
  const seen = new Set<string>();
  const visit = (m: Module, stack: string[]) => {
    if (seen.has(m.id)) return;
    if (stack.includes(m.id)) throw new Error(`Phụ thuộc vòng giữa module: ${[...stack, m.id].join(' → ')}`);
    for (const d of m.dependsOn) {
      const dep = all.find((x) => x.id === d);
      if (dep && ids.has(dep.id)) visit(dep, [...stack, m.id]);
    }
    seen.add(m.id);
    out.push(m);
  };
  for (const m of mods) visit(m, []);
  return out;
}

export function moduleLayout(bp: Blueprint): ModuleLayout {
  const authId = bp.auth.loginEndpoint.split('/')[1];
  const publicModules = bp.modules.filter((m) => !m.internal && bp.endpoints.some((e) => e.module === m.id));
  const all = topoModules(publicModules, bp.modules);
  const auth = all.find((m) => m.id === authId) ?? null;
  const ordered = all.filter((m) => m !== auth);
  // Module nội bộ gắn vào module công khai đầu tiên dùng nó (hoặc chung entity); thứ tự: đăng nhập trước.
  const hosts = auth ? [auth, ...ordered] : ordered;
  const attach = new Map<string, Module[]>();
  for (const im of bp.modules.filter((m) => m.internal)) {
    const host = hosts.find((m) => m.dependsOn.includes(im.id)) ?? hosts.find((m) => m.entities.some((e) => im.entities.includes(e))) ?? hosts[0];
    if (host) attach.set(host.id, [...(attach.get(host.id) ?? []), im]);
  }
  const hostOf = new Map<string, string>();
  for (const [h, ims] of attach) for (const im of ims) hostOf.set(im.id, h);
  const rank = new Map(hosts.map((m, i) => [m.id, i]));

  // Mỗi trang thuộc module có nhiều endpoint nhất trong apis của trang; hòa thì module đứng trước (đăng nhập trước).
  // Chia theo trang (không theo nhóm): nhóm "admin" gồm trang quản trị của nhiều module.
  const pageOwner = new Map<string, string | null>();
  for (const p of bp.pages.filter((x) => x.group !== 'core')) {
    const count = new Map<string, number>();
    for (const a of p.apis) {
      const mod = bp.endpoints.find((e) => e.id === a)?.module;
      const owner = mod ? (hostOf.get(mod) ?? mod) : undefined;
      if (owner && rank.has(owner)) count.set(owner, (count.get(owner) ?? 0) + 1);
    }
    const best = [...count].sort((x, y) => y[1] - x[1] || rank.get(x[0])! - rank.get(y[0])!)[0]?.[0] ?? null;
    pageOwner.set(p.route, best === auth?.id ? null : best);
  }
  return { auth, ordered, attach, pageOwner };
}

const beZone = (ids: string[]) => ids.map((id) => `backend/src/modules/${id}/**`);

/** Trang (khác nhóm core) mà một phần sở hữu, theo thứ tự trong blueprint; null = nền tảng. */
export function pagesOf(bp: Blueprint, layout: ModuleLayout, moduleId: string | null): Page[] {
  return bp.pages.filter((p) => p.group !== 'core' && layout.pageOwner.get(p.route) === moduleId);
}

/**
 * Vùng frontend của một phần: đúng file các trang sở hữu + thư mục riêng frontend/src/features/_<module>/ cho hook,
 * component riêng của module. Nền tảng sở hữu cả nhóm core.
 */
export function feZone(bp: Blueprint, layout: ModuleLayout, moduleId: string | null, helperDir: string | null): string[] {
  return [
    ...(moduleId === null ? ['frontend/src/features/core/**'] : []),
    ...pagesOf(bp, layout, moduleId).map((p) => `frontend/src/features/${p.group}/${pageComponent(p.route)}.tsx`),
    ...(helperDir ? [`frontend/src/features/_${helperDir}/**`] : []),
  ];
}

const tid = (n: number) => `T${String(n).padStart(2, '0')}`;

/** Chia build theo module: nền tảng T01–T03 → mỗi module một task (thứ tự phụ thuộc) → tích hợp (task cuối). */
export function buildPlan(bp: Blueprint): { foundation: BuildPart; modules: BuildPart[]; integration: BuildPart } {
  const layout = moduleLayout(bp);
  const ids = new Set(layout.ordered.map((m) => m.id));
  const withAttached = (m: Module) => [m.id, ...(layout.attach.get(m.id) ?? []).map((x) => x.id)];
  const foundation: BuildPart = {
    key: 'foundation',
    moduleId: layout.auth?.id ?? null,
    taskIds: ['T01', 'T02', 'T03'],
    dependsOn: [],
    zone: [...(layout.auth ? beZone(withAttached(layout.auth)) : []), ...feZone(bp, layout, null, layout.auth?.id ?? null)],
    restricted: false,
  };
  const modules: BuildPart[] = layout.ordered.map((m, i) => ({
    key: `mod:${m.id}`,
    moduleId: m.id,
    taskIds: [tid(4 + i)],
    dependsOn: m.dependsOn.filter((d) => ids.has(d)),
    zone: [...beZone(withAttached(m)), ...feZone(bp, layout, m.id, m.id)],
    restricted: true,
  }));
  const integration: BuildPart = { key: 'integration', moduleId: null, taskIds: [tid(4 + modules.length)], dependsOn: [...ids], zone: [], restricted: false };
  return { foundation, modules, integration };
}
