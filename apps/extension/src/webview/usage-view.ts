// Màn M7 (Usage và hạn mức, UC-11). Chỉ import kiểu để webview không phải gộp zod.
import type { AiStatus, UsageReport } from '@aipso/contracts';
import { avatar, icon } from './art.js';
import { box, kband } from './frame.js';
import { AGENT_NAME, esc } from './team-view.js';

export type UsageRange = 7 | 14 | 31;
const RANGES: [UsageRange, string][] = [[7, '7 ngày'], [14, '14 ngày'], [31, '31 ngày']];

const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const usd = (v: number | null) => (v === null ? '—' : `$${v.toFixed(2)}`);
const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** Cột token theo ngày: một chuỗi, một màu theo theme; hôm nay đậm, ngày khác nhạt; nhãn số chỉ ở hôm nay và ngày cao nhất. */
function dayChart(r: UsageReport, range: UsageRange): string {
  const days = r.days.slice(-range);
  const max = Math.max(1, ...days.map((d) => d.tokens));
  const peak = days.reduce((a, d) => (d.tokens > a.tokens ? d : a), days[0]!);
  const bars = days
    .map((d, i) => {
      const today = i === days.length - 1;
      const h = d.tokens ? Math.max(2, Math.round((d.tokens / max) * 100)) : 0;
      const label = `${ddmm(d.date)}: ${num(d.tokens)} token`;
      const show = (today || d === peak) && d.tokens > 0 ? `<span class="val">${num(d.tokens)}</span>` : '';
      return `<div class="col" title="${label}"><div class="bar${today ? ' today' : ''}" data-h="${h}" role="img" aria-label="${label}"></div>${show}<span class="day">${ddmm(d.date)}</span></div>`;
    })
    .join('');
  return `<div class="chart days" data-n="${days.length}">${bars}</div>`;
}

function agentBars(r: UsageReport): string {
  const max = Math.max(1, ...r.byAgent.map((a) => a.tokens));
  return r.byAgent
    .map((a) => `<li><span class="who2">${avatar(a.agent, 20)}<span class="ell">${esc(AGENT_NAME[a.agent] ?? a.agent)}</span></span><span class="track"><span class="fill" data-w="${Math.max(1, Math.round((a.tokens / max) * 100))}"></span></span><span class="num">${num(a.tokens)}</span></li>`)
    .join('');
}

function headline(r: UsageReport): string {
  const l = r.limit;
  const used = `Tháng ${esc(r.month.label)} đã dùng ${num(r.month.tokens)} token`;
  if (l.percent === null) return `${used} · chưa đặt hạn mức.`;
  const cap = l.monthlyTokens > 0 ? ` / ${num(l.monthlyTokens)} token bạn đặt` : ` · ${usd(r.month.usd)} / $${l.monthlyUsd} bạn đặt`;
  return `${used}${cap}. Còn ${Math.max(0, Math.round(100 - l.percent))}%.`;
}

function limitNote(r: UsageReport): string {
  const l = r.limit;
  if (l.level === 'over') {
    return `<p class="note bad" role="alert">Đã hết hạn mức tháng (${l.percent}%). ${l.onLimit === 'pause' ? 'AIPSO không cho chạy mới cho tới tháng sau hoặc khi bạn nâng hạn mức.' : 'Bạn chọn chỉ cảnh báo nên vẫn chạy được.'}</p>`;
  }
  if (l.level === 'warn') return `<p class="note" role="status">Đã dùng ${l.percent}% hạn mức tháng.</p>`;
  return '';
}

/** Form hạn mức (UC-11), dùng ở M7 và tab Hạn mức của M12; main.ts đọc form[data-form="limits"] khi bấm Lưu. */
export function limitsForm(l: Pick<UsageReport['limit'], 'monthlyTokens' | 'monthlyUsd' | 'warnPercent' | 'onLimit' | 'perRunTokens'>): string {
  const field = (name: string, label: string, hint: string, value: number, attrs: string) =>
    `<label class="field2"><span>${label}</span><input type="number" ${attrs} name="${name}" value="${value}"><span class="small muted">${hint}</span></label>`;
  return box('Hạn mức của bạn', 'gauge', `<form class="limits" data-form="limits">
${field('monthlyTokens', 'Token mỗi tháng', '0 = không đặt', l.monthlyTokens, 'min="0" step="1000"')}
${field('monthlyUsd', 'USD mỗi tháng', '0 = không đặt; chỉ tính lời gọi qua API key', l.monthlyUsd, 'min="0" step="1"')}
${field('perRunTokens', 'Tối đa mỗi lần chạy', 'token; 0 = không giới hạn', l.perRunTokens, 'min="0" step="1000"')}
${field('warnPercent', 'Báo khi dùng tới (%)', '0 = không báo', l.warnPercent, 'min="0" max="100"')}
<fieldset><legend class="small">Khi chạm hạn mức</legend>
<label class="rc"><input type="radio" name="onLimit" value="pause"${l.onLimit === 'pause' ? ' checked' : ''}><span><b>Tạm dừng</b><span class="small muted">không chạy lần mới</span></span></label>
<label class="rc"><input type="radio" name="onLimit" value="warn"${l.onLimit === 'warn' ? ' checked' : ''}><span><b>Chỉ cảnh báo</b><span class="small muted">vẫn chạy</span></span></label></fieldset>
<button type="button" class="cta big" data-action="limits.save">${icon('check')}Lưu hạn mức</button></form>`);
}

