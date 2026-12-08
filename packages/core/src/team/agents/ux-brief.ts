import { ARTIFACT_PATHS, UiBrief, type Acceptance, type DomainModel, type Proposal, type SpecDoc, type TopicFile } from '@aipso/contracts';
import type { InterfaceDesign } from '@aipso/blueprint';
import type { TeamTask } from '../types';

const MAX_PAGES = 6;

/** "/don-cua-toi" → "don-cua-toi"; bỏ ký tự không phải chữ thường hoặc dấu - (mã trang kebab-case). */
const pageId = (path: string) =>
  path
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'trang';

/**
 * Trang chính từ luồng màn hình của Tiêu chí chấp nhận (không AI): mỗi bước dạng đường dẫn là một trang, gắn requirement
 * có `fe` trỏ tới đường dẫn đó (không có thì requirement của vai trò). Luồng không có đường dẫn: mỗi vai trò một trang.
 */
export function pickPages(acc: Acceptance, spec: SpecDoc, domain: DomainModel): UiBrief['pages'] {
  const reqs = spec.requirements;
  const pages: UiBrief['pages'] = [];
  const seen = new Set<string>();
  for (const f of acc.flows) {
    for (const step of f.steps) {
      const path = step.match(/\/[\p{L}\p{N}/_:-]*/u)?.[0];
      if (!path || path === '/') continue;
      const id = pageId(path);
      if (seen.has(id)) continue;
      const own = reqs.filter((r) => new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}/_-])`, 'u').test(r.fe));
      const picked = own.length ? own : reqs.filter((r) => r.roles.includes(f.role));
      if (!picked.length) continue;
      seen.add(id);
      pages.push({ id, name: picked[0]!.title, role: f.role, purpose: picked.map((r) => r.title).join('; '), requirements: picked.map((r) => r.id), fields: [], route: '', spec: '' });
    }
  }
  if (!pages.length) {
    const roles = [...new Set(reqs.flatMap((r) => r.roles))].filter((c) => domain.roles.some((x) => x.code === c));
    for (const role of roles) {
      const picked = reqs.filter((r) => r.roles.includes(role));
      const id = pageId(picked[0]!.title);
      if (seen.has(id)) continue;
      seen.add(id);
      pages.push({ id, name: picked[0]!.title, role, purpose: picked.map((r) => r.title).join('; '), requirements: picked.map((r) => r.id), fields: [], route: '', spec: '' });
    }
  }
  return pages.slice(0, MAX_PAGES);
}

type DesignPage = InterfaceDesign['pages'][number];
const SPEC_MAX = 2500;

/** Vai trò (mã Mô hình nghiệp vụ) của trang theo quyền trang trong thiết kế: public/guest → khách, auth → người dùng cuối, mã vai trò → đúng loại. */
function roleOf(auth: string, domain: DomainModel): string {
  const kind = auth === 'public' || auth === 'guest' ? 'guest' : auth === 'auth' ? 'customer' : auth.toLowerCase();
  return (domain.roles.find((r) => r.kind === kind) ?? domain.roles.find((r) => r.code.endsWith(auth)) ?? domain.roles[0]!).code;
}

/** Đặc tả một trang rút từ thiết kế (cùng nguồn với FRONTEND.md): mockup vẽ đúng phần này. */
export function pageSpec(p: DesignPage): string {
  const lines = [
    `Route ${p.route} (khu ${p.layout}, quyền ${p.auth}). ${p.description}`,
    ...(p.testids.length ? ['Thành phần bắt buộc (gắn data-testid đúng mã):', ...p.testids.map((t) => `- ${t.id}: ${t.element}${t.note ? ` (${t.note})` : ''}`)] : []),
    ...(p.messages.length ? ['Thông báo nguyên văn:', ...p.messages.map((m) => `- "${m.text}" khi ${m.when}`)] : []),
    ...(p.behaviors.length ? ['Hành vi:', ...p.behaviors.map((b) => `- ${b}`)] : []),
  ];
  const text = lines.join('\n');
  return text.length > SPEC_MAX ? `${text.slice(0, SPEC_MAX)}…` : text;
}

/**
 * Trang cần vẽ lấy đúng từ thiết kế (route, khối, testid như FRONTEND.md): mockup và web build ra cùng một đặc tả.
 * Bỏ trang 404, trang chuyển hướng "/", trang đăng nhập (khu auth) vì Build làm theo bộ màu là đủ. Trang có nhiều
 * requirement nhất đứng đầu (vẽ ở bước chia hướng).
 */
export function pagesFromDesign(pages: DesignPage[], domain: DomainModel): UiBrief['pages'] {
  const out = pages
    .filter((p) => p.route !== '*' && p.route !== '/' && p.layout !== 'auth')
    .map((p) => ({ p, reqs: p.requirements.filter((r) => /^R\d+$/.test(r)) }))
    .filter((x) => x.reqs.length)
    .map(({ p, reqs }) => ({ id: pageId(p.route), name: p.name, role: roleOf(p.auth, domain), purpose: p.description.slice(0, 300), requirements: reqs, fields: [], route: p.route, spec: pageSpec(p) }));
  const seen = new Set<string>();
  const uniq = out.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  const top = uniq.reduce((a, b) => (b.requirements.length > a.requirements.length ? b : a), uniq[0]!);
  return uniq.length ? [top, ...uniq.filter((p) => p !== top)].slice(0, MAX_PAGES) : [];
}

/** Giá trị mẫu theo kiểu trường của mô hình nghiệp vụ (tiền 35.000đ, giờ 24h, enum lấy giá trị đầu). */
function sampleValue(f: DomainModel['entities'][number]['fields'][number]): string {
  switch (f.type) {
    case 'money': return '35.000đ';
    case 'int': return '2';
    case 'bool': return 'Có';
    case 'datetime': return '09:45';
    case 'enum': return (f.rule.replace(/^[^:]*:/, '').split(/[,;]/)[0] ?? '').trim() || f.label;
    case 'ref': return f.rule.match(/ENT-[A-Z][A-Z0-9_]*/)?.[0] ?? f.label;
    default: return f.label;
  }
}

/** Phần giao diện cần, rút từ phân tích. Không chứa câu chữ dài của requirement nên đổi câu chữ không làm vẽ lại. */
export function buildUiBrief(topic: Pick<TopicFile, 'name' | 'uiStyle'>, proposal: Proposal, spec: SpecDoc, domain: DomainModel, acc: Acceptance, design?: Pick<InterfaceDesign, 'pages'>): UiBrief {
  const fromDesign = design ? pagesFromDesign(design.pages, domain) : [];
  return UiBrief.parse({
    projectName: topic.name,
    systemType: proposal.systemType,
    uiStyle: topic.uiStyle,
    roles: domain.roles.map((r) => ({ code: r.code, name: r.name, kind: r.kind })),
    pages: fromDesign.length ? fromDesign : pickPages(acc, spec, domain),
    routes: (design?.pages ?? []).filter((p) => p.route !== '*').map((p) => ({ route: p.route, name: p.name, auth: p.auth })),
    sample: Object.fromEntries(domain.entities.map((e) => [e.code, Object.fromEntries(e.fields.map((f) => [f.name, sampleValue(f)]))])),
  });
}

/**
 * Phần code của Agent UX/UI: bản tóm tắt giao diện. Đọc `review` và `archReview` nên chỉ chạy khi phân tích đã qua G1, kiến trúc đã kiểm sức chịu và hết vòng phiếu
 * (Agent tổng định tuyến phiếu ngay khi Phản biện xong, kéo các việc phía sau về chờ).
 */
export function uiBriefTask(topic: Pick<TopicFile, 'name' | 'uiStyle'>): TeamTask<UiBrief> {
  return {
    id: 'ui-brief',
    agent: 'ux',
    step: 'design',
    userInput: { name: topic.name, uiStyle: topic.uiStyle },
    // Chờ cả Phản biện kiến trúc: phiếu của bước đó gửi Mô hình nghiệp vụ sẽ kéo phân tích chạy lại; vẽ trước thì phí lượt vẽ (chạy thật 05/12: 158k token).
    // Chờ Thiết kế module: trang vẽ đúng route, khối, testid của FRONTEND.md (người dùng chốt 07/12: mockup theo đặc tả).
    inputs: ['proposal', 'spec', 'domain', 'review', 'design'],
    optionalInputs: ['acceptance', 'criticReview', 'archReview'],
    output: { kind: 'uiBrief', path: ARTIFACT_PATHS.uiBrief, schema: UiBrief },
    run: async (ctx) => {
      const i = ctx.inputs as { proposal: Proposal; spec: SpecDoc; domain: DomainModel; acceptance?: Acceptance; design: { iface: Pick<InterfaceDesign, 'pages'> } };
      // Không bật Tiêu chí chấp nhận: không có luồng màn hình, mỗi vai trò một trang.
      return buildUiBrief(topic, i.proposal, i.spec, i.domain, i.acceptance ?? { scenarios: [], flows: [] }, i.design.iface);
    },
  };
}
