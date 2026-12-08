// Màn M12 Cài đặt theo mockup-v2 (đã duyệt 06/12/2026): 8 tab, tab "AI và model" có bảng model từng Agent.
// Mọi thay đổi ghi Settings aipso.* phạm vi người dùng ngay khi đổi (không có nút Lưu chung). Chỉ import kiểu.
import type { AiStatus, LlmAgent, SettingsView } from '@aipso/contracts';
import { avatar, icon } from './art.js';
import { box } from './frame.js';
import { esc } from './team-view.js';
import { limitsForm } from './usage-view.js';

export type SettingsTab = 'ai' | 'team' | 'build' | 'github' | 'limits' | 'env' | 'ui' | 'advanced';
export type EnvLine = { label: string; status: 'ok' | 'missing' | 'warn' | 'optional' };

const TABS: [SettingsTab, string][] = [
  ['ai', 'AI và model'], ['team', 'Đội Agent'], ['build', 'Build và worker'], ['github', 'GitHub'],
  ['limits', 'Hạn mức'], ['env', 'Môi trường'], ['ui', 'Giao diện, ngôn ngữ'], ['advanced', 'Nâng cao'],
];

/** Agent dùng AI theo nhóm bước (mỗi Agent một Settings aipso.models.<agent>). */
const GROUPS: [string, [LlmAgent, string, string][]][] = [
  ['Phân tích yêu cầu', [
    ['extract', 'Trích xuất', 'Đọc SRS, PRD, user stories'],
    ['spec', 'Spec', 'Hỏi lại, viết requirements'],
    ['domain', 'Mô hình nghiệp vụ', 'Vai trò, dữ liệu, quy tắc'],
    ['accept', 'Tiêu chí chấp nhận', 'GWT, luồng màn hình'],
    ['critic', 'Phản biện', 'Chấm ISO 29148, tìm lỗ hổng'],
  ]],
  ['Kiến trúc và giao diện', [
    ['arch', 'Kiến trúc', 'Chọn mẫu kiến trúc, viết ADR'],
    ['design', 'Thiết kế module', 'Bảng, API, trang của từng module'],
    ['ux', 'UX/UI', 'Vẽ mockup, chọn phong cách'],
  ]],
  ['Dựng khung và build', [
    ['fix', 'Sửa khung', 'Sửa khung khi G3 chưa đạt'],
    ['build', 'Build', 'Viết code theo từng module'],
  ]],
];
/** Agent chạy bằng code, không dùng model. */
const CODE_AGENTS: [string, string, string][] = [
  ['orchestrator', 'Agent tổng', 'Điều phối, cổng kiểm, kiểm diff, ghép nhánh'],
  ['scaffold', 'Scaffold', 'Sinh khung tất định từ thiết kế'],
  ['validator', 'Validator', 'Kiểm gói sinh ra'],
];

const PRESETS: ['saving' | 'balanced' | 'strongest', string, string][] = [
  ['saving', 'Tiết kiệm', 'Haiku phân tích, Sonnet còn lại'],
  ['balanced', 'Cân bằng', 'Opus cho Phản biện, Kiến trúc'],
  ['strongest', 'Mạnh nhất', 'Opus cho thiết kế, UX, build'],
];
const GEMINI_PRESETS: ['saving' | 'balanced' | 'strongest', string, string][] = [
  ['saving', 'Tiết kiệm', 'Flash-Lite (500 lượt/ngày), 3.8 Flash phản biện, kiến trúc'],
  ['balanced', 'Cân bằng', '3.8 Flash, 4 Hydrogen cho Phản biện, Kiến trúc'],
  ['strongest', 'Mạnh nhất', '3.8 Flash phân tích, 4 Hydrogen cho thiết kế, build'],
];
const ANTIGRAVITY_PRESETS: ['saving' | 'balanced' | 'strongest', string, string][] = [
  ['saving', 'Tiết kiệm', '4 Hydrogen cho mọi Agent (chạy mọi gói Antigravity)'],
  ['balanced', 'Cân bằng', '4 Hydrogen, 4 Neon cho Phản biện, Kiến trúc'],
  ['strongest', 'Mạnh nhất', '4 Carbon, 4 Neon cho thiết kế, Kiến trúc, build'],
];

