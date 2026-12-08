// Màn M9 Kiểm tra môi trường, cùng kiểu khung v2: kết luận, dải số đếm, danh sách thành phần (cần / trên máy / cách xử lý),
// bước chạy được với máy hiện tại, khối AI và model. Chỉ import kiểu để webview không gộp zod.
import type { AiStatus, EnvReport } from '@aipso/contracts';
import { icon } from './art.js';
import { box, kband } from './frame.js';
import { AGENT_NAME, esc } from './team-view.js';

type Check = EnvReport['checks'][number];
const STATUS: Record<Check['status'], [string, string, string]> = {
  ok: ['pos', 'Đạt', 'check'],
  missing: ['neg', 'Thiếu', 'x'],
  warn: ['warn', 'Cần xử lý', 'alert'],
  optional: ['', 'Không bắt buộc', 'help'],
};
const PRESET: Record<AiStatus['preset'], string> = { saving: 'Tiết kiệm', balanced: 'Cân bằng', strongest: 'Mạnh nhất' };
const STEPS: [string, string][] = [['analyze', 'Phân tích yêu cầu'], ['design', 'Kiến trúc và giao diện'], ['scaffold', 'Dựng khung project'], ['build', 'Build đủ chức năng']];

/** Giống canStartStep trong @aipso/contracts (test kiểm khớp): bước nào chạy được với máy hiện tại. */
export function stepReady(checks: Check[], step: string): boolean {
  const st = (id: string) => checks.find((c) => c.id === id)?.status ?? 'missing';
  const claudeOk = st('claude') === 'ok' || st('claude') === 'optional';
  if (!claudeOk || st('ai') !== 'ok') return false;
  if (step === 'analyze' || step === 'design') return true;
  if (st('docker') !== 'ok') return false;
  if (step === 'scaffold') return true;
  return st('ram') !== 'missing';
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} giây`;
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

function row(c: Check): string {
  const [tone, label, ic] = STATUS[c.status];
  const fix = c.installable && c.status === 'missing'
    ? `<button type="button" class="sm" disabled title="Chưa có: cài theo gợi ý bên dưới rồi bấm Kiểm tra lại">${icon('down')}Cài giúp tôi</button>`
    : '';
  return `<li class="env-row" data-tone="${tone}"><span class="sic ${tone}">${icon(ic)}</span><div class="env-main"><div><b>${esc(c.label)}</b> <span class="small muted">cần ${esc(c.required)}</span></div>${c.hint ? `<div class="small ${c.status === 'ok' ? 'muted' : tone}">${esc(c.hint)}</div>` : ''}${fix ? `<div class="env-fix">${fix}</div>` : ''}</div>
<span class="env-found small mono" title="${esc(c.found ?? '')}">${c.found ? esc(c.found) : '–'}</span><span class="env-chip"><span class="chip ${tone}">${label}</span></span></li>`;
}

function aiBox(ai: AiStatus | null): string {
  if (!ai) return box('AI và model', 'zap', '<p class="muted small" role="status">Đang đọc cấu hình AI…</p>');
  const p = ai.probe;
  const probe = !p
    ? '<span class="small muted">Chưa thử kết nối</span>'
    : p.state === 'running'
      ? `<span class="small muted" role="status">Đang thử bằng ${esc(p.model)}…</span>`
      : p.state === 'ok'
        ? `<span class="chip pos" role="status">${icon('check')}Kết nối được</span><span class="small muted">${esc(p.model)} · ${secs(p.durationMs)} · ${p.tokensIn} token vào · ${p.tokensOut} token ra</span>`
        : `<span class="chip neg" role="alert">Chưa kết nối được</span><span class="small neg">${esc(p.message)}</span>`;
  const bad = ai.agents.filter((a) => a.level !== 'ok');
  const issues = bad.length ? `<ul class="small env-ai-issues">${bad.map((a) => `<li><span class="chip ${a.level === 'error' ? 'neg' : 'warn'}">${a.level === 'error' ? 'Lỗi' : 'Lưu ý'}</span> ${esc(AGENT_NAME[a.agent] ?? a.agent)}: <code>${esc(a.model)}</code>${a.message ? ` · ${esc(a.message)}` : ''}</li>`).join('')}</ul>` : '';
  const source = ai.mode === 'antigravity'
    ? 'Antigravity trên máy (agy CLI / vscode.lm)'
    : ai.mode === 'gemini'
      ? `Google Gemini · ${ai.geminiKeySet ? 'đã lưu key' : 'chưa có key'}`
      : ai.mode === 'apiKey'
        ? `API key Anthropic · ${ai.apiKeySet ? 'đã lưu key' : 'chưa có key'}`
        : 'Gói Claude trên máy (Claude Code)';
  return box('AI và model', 'zap', `${ai.errors.length ? `<p class="error small" role="alert">Đội Agent chưa chạy được: ${ai.errors.map(esc).join(' ')}</p>` : ''}
