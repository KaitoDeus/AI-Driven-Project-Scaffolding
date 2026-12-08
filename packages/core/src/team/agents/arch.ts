import {
  ARCH_LABEL,
  ARCH_PATTERNS,
  ARTIFACT_PATHS,
  ArchitectureDoc,
  type Confirmed,
  type DomainModel,
  type Proposal,
  type SpecDoc,
} from '@aipso/contracts';
import { sha256, stableJson } from '../../util';
import type { TeamTask } from '../types';

type Pattern = (typeof ARCH_PATTERNS)[number];

/** Số lớn nhất xuất hiện trong chuỗi ("1.000 người dùng đồng thời" → 1000). */
function maxNumber(s: string): number {
  return Math.max(0, ...[...s.matchAll(/\d[\d.,]*/g)].map((m) => Number(m[0].replace(/[.,]/g, ''))).filter(Number.isFinite));
}

/**
 * Chia module và chọn mẫu kiến trúc bằng code theo ba trục (FR-63): quy mô, người sử dụng, tính chất nghiệp vụ.
 * Tất định: cùng đầu vào thì cùng kết quả.
 */
export function planArchitecture(confirmed: Confirmed, spec: SpecDoc, domain: DomainModel, roadmapItems: Proposal['roadmap'] = [], chosen?: string | null): ArchitectureDoc {
  // Thứ tự module: theo chức năng, rồi theo entity.
  const order: string[] = [];
  const push = (m: string) => {
    if (!order.includes(m)) order.push(m);
  };
  confirmed.features.forEach((f) => push(f.module));
  domain.entities.forEach((e) => push(e.module));
  const featureModule = new Map(confirmed.features.map((f) => [f.id, f.module]));
  const entityModule = new Map(domain.entities.map((e) => [e.code, e.module]));

  // Phụ thuộc: trường ref sang entity module khác. Chỉ giữ cạnh tới module đứng trước → không có vòng.
  const deps = new Map<string, Set<string>>(order.map((m) => [m, new Set<string>()]));
  for (const e of domain.entities) {
    for (const f of e.fields) {
      if (f.type !== 'ref') continue;
      const target = entityModule.get(f.rule.match(/ENT-[A-Z][A-Z0-9_]*/)?.[0] ?? '');
      if (target && target !== e.module && order.indexOf(target) < order.indexOf(e.module)) deps.get(e.module)!.add(target);
    }
  }
  if (order.includes('auth')) for (const m of order) if (m !== 'auth' && order.indexOf('auth') < order.indexOf(m)) deps.get(m)!.add('auth');

  const modules = order.map((id) => ({
    id,
    name: confirmed.features.find((f) => f.module === id)?.name ?? domain.entities.find((e) => e.module === id)?.name ?? id,
    requirements: spec.requirements.filter((r) => featureModule.get(r.featureId) === id).map((r) => r.id),
    entities: domain.entities.filter((e) => e.module === id).map((e) => e.code),
    dependsOn: order.filter((m) => deps.get(id)!.has(m)),
  }));

  // Chấm điểm các mẫu.
  const kinds = new Set(domain.roles.map((r) => r.kind));
  const scaleUsers = Math.max(0, ...spec.nonFunctional.filter((n) => n.category === 'scale').map((n) => maxNumber(`${n.statement} ${n.metric}`)));
  const eventy = domain.rules.some((r) => /thông báo|email|sự kiện|gửi tin/iu.test(r.statement));
  const score = new Map<Pattern, { score: number; reasons: string[] }>(ARCH_PATTERNS.map((p) => [p, { score: 0, reasons: [] }]));
  const give = (p: Pattern, n: number, why: string) => {
    const s = score.get(p)!;
    s.score += n;
    s.reasons.push(why);
  };
  give('modular-monolith', 2, 'Mặc định của khung S1: mỗi module một thư mục và một vùng sở hữu');
  if (modules.length <= 3) give('mvc-layered', 2, `Ít module (${modules.length})`);
  if (modules.length >= 4) give('modular-monolith', 2, `Nhiều module (${modules.length})`);
  if (scaleUsers >= 1000) give('modular-monolith-scale', 5, `Yêu cầu quy mô ${scaleUsers.toLocaleString('vi-VN')} người dùng`);
  if ((kinds.has('admin') || kinds.has('staff')) && (kinds.has('customer') || kinds.has('guest'))) give('split-admin', 1, 'Có cả khu khách và khu quản trị');
  if (domain.states.length >= 2) give('state-machine', 3, `${domain.states.length} vòng đời trạng thái`);
  else if (domain.states.length === 1) give('state-machine', 1, 'Có vòng đời trạng thái');
  if (eventy) give('event-driven', 1, 'Có quy tắc gửi thông báo khi đổi trạng thái');

  const scores = ARCH_PATTERNS.map((p) => ({ pattern: p, ...score.get(p)! }));
  // Bằng điểm thì giữ thứ tự khai báo, ưu tiên modular monolith (khớp bộ khung).
  const ranked = [...scores].sort((a, b) => b.score - a.score || (a.pattern === 'modular-monolith' ? -1 : b.pattern === 'modular-monolith' ? 1 : 0));
  // Người dùng chọn mẫu khác ở M3 thì theo người dùng (chỉ mẫu AIPSO biết); điểm vẫn ghi để thấy độ lệch.
  const byUser = !!chosen && (ARCH_PATTERNS as readonly string[]).includes(chosen) && chosen !== ranked[0]!.pattern;
  const pattern = byUser ? (chosen as Pattern) : ranked[0]!.pattern;
  const contractHash = sha256(stableJson({ roles: domain.roles.map((r) => [r.code, r.kind]), entities: domain.entities.map((e) => [e.code, e.module, e.fields]), modules: modules.map((m) => [m.id, m.entities, m.dependsOn]) })).slice(0, 16);

  // Chừa chỗ cho lộ trình (FR-49): chức năng sau gắn vào module của các chức năng nó phụ thuộc; khác module thì tách module mới.
  const roadmap = roadmapItems.map((r) => {
    const mods = order.filter((m) => r.dependsOn.some((f) => featureModule.get(f) === m));
    const deps = [...new Set([...(order.includes('auth') ? ['auth'] : []), ...mods])];
    const plan = mods.length === 1 ? `Gắn vào module ${mods[0]} (dùng chung dữ liệu, không thêm module)` : `Module mới, phụ thuộc ${deps.join(', ') || 'không module nào'}`;
    return { name: r.name, modules: mods, plan };
  });

  const adr = [
    '# ADR-001 Chọn mẫu kiến trúc',
    '',
    `**Quyết định:** ${ARCH_LABEL[pattern]}${byUser ? ` (người dùng chọn ở M3; code chấm ${ARCH_LABEL[ranked[0]!.pattern]} cao nhất)` : ''}.`,
    '',
    '**Bối cảnh:**',
    `- ${modules.length} module, ${spec.requirements.length} requirement, ${domain.entities.length} entity, vai trò: ${domain.roles.map((r) => r.code).join(', ')}.`,
    ...ranked.slice(0, 3).map((s) => `- ${ARCH_LABEL[s.pattern]}: ${s.score} điểm (${s.reasons.join('; ') || 'không có điểm cộng'}).`),
    '',
    '**Hệ quả:** mỗi module sở hữu entity, tiền tố API và nhóm trang của mình; module chỉ gọi module đứng trước nó trong danh sách phụ thuộc (không có vòng).',
    '',
    '**Quy tắc thêm module:** thêm chức năng mới vào module có sẵn nếu dùng chung entity; nếu không thì tạo module mới phụ thuộc vào auth và các module nó đọc dữ liệu.',
    ...(roadmap.length ? ['', '**Chừa chỗ cho lộ trình (FR-49):**', ...roadmap.map((r) => `- ${r.name}: ${r.plan}.`)] : []),
  ].join('\n');

  return ArchitectureDoc.parse({ pattern, scores, modules, contractHash, adr, roadmap });
}