const short = (label: string) => label.replace(/^(Claude|Gemini) /, '');
const price = (n: number) => String(n).replace('.', ',');
const STATUS: Record<EnvLine['status'], [string, string]> = { ok: ['pos', 'Đạt'], missing: ['neg', 'Thiếu'], warn: ['warn', 'Cần xử lý'], optional: ['', 'Không bắt buộc'] };
const LEVEL: Record<AiStatus['agents'][number]['level'], [string, string]> = { ok: ['pos', 'Đạt'], warning: ['warn', 'Lưu ý'], error: ['neg', 'Lỗi'] };

const toggle = (key: string, on: boolean, label: string) =>
  `<button type="button" class="switch${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-set-bool="${key}" aria-label="${esc(label)}"></button>`;
const always = `<span class="chip lock-c">${icon('lock')}Luôn bật</span>`;
const opt = (title: string, hint: string, control: string) => `<div class="row-opt"><span><b>${title}</b><span class="small muted">${hint}</span></span>${control}</div>`;

function modelTable(ai: AiStatus, v: SettingsView): string {
  const byAgent = new Map(ai.agents.map((a) => [a.agent, a]));
  const activePresets = v.presetsByMode?.[ai.mode] ?? v.presets;
  const isGemini = (m: SettingsView['models'][number]) => (m.provider ?? (m.id.startsWith('gemini-') ? 'gemini' : 'anthropic')) === 'gemini';
  const claudeModels = v.models.filter((m) => !isGemini(m));
  const geminiModels = v.models.filter((m) => isGemini(m));
  const optList = (list: SettingsView['models'], model: string) =>
    list.map((m) => `<option value="${esc(m.id)}"${m.id === model ? ' selected' : ''}>${esc(short(m.label))}</option>`).join('');
  const rows = GROUPS.map(([g, list]) => `<tr class="grp"><td colspan="5">${g}</td></tr>${list.map(([agent, name, does]) => {
    const a = byAgent.get(agent);
    const model = a?.model ?? activePresets[ai.preset][agent] ?? '';
    const known = v.models.find((m) => m.id === model);
    const catalog = claudeModels.length && geminiModels.length
      ? `<optgroup label="Claude">${optList(claudeModels, model)}</optgroup><optgroup label="Google Gemini">${optList(geminiModels, model)}</optgroup>`
      : optList(v.models, model);
    const options = `${known ? '' : `<option value="${esc(model)}" selected>${esc(model)} (không có trong bảng)</option>`}${catalog}`;
    const own = a?.source === 'settings';
    const src = own
      ? `<span class="src"><span class="chip blue">Tự đặt</span><button type="button" class="ic xs" data-reset-agent="${agent}" title="Về theo gói" aria-label="${name}: về model theo gói">${icon('reset')}</button></span>`
      : '<span class="chip">Theo gói</span>';
    const [cls, text] = LEVEL[a?.level ?? 'ok'];
    const check = `<span class="chip ${cls}"${a?.message ? ` title="${esc(a.message)}"` : ''}>${cls === 'pos' ? icon('check') : ''}${text}</span>`;
    return `<tr><td><div class="who2">${avatar(agent, 28)}<div><div><b>${name}</b> <span class="small muted">@${agent}</span></div><div class="small muted ell">${does}</div></div></div></td>
<td><label class="sr-only" for="m-${agent}">Model của ${name}</label><select class="model" id="m-${agent}" data-agent="${agent}">${options}</select></td>
<td>${src}</td><td class="num small">${known ? `${price(known.usdInPerM)} / ${price(known.usdOutPerM)}` : '—'}</td><td>${check}</td></tr>`;
  }).join('')}`).join('');
  const anyOwn = ai.agents.some((a) => a.source === 'settings');
  return box('Model từng Agent', 'users', `<div class="table-wrap"><table class="mt models-t"><colgroup><col><col class="c-model"><col class="c-src"><col class="c-price"><col class="c-check"></colgroup><thead><tr><th scope="col">Agent</th><th scope="col">Model</th><th scope="col">Nguồn</th><th scope="col" class="num">Giá</th><th scope="col">Kiểm</th></tr></thead><tbody>${rows}</tbody></table></div>`, {
    body: 'flush',
    right: `<span class="small muted">giá USD / 1 triệu token (vào / ra)</span><button type="button" class="sm" data-set="models.reset"${anyOwn ? '' : ' disabled title="Mọi Agent đang theo gói"'}>${icon('reset')}Đặt lại theo gói</button>`,
    foot: `${icon('alert')}Phản biện nên khác model với Spec để không tự chấm bài của mình.`,
  });
}