<div class="kv small"><span>Nguồn AI</span><b>${esc(source)}</b></div>
<div class="kv small"><span>Gói nhanh</span><b>${PRESET[ai.preset]}</b></div>
<div class="kv small"><span>Model tự đặt</span><b>${ai.agents.filter((a) => a.source === 'settings').length} / ${ai.agents.length} Agent</b></div>
${issues}<div class="inline gap8 env-probe"><button type="button" class="sm" data-action="ai.probe"${p?.state === 'running' ? ' disabled' : ''}>${icon('play')}Thử kết nối AI</button>${probe}</div>`, { body: 'tight', right: '<button type="button" class="link small" data-screen="M12">Đổi ở Cài đặt</button>' });
}

export function renderEnv(env: EnvReport | null, ai: AiStatus | null): string {
  const head = `<div class="hd"><div><h1>Kiểm tra môi trường</h1><p class="sub">AIPSO cần Claude Code, Git, Node và Docker trên máy để phân tích, dựng khung và build.${env ? ` Kiểm lúc ${hhmm(env.checkedAt)}.` : ''}</p></div>
<div class="acts"><button type="button" class="cta" data-action="env.recheck">${icon('refresh')}Kiểm tra lại</button></div></div>`;
  if (!env) return `<section class="env">${head}${box('Thành phần', 'shield', '<p class="muted" role="status">Đang kiểm tra môi trường…</p>')}<div class="mb"></div>${aiBox(ai)}</section>`;
  const n = (s: Check['status']) => env.checks.filter((c) => c.status === s).length;
  const missing = n('missing');
  const ready = STEPS.map(([id, t]) => [id, t, stepReady(env.checks, id)] as const);
  const all = ready.every(([, , ok]) => ok);
  const verdict = all
    ? `<p class="env-verdict pos" role="status">${icon('check')}<span><b>Máy đã sẵn sàng.</b> Chạy được cả 4 bước, từ phân tích tới build đủ chức năng.</span></p>`
    : `<p class="env-verdict ${missing ? 'neg' : 'warn'}" role="status">${icon('alert')}<span><b>${missing ? `Thiếu ${missing} thành phần.` : 'Cần xử lý vài mục.'}</b> Chưa chạy được: ${ready.filter(([, , ok]) => !ok).map(([, t]) => t).join(', ')}.</span></p>`;
  const order: Check['status'][] = ['missing', 'warn', 'ok', 'optional'];
  const sorted = [...env.checks].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const steps = ready.map(([, t, ok], i) => `<div class="kv small"><span><span class="num muted">${i + 1}</span> ${t}</span><span class="chip ${ok ? 'pos' : 'neg'}">${ok ? 'Chạy được' : 'Chưa'}</span></div>`).join('');
  return `<section class="env">${head}
<section class="box mb">${verdict}${kband([['Đạt', String(n('ok'))], ['Thiếu', String(missing)], ['Cần xử lý', String(n('warn'))], ['Không bắt buộc', String(n('optional'))]])}</section>
<div class="grid-side">${box('Thành phần', 'shield', `<ul class="env-list">${sorted.map(row).join('')}</ul>`, { body: 'tight', right: '<span class="env-cols small muted"><span>Trên máy</span><span>Kết quả</span></span>' })}
<div class="stackv">${box('Bước chạy được', 'list', `${steps}<p class="small muted">Phân tích và kiến trúc cần AI (thêm Claude Code nếu dùng Claude); dựng khung cần thêm Docker; build cần đủ RAM.</p>`, { body: 'tight' })}
${aiBox(ai)}
${box('Hỗ trợ', 'monitor', '<p class="small">Windows 10/11, VS Code hoặc Antigravity 1.107 trở lên. Docker chỉ kiểm và báo, không tự cài.</p>')}</div></div>
</section>`;
}
