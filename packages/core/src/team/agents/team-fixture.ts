// Dữ liệu SRS dựng ngược từ mẫu ShopVN và câu trả lời AI giả, dùng chung cho test đội Agent (không xuất ra ngoài package).
import { FIXTURES } from '@aipso/blueprint';
import type { Acceptance, Confirmed, DomainModel, Proposal, SpecDoc } from '@aipso/contracts';
import { ANALYSIS_PROMPTS, CRITIC_PROMPTS } from './index';

/**
 * Dữ liệu SRS dựng ngược từ mẫu ShopVN, để thiết kế module (dùng Agent dữ liệu và giao diện của bộ khung)
 * trả đúng phần data/iface của mẫu và bộ sinh khung chạy được trọn vẹn.
 */
type FxField = (typeof FIXTURES.ecommerce.data.entities)[number]['fields'][number];
const DOMAIN_TYPE = { string: 'text', text: 'longtext', int: 'int', money: 'money', bool: 'bool', datetime: 'datetime', enum: 'enum', ref: 'ref' } as const;
function domainField(x: FxField): DomainModel['entities'][number]['fields'][number] {
  const values = FIXTURES.ecommerce.data.enums?.find((e) => e.name === x.enum)?.values ?? [];
  const code = (name: string) => `ENT-${name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`;
  const rule = x.type === 'ref' ? code(x.ref!.entity) : x.type === 'enum' ? `Giá trị: ${values.join(', ')}` : x.max ? `Tối đa ${x.max} ký tự` : '';
  return { name: x.name, label: x.name, type: DOMAIN_TYPE[x.type as keyof typeof DOMAIN_TYPE], required: !x.nullable, unique: !!x.unique, rule };
}

export function shopvn() {
  const f = FIXTURES.ecommerce;
  const moduleOf = (rid: string) => f.analysis.modules.find((m) => (m.requirements ?? []).includes(rid))?.id ?? 'orders';
  const entOwner = (name: string) => f.analysis.modules.find((m) => (m.entities ?? []).includes(name))?.id ?? 'core';
  const code = (name: string) => `ENT-${name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`;
  const features: Confirmed['features'] = f.analysis.requirements.map((r) => ({ id: r.id.replace('R', 'F'), name: r.title, description: r.description, module: moduleOf(r.id), priority: r.priority }));
  const proposal: Proposal = {
    slug: f.analysis.project.slug,
    systemType: f.analysis.project.type,
    summary: f.analysis.project.summary,
    goal: f.analysis.project.goal,
    features,
    assumptions: [],
    roadmap: [{ name: 'Tích điểm thành viên', description: 'Cộng điểm theo đơn hàng', dependsOn: ['F06'] }],
    questions: f.analysis.clarifications.map((c, i) => ({ id: `Q${i + 1}`, question: c.question, why: '', kind: 'single' as const, impact: 'medium' as const, sources: [], round: 1, options: c.options, unit: '', suggested: c.default })),
  };
  const spec: SpecDoc = {
    requirements: f.analysis.requirements.map((r) => ({
      id: r.id,
      featureId: r.id.replace('R', 'F'),
      title: `Chức năng ${r.id}`,
      priority: r.priority,
      roles: r.roles.map((x) => `ROLE-${x}`),
      story: `Là người dùng, tôi muốn dùng ${r.id}`,
      description: `Mô tả ${r.id}`,
      preconditions: [],
      flow: [`Thực hiện ${r.id}`],
      result: `Kết quả ${r.id}`,
      errors: (r.edgeCases ?? []).map((e) => ({ case: e.case, message: e.result })),
      constraints: r.constraints ?? [],
      fe: '',
      be: '',
      db: '',
    })),
    nonFunctional: [],
  };
  const domain: DomainModel = {
    roles: f.analysis.roles.map((r) => ({ code: `ROLE-${r.id}`, name: r.name, kind: r.id.toLowerCase() as DomainModel['roles'][number]['kind'], description: r.description })),
    // Từ điển dữ liệu dựng ngược từ mẫu: Thiết kế phải lấy đúng các entity, trường này (không thiết kế lại).
    entities: f.data.entities.map((e) => ({ code: code(e.name), name: e.name, module: entOwner(e.name), description: '', fields: e.fields.filter((x) => x.type !== 'id').map(domainField) })),
    permissions: spec.requirements.flatMap((r) => r.roles.map((role) => ({ role, requirement: r.id }))),
    rules: [],
    states: [],
  };
  const acceptance: Acceptance = {
    scenarios: spec.requirements.flatMap((r) => [
      { id: `AC-${r.id}-1`, requirement: r.id, kind: 'happy' as const, given: 'g', when: 'w', then: 't' },
      { id: `AC-${r.id}-2`, requirement: r.id, kind: 'error' as const, given: 'g', when: 'w', then: 't' },
      { id: `AC-${r.id}-3`, requirement: r.id, kind: 'edge' as const, given: 'g', when: 'w', then: 't' },
    ]),
    flows: [],
  };
  const { defaults, api, ui, pages, auth } = f.iface;
  // Mẫu ShopVN có module chồng nhau (users/auth…); Kiến trúc mỗi requirement một module nên gộp lại.
  const merged: Record<string, string> = { users: 'auth', mailbox: 'mail', 'audit-logs': 'audit' };
  const endpoints = f.iface.endpoints.map((e) => ({ ...e, module: merged[e.module] ?? e.module }));
  const replies: Record<string, unknown> = {
    [ANALYSIS_PROMPTS.propose]: proposal,
    [ANALYSIS_PROMPTS.spec]: spec,
    [ANALYSIS_PROMPTS.domain]: domain,
    [ANALYSIS_PROMPTS.accept]: acceptance,
    [CRITIC_PROMPTS.review]: { issues: [] },
    [CRITIC_PROMPTS.stress]: { items: [{ name: 'Tích điểm thành viên', verdict: 'extend', modules: ['loyalty'], coreChanges: [], note: 'Thêm bảng điểm, đọc đơn hàng' }] },
    'team-interface-api.v4': { defaults, api, endpoints },
    'team-interface-ui.v4': { ui, pages, auth },
  };
  return { proposal, replies };
}