function probeLine(p: AiStatus['probe']): string {
  if (!p) return '<span class="small muted">Chưa thử kết nối</span>';
  if (p.state === 'running') return `<span class="small muted" role="status">Đang thử bằng ${esc(p.model)}…</span>`;
  if (p.state === 'ok') return `<span class="chip pos" role="status">${icon('check')}Kết nối được · ${(p.durationMs / 1000).toFixed(1).replace('.', ',')} giây</span>`;
  return `<span class="chip neg" role="alert" title="${esc(p.message)}">Chưa kết nối được</span>`;
}

function aiTab(ai: AiStatus, v: SettingsView): string {
  const radio = (name: string, value: string, on: boolean, title: string, hint: string, extra = '') =>
    `<label class="rc"><input type="radio" name="${name}" value="${value}"${on ? ' checked' : ''}><span><b>${title}</b><span class="small muted">${hint}</span></span>${extra}</label>`;
  const activePresets = v.presetsByMode?.[ai.mode] ?? v.presets;
  const highTier = (p: 'saving' | 'balanced' | 'strongest') => Object.values(activePresets[p]).filter((m) => (v.models.find((x) => x.id === m)?.tier ?? 0) >= 3).length;
  const presetList = ai.mode === 'antigravity' ? ANTIGRAVITY_PRESETS : ai.mode === 'gemini' ? GEMINI_PRESETS : PRESETS;
  const highName = ai.mode === 'gemini' || ai.mode === 'antigravity' ? 'Gemini 4' : 'Opus';
  const errors = ai.errors.length ? `<p class="error" role="alert">Đội Agent chưa chạy được: ${ai.errors.map(esc).join(' ')}</p>` : '';
  const running = ai.probe?.state === 'running';
  const side = `<div class="stackv">
${box('Nguồn AI', 'zap', `${radio('ai.mode', 'subscription', ai.mode === 'subscription', 'Gói Claude trên máy', 'Claude Code đã đăng nhập · không cần key')}
${radio('ai.mode', 'apiKey', ai.mode === 'apiKey', 'API key Anthropic', ai.apiKeySet ? 'Đã lưu trong SecretStorage' : 'Chưa có key · lưu trong SecretStorage', `<button type="button" class="sm" data-action="ai.setKey" data-provider="anthropic">${icon('key')}${ai.apiKeySet ? 'Đổi key' : 'Đặt key'}</button>`)}
${radio('ai.mode', 'gemini', ai.mode === 'gemini', 'Google Gemini (API key)', ai.geminiKeySet ? 'Đã lưu trong SecretStorage · không cần Claude Code CLI' : 'Chưa có key · lưu trong SecretStorage', `<button type="button" class="sm" data-action="ai.setKey" data-provider="gemini">${icon('key')}${ai.geminiKeySet ? 'Đổi key' : 'Đặt key'}</button>`)}
${radio('ai.mode', 'antigravity', ai.mode === 'antigravity', 'Antigravity trên máy (agy CLI / Editor)', 'Dùng Gemini tích hợp trong Antigravity · không cần key')}
<div class="inline gap8"><button type="button" class="sm" data-action="ai.probe"${running ? ' disabled' : ''}>${icon('play')}Thử kết nối</button>${probeLine(ai.probe)}</div>`, { body: 'stack' })}
${box('Gói nhanh', 'layers', `${presetList.map(([id, t, d]) => `<label class="rc preset"><input type="radio" name="models.preset" value="${id}"${ai.preset === id ? ' checked' : ''}><span><span class="rt"><b>${t}</b><span class="small muted num">${highTier(id)} Agent dùng ${highName}</span></span><span class="small muted">${d}</span></span></label>`).join('')}
<p class="small muted">Đổi gói thì các Agent "Theo gói" đổi theo, Agent "Tự đặt" giữ nguyên.</p>`, { body: 'stack' })}
${box('Không dùng model', 'cpu', `<div class="nomodel"><span class="stack">${CODE_AGENTS.map(([a]) => avatar(a, 24)).join('')}</span><span class="small">Agent tổng, Scaffold, Validator chạy bằng code, không tốn token.</span></div>`)}
</div>`;
  return `${errors}<div class="grid-side">${modelTable(ai, v)}${side}</div>`;
}

