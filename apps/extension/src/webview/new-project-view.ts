// Màn M1 (Dự án mới, UC-04) theo mockup docs/mockups/extension/M1.png. Chỉ import kiểu để webview không phải gộp zod.
import type { LlmAgent, ModelPreset, NewProjectState } from '@aipso/contracts';
import { AGENT_NAME, esc } from './team-view.js';

export interface NewProjectDraft {
  name: string;
  description: string;
  sourceKind: 'docs' | 'knowledge';
  system: string;
  uiStyle: 'ban-hang' | 'doanh-nghiep' | 'am-cung' | 'toi-gian';
  autoUi: boolean;
  runMode: 'auto' | 'review';
  budgetTokens: string;
  budgetMinutes: string;
  workers: string;
  buildAfterScaffold: boolean;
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
/** Màu mẫu từng phong cách nằm ở style.css (.sw-<id>): CSP của webview chặn style viết trong thẻ. */
const STYLES: [NewProjectDraft['uiStyle'], string][] = [
  ['ban-hang', 'Bán hàng'],
  ['doanh-nghiep', 'Doanh nghiệp'],
  ['am-cung', 'Ấm cúng'],
  ['toi-gian', 'Tối giản'],
];
/** Agent luôn chạy (Agent tổng, Scaffold, Validator chạy bằng code nên không liệt kê). */
const MUST = ['Trích xuất (khi có tài liệu)', 'Spec', 'Mô hình nghiệp vụ', 'Kiến trúc'];
const OPTIONAL: ['accept' | 'critic' | 'ux', string, string][] = [
  ['accept', 'Tiêu chí chấp nhận', 'kịch bản Given/When/Then, luồng màn hình'],
  ['critic', 'Phản biện', 'AI bắt lỗi nặng, sửa 1 vòng; kiểm kiến trúc với lộ trình'],
  ['ux', 'UX/UI', 'vẽ mockup, bạn duyệt giao diện ở M11'],
];
const AGENTS: LlmAgent[] = ['extract', 'spec', 'domain', 'accept', 'critic', 'arch', 'design', 'ux', 'fix', 'build'];

export function emptyDraft(s: NewProjectState): NewProjectDraft {
  return {
    name: '', description: '', sourceKind: 'knowledge', system: KNOWLEDGE_SYSTEMS[0]!, uiStyle: 'am-cung', autoUi: false, runMode: 'auto',
    budgetTokens: '', budgetMinutes: '', workers: '3', buildAfterScaffold: false, agents: { accept: true, critic: true, ux: true }, preset: s.preset, models: { ...s.models },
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
  const models = AGENTS.map((a) => {
    const f = field(s, `models.${a}`);
    const optHtml = (ids: string[]) => ids.map((m) => `<option value="${esc(m)}"${d.models[a] === m ? ' selected' : ''}>${esc(m)}</option>`).join('');
    const opts = claudeIds.length && geminiIds.length
      ? `<optgroup label="Claude">${optHtml(claudeIds)}</optgroup><optgroup label="Google Gemini">${optHtml(geminiIds)}</optgroup>`
      : optHtml(s.modelIds);
    const unknown = s.modelIds.includes(d.models[a]) ? '' : `<option value="${esc(d.models[a])}" selected>${esc(d.models[a])}</option>`;
    return `<label class="model-row"><span>${esc(AGENT_NAME[a] ?? a)}</span><select name="model.${a}"${f.attrs}>${unknown}${opts}</select>${f.msg}</label>`;
  }).join('');
  const styles = STYLES.map(([id, label]) => `<label class="option style${d.uiStyle === id ? ' on' : ''}"><span class="swatch sw-${id}"></span><input type="radio" name="uiStyle" value="${id}"${checked(d.uiStyle === id)}> ${label}</label>`).join('');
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
<fieldset><legend>Model AI cho từng Agent${s.aiMode === 'antigravity' ? ' · Antigravity' : s.aiMode === 'gemini' ? ' · Google Gemini' : ''}</legend><p class="muted">Gói nhanh chỉ để điền sẵn; đổi từng Agent bên dưới. Lưu vào Settings của workspace khi tạo dự án.</p>
<div class="row3">${presets}</div><div class="models">${models}</div></fieldset>
<fieldset class="team-pick"><legend>Đội Agent</legend>
<p class="muted">Luôn chạy: ${MUST.map((m) => `<span class="chip ok">${esc(m)}</span>`).join(' ')}</p>
${OPTIONAL.map(([k, name, what]) => `<label class="inline agent-pick"><input type="checkbox" name="agent.${k}"${checked(d.agents[k])}><span><b>${esc(name)}</b><span class="muted"> · ${esc(what)}</span></span></label>`).join('')}
<p class="muted">Tắt bớt thì nhanh và ít token hơn; khung vẫn chạy được.</p></fieldset>
<fieldset><legend>Phong cách giao diện của website</legend><label class="inline"><input type="checkbox" name="autoUi"${checked(d.autoUi)}> Tự dùng giao diện đề xuất (không dừng để duyệt)</label><div class="row4">${styles}</div></fieldset>
</div>
<aside class="card"><h2>Lần chạy này</h2>
<fieldset><legend>Cách chạy</legend>
<label class="option${d.runMode === 'auto' ? ' on' : ''}"><input type="radio" name="runMode" value="auto"${checked(d.runMode === 'auto')}><b>Agent tự quyết</b><span class="muted">Chạy một mạch, không hỏi bạn. Lỗi thì tự làm lại đến khi đạt.</span></label>
<label class="option${d.runMode === 'review' ? ' on' : ''}"><input type="radio" name="runMode" value="review"${checked(d.runMode === 'review')}><b>Có điểm duyệt</b><span class="muted">Dừng cho bạn chọn mẫu kiến trúc và quyết định khi cần.</span></label></fieldset>
<label>Ngân sách token<input name="budgetTokens" value="${esc(d.budgetTokens)}" inputmode="numeric" placeholder="Không giới hạn"${tb.attrs}>${tb.msg}</label>
<label>Thời gian tối đa (phút)<input name="budgetMinutes" value="${esc(d.budgetMinutes)}" inputmode="numeric" placeholder="Không giới hạn"${tm.attrs}>${tm.msg}</label>
<p class="muted">Để trống = không giới hạn. Chạm ngân sách thì tạm dừng, chạy tiếp được.</p>
<label>Worker build song song<input type="number" name="workers" min="1" max="6" value="${esc(d.workers)}"></label>
<label class="inline"><input type="checkbox" name="buildAfterScaffold"${checked(d.buildAfterScaffold)}> Xong khung thì build luôn đủ chức năng</label>
<p class="muted">Tắt: dừng ở khung project chạy được, bấm "Build đủ chức năng" sau.</p>
<button type="button" class="primary big" data-action="m1.create">Đề xuất chức năng</button>
</aside></div></form>`;
}
