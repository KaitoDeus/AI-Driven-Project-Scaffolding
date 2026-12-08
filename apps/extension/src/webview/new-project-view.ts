// Màn M1 (Dự án mới, UC-04) theo mockup docs/mockups/extension/M1.png. Chỉ import kiểu để webview không phải gộp zod.
import type { LlmAgent, ModelPreset, NewProjectState } from '@aipso/contracts';
import { avatar } from './art.js';
import { renderSkillPicker } from './skill-art.js';
import { AGENT_NAME, esc } from './team-view.js';

export interface NewProjectDraft {
  name: string;
  description: string;
  sourceKind: 'docs' | 'knowledge';
  system: string;
  uiStyle: 'ban-hang' | 'doanh-nghiep' | 'am-cung' | 'toi-gian';
  autoUi: boolean;
  runMode: 'auto' | 'review';
  /** Mức hỏi của Spec (S2-26). */
  askLevel: 'basic' | 'advanced';
  budgetTokens: string;
  budgetMinutes: string;
  workers: string;
  buildAfterScaffold: boolean;
  /** Skill muốn thêm cho khung (mỗi dòng một ý), AIPSO tìm trên skills.sh. */
  skillWishes: string;
  /** Agent tick thêm (mặc định bật cả ba). */
  agents: { accept: boolean; critic: boolean; ux: boolean };
  preset: ModelPreset;
  models: Record<LlmAgent, string>;
}

export const SAMPLE = {
  name: 'Quán Cà Phê Online',
  description: 'Website cho quán cà phê: khách xem menu, đặt món mang đi và hẹn giờ lấy, thanh toán tại quầy; nhân viên nhận đơn; chủ quán xem doanh thu theo ngày.',
};

/** Loại hệ thống của bộ tri thức (nội dung bộ tri thức làm ở M10). */
export const KNOWLEDGE_SYSTEMS = ['Bán hàng', 'Bán hàng đồ uống', 'Đặt lịch', 'Quản lý'];

const PRESETS: [ModelPreset, string, string][] = [
  ['saving', 'Tiết kiệm', 'Haiku cho phân tích, Sonnet để build'],
  ['balanced', 'Cân bằng', 'Sonnet, Opus cho Kiến trúc và Phản biện'],
  ['strongest', 'Mạnh nhất', 'Opus cho thiết kế và build'],
];
const GEMINI_PRESETS: [ModelPreset, string, string][] = [
  ['saving', 'Tiết kiệm', 'Flash-Lite (500 lượt/ngày), 3.8 Flash phản biện, kiến trúc'],
  ['balanced', 'Cân bằng', '3.8 Flash, 4 Hydrogen cho Phản biện, Kiến trúc'],
  ['strongest', 'Mạnh nhất', '3.8 Flash phân tích, 4 Hydrogen cho thiết kế, build'],
];
const ANTIGRAVITY_PRESETS: [ModelPreset, string, string][] = [
  ['saving', 'Tiết kiệm', '4 Hydrogen cho mọi Agent (chạy mọi gói Antigravity)'],
  ['balanced', 'Cân bằng', '4 Hydrogen, 4 Neon cho Phản biện, Kiến trúc'],
  ['strongest', 'Mạnh nhất', '4 Carbon, 4 Neon cho thiết kế, Kiến trúc, build'],
];
/**
 * Phong cách giao diện: tên, một dòng mô tả (màu nhấn · phông · bo góc) theo preset thật của khung
 * (packages/core/src/render/design.ts). Màu xem trước nằm ở style.css (.pv-<id>): CSP chặn style viết trong thẻ.
 */
const STYLES: [NewProjectDraft['uiStyle'], string, string][] = [
  ['ban-hang', 'Bán hàng', 'Cam nổi bật · Inter · bo 8'],
  ['doanh-nghiep', 'Doanh nghiệp', 'Xanh dương · Inter · bo 6'],
  ['am-cung', 'Ấm cúng', 'Hồng ấm · Nunito · bo tròn'],
  ['toi-gian', 'Tối giản', 'Nền tối, xanh ngọc · Inter'],
];

/** Khung xem thu nhỏ của website: thanh đầu trang, tiêu đề, 2 dòng chữ, thẻ và nút chính theo màu preset. */
const preview = (id: string) =>
  `<span class="pv pv-${id}" aria-hidden="true"><span class="pv-bar"><i></i><i></i><i></i></span><span class="pv-body"><span class="pv-h"></span><span class="pv-l"></span><span class="pv-l s"></span><span class="pv-row"><span class="pv-card"></span><span class="pv-card"></span></span><span class="pv-btn"></span></span></span>`;