function teamTab(ai: AiStatus | null): string {
  const model = (a: string) => ai?.agents.find((x) => x.agent === a)?.model;
  const rows = [...GROUPS.flatMap(([, l]) => l), ...CODE_AGENTS]
    .map(([a, n, d]) => `<tr><td><div class="who2">${avatar(a, 24)}<b>${n}</b> <span class="small muted">@${a === 'orchestrator' ? 'lead' : a}</span></div></td><td class="small">${d}</td><td>${model(a) ? `<code>${esc(model(a)!)}</code>` : '<span class="chip">code</span>'}</td></tr>`)
    .join('');
  return `<div class="grid-side">${box('Đội Agent', 'users', `<div class="table-wrap"><table class="mt"><thead><tr><th scope="col">Agent</th><th scope="col">Việc</th><th scope="col">Model</th></tr></thead><tbody>${rows}</tbody></table></div>`, { body: 'flush', right: '<button type="button" class="sm" data-stab="ai">Đổi model</button>' })}
<div class="stackv">${box('Theo dõi đội', 'chart', '<p class="small">Tiến độ, token, việc vừa xong của từng Agent ở màn Đội Agent.</p><button type="button" data-screen="M3">' + icon('users') + 'Mở Đội Agent</button>')}
${box('Bật/tắt theo dự án', 'sliders', '<p class="small">Tiêu chí chấp nhận, Phản biện và UX/UI bật hay tắt theo từng dự án, chọn ở Dự án mới. Test Agent đang tạm tắt cho extension.</p>')}</div></div>`;
}

function buildTab(v: SettingsView): string {
  const stepper = `<span class="stepper2" role="group" aria-label="Số worker"><button type="button" data-step="workers" data-d="-1" aria-label="Bớt worker"${v.workers <= 1 ? ' disabled' : ''}>−</button><b aria-live="polite">${v.workers}</b><button type="button" data-step="workers" data-d="1" aria-label="Thêm worker"${v.workers >= 6 ? ' disabled' : ''}>+</button></span>`;
  return `<div class="grid-side">${box('Build và worker', 'rocket', `${opt('Worker song song mặc định', 'Số Build Agent chạy cùng lúc khi chọn Song song (worktree); dự án mới lấy số này', stepper)}
${opt('Cách build', 'Chọn Lần lượt hoặc Song song ở khối Build đủ chức năng (Tổng quan dự án)', '<button type="button" class="sm" data-screen="M4">Mở Tổng quan</button>')}
${opt('Commit sau mỗi phần', 'Agent tổng commit khi phần đạt G4, trượt thì hoàn tác', always)}`, { body: 'tight' })}
${box('Cổng kiểm', 'shield', '<p class="small">G3 chạy install, lint, typecheck, build, test, health; G4 chạy sau mỗi phần build. Sửa tối đa 2 vòng rồi dừng báo bạn.</p>')}</div>`;
}

function githubTab(v: SettingsView): string {
  return `<div class="grid-side">${box('Quy tắc kho', 'branch', `${opt('Repo riêng tư', 'Repo AIPSO tạo ra luôn là private', always)}
${opt('Quét bí mật trước khi đẩy', 'Có phát hiện thì dừng, không đẩy', always)}
${opt('Tên repo', 'Mặc định <code>&lt;slug&gt;-aipso</code>; đổi tên, topics, nhánh chính ở GitHub của từng dự án (trước lần đẩy đầu)', '<button type="button" class="sm" data-screen="M5">Mở GitHub</button>')}`, { body: 'tight' })}
${box('Tài khoản', 'key', `<p class="small"><i class="dot ${v.githubSignedIn ? 'pos' : 'warn'}"></i> ${v.githubSignedIn ? 'Đã đăng nhập GitHub trong editor' : 'Chưa đăng nhập GitHub; bấm Đẩy lên GitHub sẽ hỏi đăng nhập'}</p><p class="small muted">Dùng đăng nhập có sẵn của VS Code, không cần PAT.</p>`)}</div>`;
}