export function renderUsage(r: UsageReport, range: UsageRange, ai: Pick<AiStatus, 'mode' | 'apiKeySet' | 'geminiKeySet'>): string {
  const l = r.limit;
  const tabs = RANGES.map(([d, t]) => `<button type="button" data-range="${d}" aria-pressed="${d === range}"${d === range ? ' class="on"' : ''}>${t}</button>`).join('');
  const subscription = r.sources.subscription || ai.mode === 'subscription';
  const m = r.month;
  const pct = (a: number) => (m.tokens ? `${Math.round((a / m.tokens) * 100)}%` : '');
  const band = kband([
    ['Tháng này', num(m.tokens), l.percent === null ? 'token · chưa đặt hạn mức' : `token · ${Math.round(l.percent)}% hạn mức`],
    ['Token vào', num(m.tokensIn), pct(m.tokensIn)],
    ['Token ra', num(m.tokensOut), pct(m.tokensOut)],
    ['Cache trúng', m.calls ? `${Math.round((m.cacheHits / m.calls) * 100)}%` : '–', `${m.cacheHits} / ${m.calls} lời gọi`],
    ['Chi phí ước tính', usd(m.usd), subscription ? 'gói Claude' : 'API key'],
  ]);
  const hasData = m.calls > 0 || r.days.some((d) => d.tokens > 0);
  const total = r.byModel.reduce((a, x) => a + x.tokens, 0);
  const maxP = Math.max(1, ...r.byProject.map((x) => x.tokens));
  const main = hasData
    ? `${box('Token theo ngày', 'chart', dayChart(r, range), { right: '<span class="small muted">token · hôm nay tô đậm</span>', cls: 'chart-box' })}
<div class="grid-2">${box('Theo model', 'cpu', `<div class="table-wrap"><table class="mt"><thead><tr><th scope="col">Model</th><th scope="col" class="num">Token</th><th scope="col" class="num">Chi phí</th></tr></thead><tbody>${r.byModel.map((x) => `<tr><td>${esc(x.model)}</td><td>${num(x.tokens)}</td><td>${usd(x.usd)}</td></tr>`).join('')}<tr class="tot"><td>Tổng</td><td class="num">${num(total)}</td><td class="num">${usd(m.usd)}</td></tr></tbody></table></div>`, { body: 'flush' })}
${box('Theo Agent', 'users', `<ul class="hbars">${agentBars(r)}</ul>`, { body: 'tight' })}</div>
${box('Theo dự án', 'folder', `<div class="table-wrap"><table class="mt"><thead><tr><th scope="col">Dự án</th><th scope="col" class="num">Token</th><th scope="col">Tỉ lệ</th></tr></thead><tbody>${r.byProject.map((x) => `<tr><td><b>${esc(x.project)}</b></td><td class="num">${num(x.tokens)}</td><td class="w34"><span class="track"><span class="fill" data-w="${Math.max(1, Math.round((x.tokens / maxP) * 100))}"></span></span></td></tr>`).join('')}</tbody></table></div>`, { body: 'flush' })}`
    : box('Token theo ngày', 'chart', '<p class="muted">Chưa có lời gọi AI nào trong tháng. Số liệu sẽ hiện sau lần chạy đầu tiên hoặc sau khi bấm "Thử kết nối" ở Cài đặt.</p>');
  const aiCard = ai.mode === 'gemini'
    ? `<div class="rc on-static"><i class="dot ${ai.geminiKeySet ? 'pos' : 'warn'}"></i><span><b>API key Google Gemini</b><span class="small muted">${ai.geminiKeySet ? 'Đã lưu trong SecretStorage của editor' : 'Chưa có key'}</span></span><button type="button" class="sm" data-action="ai.setKey" data-provider="gemini">${icon('key')}${ai.geminiKeySet ? 'Đổi key' : 'Đặt key'}</button></div>`
    : ai.mode === 'apiKey'
      ? `<div class="rc on-static"><i class="dot ${ai.apiKeySet ? 'pos' : 'warn'}"></i><span><b>API key Anthropic</b><span class="small muted">${ai.apiKeySet ? 'Đã lưu trong SecretStorage của editor' : 'Chưa có key'}</span></span><button type="button" class="sm" data-action="ai.setKey" data-provider="anthropic">${icon('key')}${ai.apiKeySet ? 'Đổi key' : 'Đặt key'}</button></div>`
      : '<div class="rc on-static"><i class="dot pos"></i><span><b>Gói Claude qua Claude Code</b><span class="small muted">Không cần API key · hạn mức gói do Anthropic quản lý</span></span></div>';
  return `<div class="usage">
<div class="hd"><div><h1>Usage &amp; hạn mức AI</h1><p class="sub">${headline(r)}${subscription ? ' Gói Claude không cho đọc hạn mức của gói nên AIPSO tự đo từng lời gọi, chi phí hiện "—".' : ''}</p></div>
<div class="acts"><span class="seg2" role="group" aria-label="Khoảng thời gian">${tabs}</span></div></div>
${limitNote(r)}
<section class="box mb">${band}</section>
<div class="grid-side"><div class="stackv">${main}</div>
<div class="stackv">${box('Nguồn AI', 'zap', aiCard, { right: '<button type="button" class="link small" data-screen="M12">Cài đặt</button>' })}
${limitsForm(l)}</div></div>
</div>`;
}