/** Agent Kiến trúc (Design Core, bản POC chấm bằng code). */
export function archTask(input: { archChoice?: string | null } = {}): TeamTask<ArchitectureDoc> {
  return {
    id: 'arch',
    agent: 'arch',
    step: 'design',
    userInput: { archChoice: input.archChoice ?? null },
    inputs: ['proposal', 'confirmed', 'spec', 'domain', 'review'],
    // Bật Phản biện thì chờ Phản biện xong (phiếu của Phản biện kéo phân tích chạy lại, kiến trúc làm trước thì phí).
    optionalInputs: ['criticReview'],
    output: { kind: 'architecture', path: ARTIFACT_PATHS.architecture, schema: ArchitectureDoc },
    gateId: 'G2a',
    gate: (d, inputs) => {
      const spec = inputs.spec as SpecDoc;
      const domain = inputs.domain as DomainModel;
      const placed = new Set(d.modules.flatMap((m) => m.requirements));
      const owned = new Set(d.modules.flatMap((m) => m.entities));
      return [
        ...spec.requirements.filter((r) => !placed.has(r.id)).map((r) => `${r.id} chưa thuộc module nào`),
        ...domain.entities.filter((e) => !owned.has(e.code)).map((e) => `${e.code} chưa thuộc module nào`),
      ];
    },
    run: async (ctx) => {
      const i = ctx.inputs as { proposal: Proposal; confirmed: Confirmed; spec: SpecDoc; domain: DomainModel };
      return planArchitecture(i.confirmed, i.spec, i.domain, i.proposal.roadmap, input.archChoice);
    },
  };
}