function envTab(env: EnvLine[] | null): string {
  const body = env
    ? `${env.map((c) => { const [cls, t] = STATUS[c.status]; return `<div class="kv small"><span>${esc(c.label)}</span><span class="chip ${cls}">${t}</span></div>`; }).join('')}`
    : '<p class="small muted">Chưa kiểm môi trường trong phiên này.</p>';
  return `<div class="grid-side">${box('Môi trường', 'shield', body, { body: 'tight', right: `<button type="button" class="sm" data-action="env.recheck">${icon('refresh')}Kiểm tra</button><button type="button" class="sm" data-screen="M9">Chi tiết</button>` })}
${box('Hỗ trợ', 'monitor', '<p class="small">Windows 10/11, VS Code hoặc Antigravity 1.107 trở lên. Thiếu Claude Code, Git, Node thì màn Kiểm tra môi trường có nút "Cài giúp tôi"; Docker chỉ kiểm và báo.</p>')}</div>`;
}

function uiTab(): string {
  return `<div class="grid-side">${box('Giao diện', 'eye', `${opt('Màu', 'Theo theme của editor (sáng, tối, tương phản cao)', '<span class="chip">Theo editor</span>')}
${opt('Ngôn ngữ', 'Giao diện và tài liệu sinh ra bằng tiếng Việt; tên kỹ thuật giữ tiếng Anh', '<span class="chip">Tiếng Việt</span>')}`, { body: 'tight' })}
${box('Phím tắt', 'help', '<p class="small">Mọi nút dùng được bằng Tab và Enter. Lệnh AIPSO có trong Command Palette (Ctrl+Shift+P, gõ "AIPSO").</p>')}</div>`;
}

function advancedTab(v: SettingsView): string {
  const num = (key: string, label: string, value: number, min: number, max: number, unit: string) =>
    `<label class="field2"><span>${label}</span><span class="inline gap8"><input type="number" data-set-num="${key}" min="${min}" max="${max}" step="1" value="${value}"><span class="small muted">${unit}</span></span></label>`;
  return `<div class="grid-side">${box('Sao lưu .aipso/', 'files', `<p class="small muted">Bản sao mỗi lần chạy nằm trong globalStorage của editor, không trong dự án. Đổi số rồi rời ô là lưu.</p>
${num('backup.maxRuns', 'Giữ bản sao cho', v.backup.maxRuns, 1, 200, 'lần chạy')}
${num('backup.maxMB', 'Dung lượng tối đa', v.backup.maxMB, 50, 10000, 'MB')}`)}
${box('Cập nhật', 'refresh', opt('Tự kiểm bản AIPSO mới', 'Khi mở editor, đọc GitHub Releases (cần đăng nhập GitHub)', toggle('update.check', v.updateCheck, 'Tự kiểm bản AIPSO mới')), { body: 'tight' })}</div>`;
}

export function renderSettings(ai: AiStatus | null, v: SettingsView | null, tab: SettingsTab, env: EnvLine[] | null): string {
  const head = `<div class="hd"><div><h1>Cài đặt</h1><p class="sub">Áp dụng cho mọi dự án trên máy này. Đổi là lưu ngay vào Settings của editor (<code>aipso.*</code>), không ghi bí mật vào dự án.</p></div>
<div class="acts"><button type="button" data-set-act="openJson">${icon('file')}Mở settings.json</button></div></div>`;
  const tabs = `<nav class="ptabs" aria-label="Nhóm cài đặt">${TABS.map(([id, t]) => `<button type="button" data-stab="${id}"${id === tab ? ' class="on" aria-current="page"' : ''}>${t}</button>`).join('')}</nav>`;
  if (!v || (tab === 'ai' && !ai)) return `<section class="settings">${head}${tabs}<p class="muted" role="status">Đang đọc cài đặt…</p></section>`;
  const body =
    tab === 'ai' ? aiTab(ai!, v)
      : tab === 'team' ? teamTab(ai)
        : tab === 'build' ? buildTab(v)
          : tab === 'github' ? githubTab(v)
            : tab === 'limits' ? `<div class="grid-side">${limitsForm(v.limits)}${box('Xem số đã dùng', 'gauge', '<p class="small">Token theo ngày, theo model, theo Agent ở màn Usage &amp; hạn mức.</p><button type="button" data-screen="M7">' + icon('gauge') + 'Mở Usage</button>')}</div>`
              : tab === 'env' ? envTab(env)
                : tab === 'ui' ? uiTab()
                  : advancedTab(v);
  return `<section class="settings">${head}${tabs}${body}</section>`;
}