/** Ý skill trong bản nháp (mỗi dòng một ý). */
export const wishList = (d: NewProjectDraft) => d.skillWishes.split('\n').map((l) => l.trim()).filter(Boolean);
type Optional = 'accept' | 'critic' | 'ux';
/** Thẻ Agent ở M1, xếp theo bước như M3. opt = Agent tắt được; còn lại luôn chạy (Agent tổng, Scaffold, Validator chạy bằng code nên không liệt kê). */
const GROUPS: [string, [LlmAgent, string, Optional?][]][] = [
  ['Phân tích', [
    ['extract', 'đọc SRS, PRD, user stories (khi có tài liệu)'],
    ['spec', 'đề xuất chức năng, hỏi chỗ còn thiếu, viết requirements'],
    ['domain', 'vai trò, dữ liệu, quy tắc, trạng thái'],
    ['accept', 'kịch bản Given/When/Then, luồng màn hình', 'accept'],
    ['critic', 'AI bắt lỗi nặng, sửa 1 vòng; kiểm kiến trúc với lộ trình', 'critic'],
  ]],
  ['Thiết kế', [
    ['arch', 'chọn mẫu kiến trúc theo quy mô, ADR'],
    ['design', 'thiết kế từng module theo kiểu bài toán'],
    ['ux', 'vẽ mockup, bạn duyệt giao diện ở M11', 'ux'],
  ]],
  ['Dựng và build', [
    ['fix', 'sửa khung khi G3 chưa đạt'],
    ['build', 'build đủ chức năng khi bạn bấm'],
  ]],
];
export function emptyDraft(s: NewProjectState): NewProjectDraft {
  return {
    name: '', description: '', sourceKind: 'knowledge', system: KNOWLEDGE_SYSTEMS[0]!, uiStyle: 'am-cung', autoUi: false, runMode: 'auto', askLevel: 'basic',
    budgetTokens: '', budgetMinutes: '', workers: '3', buildAfterScaffold: false, skillWishes: '', agents: { accept: true, critic: true, ux: true }, preset: s.preset, models: { ...s.models },
  };
}

const checked = (b: boolean) => (b ? ' checked' : '');
function field(s: NewProjectState, key: string): { attrs: string; msg: string } {
  const err = s.errors[key];
  return err
    ? { attrs: ` aria-invalid="true" aria-describedby="err-${key.replace('.', '-')}"`, msg: `<span class="field-error" id="err-${key.replace('.', '-')}">${esc(err)}</span>` }
    : { attrs: '', msg: '' };
}

