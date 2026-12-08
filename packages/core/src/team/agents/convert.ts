import type { Acceptance, ArchitectureDoc, Confirmed, DomainModel, Proposal, SpecDoc, TopicFile } from '@aipso/contracts';
import type { ProjectInput, RequirementAnalysis } from '@aipso/blueprint';
import type { z } from 'zod';

/** Phong cách ở M1 → preset giao diện của bộ khung. */
export const STYLE_PRESET: Record<TopicFile['uiStyle'], ProjectInput['stylePreset']> = {
  'ban-hang': 'clean-commerce',
  'doanh-nghiep': 'corporate',
  'am-cung': 'friendly',
  'toi-gian': 'minimal-dark',
};

/** ProjectInput giới hạn 60 tên chức năng; phần còn lại vẫn có trong requirements. */
const MAX_FEATURE_NAMES = 60;

/**
 * Thư mục con chứa khung trong thư mục dự án, đặt theo tên dự án người dùng đặt:
 * "Quán Cà Phê Online" → quan-ca-phe-online (bỏ dấu, kebab-case, tối đa 50 ký tự). Khung không lẫn với .aipso/.
 */
export function folderName(name: string, fallback: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '');
  return s || fallback;
}

/** ENT-ORDER_ITEM → OrderItem (tên entity PascalCase của bộ khung). */
export function entityName(code: string): string {
  return code
    .replace(/^ENT-/, '')
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join('');
}

export function projectInput(topic: TopicFile, confirmed: Confirmed): ProjectInput {
  return {
    name: topic.name,
    description: topic.description,
    frontend: 'react',
    backend: 'nestjs',
    features: confirmed.features.slice(0, MAX_FEATURE_NAMES).map((f) => f.name),
    stylePreset: STYLE_PRESET[topic.uiStyle],
  };
}

export function answerMap(confirmed: Confirmed): Record<string, string> {
  return Object.fromEntries(confirmed.answers.map((a) => [a.id, a.answer]));
}

/** ROLE-BARISTA → BARISTA (mã vai trò trong bộ khung). */
export const roleIdOf = (code: string) => code.replace(/^ROLE-/, '');

/**
 * Kết quả phân tích theo SRS (Spec, Mô hình nghiệp vụ, Tiêu chí chấp nhận, Kiến trúc) → RequirementAnalysis
 * mà bộ sinh khung tất định dùng. Vai trò nghiệp vụ giữ nguyên mã và tên (không gộp vào 4 loại cố định), kèm loại (kind).
 */
export function toAnalysis(p: Proposal, c: Confirmed, spec: SpecDoc, dom: DomainModel, acc: Acceptance, arch: ArchitectureDoc): z.input<typeof RequirementAnalysis> {
  const hasAuth = arch.modules.some((m) => m.id === 'auth');
  return {
    project: { slug: p.slug, type: p.systemType, summary: p.summary, goal: p.goal, outOfScope: p.roadmap.map((r) => r.name) },
    roles: dom.roles.map((r) => ({ id: roleIdOf(r.code), name: r.name, description: r.description || r.name, kind: r.kind })),
    requirements: spec.requirements.map((r) => {
      const scenarios = acc.scenarios.filter((s) => s.requirement === r.id);
      return {
        id: r.id,
        title: r.title,
        priority: r.priority,
        roles: [...new Set(r.roles.map(roleIdOf))],
        description: `${r.story}. ${r.description}`,
        flow: r.flow,
        constraints: [...r.preconditions.map((x) => `Điều kiện: ${x}`), ...r.constraints, ...(r.result ? [`Kết quả: ${r.result}`] : [])],
        edgeCases: r.errors.map((e) => ({ case: e.case, result: e.message })),
        acceptance: scenarios.length ? scenarios.map((s) => `Given ${s.given} When ${s.when} Then ${s.then}`) : [r.result],
      };
    }),
    nonFunctional: spec.nonFunctional.map((n) => `${n.id} ${n.statement} (${n.metric})`),
    modules: arch.modules.map((m) => ({
      id: m.id,
      name: m.name,
      // Trách nhiệm = các chức năng đã chốt của module (không chỉ tên chức năng đầu tiên).
      responsibility: c.features.filter((f) => f.module === m.id).map((f) => f.name).join('; ') || m.name,
      requirements: [...m.requirements, ...(m.id === 'auth' && hasAuth ? ['SEC'] : [])],
      entities: m.entities.map(entityName),
      dependsOn: m.dependsOn,
      internal: false,
      transactions: [],
    })),
    clarifications: c.answers.map((a) => ({ id: a.id, question: a.question, options: a.options, default: a.suggested })),
  };
}