export function renderNewProject(s: NewProjectState, d: NewProjectDraft): string {
  const name = field(s, 'name');
  const desc = field(s, 'description');
  const dir = field(s, 'dir');
  const docsErr = field(s, 'docs');
  const tb = field(s, 'budgetTokens');
  const tm = field(s, 'budgetMinutes');
  const wish = field(s, 'skillWishes');
  const warn = [
    s.envMissing.length ? `<p class="note" role="status">Máy còn thiếu: ${s.envMissing.map(esc).join(', ')}. Vẫn tạo dự án được; AIPSO nhắc trước bước dựng khung. <button type="button" class="link" data-screen="M9">Mở Kiểm tra môi trường</button></p>` : '',
    s.limitOver ? '<p class="note bad" role="alert">Đã hết hạn mức tháng: vẫn tạo dự án được nhưng chưa cho chạy đội Agent. Xem Usage &amp; hạn mức.</p>' : '',
    s.dirHasProject ? '<p class="note" role="status">Thư mục này đã có dự án AIPSO. Bấm "Đề xuất chức năng" sẽ mở dự án đó thay vì tạo mới.</p>' : '',
  ].join('');
  const docsList = s.docs.length ? `<ul class="files">${s.docs.map((p) => `<li>${esc(p.split(/[\\/]/).pop() ?? p)}</li>`).join('')}</ul><button type="button" class="link" data-action="m1.clearDocs">Bỏ chọn</button>` : '';
  const presetList = s.aiMode === 'antigravity' ? ANTIGRAVITY_PRESETS : s.aiMode === 'gemini' ? GEMINI_PRESETS : PRESETS;
  const presets = presetList.map(([id, label, hint]) => `<label class="option${d.preset === id ? ' on' : ''}"><input type="radio" name="preset" value="${id}"${checked(d.preset === id)}><b>${label}</b><span class="muted">${hint}</span></label>`).join('');
  const claudeIds = s.modelIds.filter((m) => !m.startsWith('gemini-'));
  const geminiIds = s.modelIds.filter((m) => m.startsWith('gemini-'));
  const card = ([a, what, opt]: [LlmAgent, string, Optional?]) => {
    const f = field(s, `models.${a}`);
    const optHtml = (ids: string[]) => ids.map((m) => `<option value="${esc(m)}"${d.models[a] === m ? ' selected' : ''}>${esc(m)}</option>`).join('');
    const opts = claudeIds.length && geminiIds.length
      ? `<optgroup label="Claude">${optHtml(claudeIds)}</optgroup><optgroup label="Google Gemini">${optHtml(geminiIds)}</optgroup>`
      : optHtml(s.modelIds);
    const unknown = s.modelIds.includes(d.models[a]) ? '' : `<option value="${esc(d.models[a])}" selected>${esc(d.models[a])}</option>`;
    const nm = AGENT_NAME[a] ?? a;
    const on = opt ? d.agents[opt] : true;
    const state = opt
      ? `<label class="ac-toggle"><input type="checkbox" role="switch" name="agent.${opt}" aria-label="Bật Agent ${esc(nm)}"${checked(on)}><span class="small">${on ? 'Đang bật' : 'Đang tắt'}</span></label>`
      : '<span class="chip ok small">Luôn chạy</span>';
    return `<li class="agent-card${on ? '' : ' off'}" data-agent="${a}">${avatar(a, 28, on ? '' : 'off')}<div class="ac-body"><div class="ac-head"><b>${esc(nm)}</b>${state}</div><p class="muted small">${esc(what)}</p>
<label class="ac-model"><span class="sr-only">Model cho ${esc(nm)}</span><select name="model.${a}"${f.attrs}>${unknown}${opts}</select></label>${f.msg}</div></li>`;
  };
  const team = GROUPS.map(([g, list]) => `<div class="ac-group"><h3>${g}</h3><ul class="agent-cards">${list.map(card).join('')}</ul></div>`).join('');
  const styles = STYLES.map(([id, label, hint]) => `<label class="style-card${d.uiStyle === id ? ' on' : ''}">${preview(id)}<span class="st-name"><input type="radio" name="uiStyle" value="${id}"${checked(d.uiStyle === id)}> <b>${label}</b></span><span class="muted small">${hint}</span></label>`).join('');
  // Loại hệ thống từ Bộ tri thức (có sẵn + của tôi, M10); extension chưa gửi thì dùng danh sách mặc định.
  const list = s.systems?.length ? s.systems : KNOWLEDGE_SYSTEMS.map((name) => ({ name, features: 0, mine: false }));
  const opt = (x: { name: string; features: number }) => `<option value="${esc(x.name)}"${d.system === x.name ? ' selected' : ''}>${esc(x.name)}${x.features ? ` (${x.features} chức năng)` : ''}</option>`;
  const mineList = list.filter((x) => x.mine);
  const systems = `<optgroup label="Có sẵn">${list.filter((x) => !x.mine).map(opt).join('')}</optgroup>${mineList.length ? `<optgroup label="Của tôi">${mineList.map(opt).join('')}</optgroup>` : ''}`;

  return `<form class="m1" data-form="m1" novalidate>
<p class="lead">Nhập đề tài, đội Agent phân tích yêu cầu, thiết kế kiến trúc và dựng khung project chạy được theo best practice.</p>
${warn}
<div class="m1-grid"><div class="m1-main">
<div class="row2"><label>Tên đề tài<input name="name" value="${esc(d.name)}" minlength="2" maxlength="80" required${name.attrs}>${name.msg}</label>
<div class="label">Thư mục dự án<div class="picker"><code${dir.attrs}>${esc(s.dir ?? 'Chưa chọn')}</code><button type="button" data-action="m1.pickDir">Chọn…</button></div>${dir.msg}</div></div>
<fieldset><legend>Bắt đầu từ</legend><div class="row2">
<label class="option${d.sourceKind === 'docs' ? ' on' : ''}"><input type="radio" name="sourceKind" value="docs"${checked(d.sourceKind === 'docs')}><b>Tài liệu yêu cầu</b><span class="muted">SRS, PRD, user stories (Word, PDF, Markdown)</span>
<button type="button" data-action="m1.pickDocs">Chọn tài liệu…</button>${docsList}${docsErr.msg}</label>
<label class="option${d.sourceKind === 'knowledge' ? ' on' : ''}"><input type="radio" name="sourceKind" value="knowledge"${checked(d.sourceKind === 'knowledge')}><b>Bộ tri thức</b><span class="muted">Loại hệ thống</span><select name="system">${systems}</select><button type="button" class="link" data-screen="M10">Quản lý bộ tri thức</button></label>
</div></fieldset>
<label>Mô tả ngắn <button type="button" class="link right" data-action="m1.sample">Dùng đề mẫu</button><textarea name="description" rows="3" minlength="10" maxlength="4000" required${desc.attrs}>${esc(d.description)}</textarea>${desc.msg}</label>
<p class="muted">Không cần liệt kê chức năng. Đội Agent phân tích sẽ hỏi thêm chỗ còn thiếu và đề xuất chức năng, bạn sửa ở bước sau.</p>
${renderSkillPicker(wishList(d), wish.msg)}
<fieldset class="team-cards"><legend>Đội Agent và model AI${s.aiMode === 'antigravity' ? ' · Antigravity' : s.aiMode === 'gemini' ? ' · Google Gemini' : ''}</legend><p class="muted">Gói nhanh chỉ để điền sẵn model; đổi từng Agent trong thẻ. Lưu vào Settings của workspace khi tạo dự án. Tắt bớt Agent tùy chọn thì nhanh và ít token hơn; khung vẫn chạy được.</p>
<div class="row3">${presets}</div>${team}</fieldset>
<fieldset><legend>Phong cách giao diện của website</legend><label class="inline"><input type="checkbox" name="autoUi"${checked(d.autoUi)}> Tự dùng giao diện đề xuất (không dừng để duyệt)</label><div class="row4">${styles}</div></fieldset>
</div>
<aside class="card"><h2>Lần chạy này</h2>
<fieldset><legend>Cách chạy</legend>
<label class="option${d.runMode === 'auto' ? ' on' : ''}"><input type="radio" name="runMode" value="auto"${checked(d.runMode === 'auto')}><b>Agent tự quyết</b><span class="muted">Chạy một mạch, không hỏi bạn. Lỗi thì tự làm lại đến khi đạt.</span></label>
<label class="option${d.runMode === 'review' ? ' on' : ''}"><input type="radio" name="runMode" value="review"${checked(d.runMode === 'review')}><b>Có điểm duyệt</b><span class="muted">Dừng cho bạn chọn mẫu kiến trúc và quyết định khi cần.</span></label></fieldset>
<fieldset><legend>Mức hỏi</legend>
<label class="option${d.askLevel === 'basic' ? ' on' : ''}"><input type="radio" name="askLevel" value="basic"${checked(d.askLevel === 'basic')}><b>Cơ bản</b><span class="muted">Tối đa 5 câu, đúng phạm vi tài liệu. Nhanh, ít token.</span></label>
<label class="option${d.askLevel === 'advanced' ? ' on' : ''}"><input type="radio" name="askLevel" value="advanced"${checked(d.askLevel === 'advanced')}><b>Nâng cao</b><span class="muted">Hỏi theo 10 khía cạnh để ra web hoàn chỉnh, tối đa 3 vòng. Lâu hơn, nhiều token hơn.</span></label></fieldset>
<label>Ngân sách token<input name="budgetTokens" value="${esc(d.budgetTokens)}" inputmode="numeric" placeholder="Không giới hạn"${tb.attrs}>${tb.msg}</label>
<label>Thời gian tối đa (phút)<input name="budgetMinutes" value="${esc(d.budgetMinutes)}" inputmode="numeric" placeholder="Không giới hạn"${tm.attrs}>${tm.msg}</label>
<p class="muted">Để trống = không giới hạn. Chạm ngân sách thì tạm dừng, chạy tiếp được.</p>
<label>Worker build song song<input type="number" name="workers" min="1" max="6" value="${esc(d.workers)}"></label>
<label class="inline"><input type="checkbox" name="buildAfterScaffold"${checked(d.buildAfterScaffold)}> Xong khung thì build luôn đủ chức năng</label>
<p class="muted">Tắt: dừng ở khung project chạy được, bấm "Build đủ chức năng" sau.</p>
<button type="button" class="primary big" data-action="m1.create">Đề xuất chức năng</button>
</aside></div></form>`;
}
