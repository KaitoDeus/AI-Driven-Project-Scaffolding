// Màn M8 Dashboard: chỉ số thật của các dự án trên máy (không số minh họa). Chỉ import kiểu để webview không gộp zod.
import type { DashboardIssue, DashboardView } from '@aipso/contracts';
import { avatar, icon } from './art.js';
import { box, kband } from './frame.js';
import { AGENT_NAME, esc } from './team-view.js';

const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** Token gọn: 4,2 tr · 65 n · 812. */
export function tokensShort(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
  if (n >= 10_000) return `${Math.round(n / 1000)} n`;
  return num(n);
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');
const STATUS: Record<string, [string, string]> = { done: ['Xong', 'pos'], running: ['Đang chạy', 'blue'], paused: ['Tạm dừng', 'warn'], failed: ['Lỗi', 'neg'] };
const PAUSE: Record<string, string> = { review: 'chờ bạn duyệt', tickets: 'phiếu còn lại', user: 'bạn tạm dừng', ai: 'AI chưa sẵn sàng', budget: 'hết ngân sách' };
const when = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Token theo Agent: cột ngang một màu (một chuỗi số liệu, không cần chú giải), nhãn giá trị mỗi dòng, tooltip mỗi cột. */
function agentChart(v: DashboardView): string {
  if (!v.byAgent.length) return '<p class="muted small">Chưa có lời gọi AI nào.</p>';
  const max = Math.max(1, ...v.byAgent.map((a) => a.tokens));
  const rows = v.byAgent
    .map((a) => {
      const name = esc(AGENT_NAME[a.agent] ?? a.agent);
      const label = `${name}: ${num(a.tokens)} token`;
      return `<li title="${label}"><span class="who2">${avatar(a.agent, 20)}<span class="ell">${name}</span></span><span class="track" role="img" aria-label="${label}"><span class="fill" data-w="${Math.max(1, Math.round((a.tokens / max) * 100))}"></span></span><span class="num">${tokensShort(a.tokens)}</span></li>`;
    })
    .join('');
  return `<ul class="hbars">${rows}</ul><p class="small muted">Build gồm các phiên Claude Code có công cụ; Agent tổng và Scaffold chạy bằng code, không dùng AI.</p>`;
}

function runsTable(v: DashboardView): string {
  if (!v.runs.length) return '<p class="muted small bb-pad">Chưa có lần chạy nào.</p>';
  const rows = v.runs
    .map((r) => {
      const [label, tone] = STATUS[r.status] ?? [r.status, ''];
      const why = r.pauseReason ? ` <span class="muted small">${esc(PAUSE[r.pauseReason] ?? r.pauseReason)}</span>` : '';
      return `<tr><th scope="row">${esc(r.project)}</th><td class="num">${when(r.startedAt)}</td><td class="num">${r.minutes === null ? '–' : `${num(r.minutes)} phút`}</td><td class="num">${tokensShort(r.tokens)}</td><td><span class="chip ${tone}">${label}</span>${why}</td></tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="mt runs"><thead><tr><th scope="col">Dự án</th><th scope="col" class="num">Bắt đầu</th><th scope="col" class="num">Thời gian</th><th scope="col" class="num">Token</th><th scope="col">Kết quả</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const ISSUE_ICON: Record<DashboardIssue['tone'], string> = { neg: 'alert', warn: 'alert', blue: 'bell' };
const ACTION: Record<NonNullable<DashboardIssue['action']>, string> = { review: 'Mở để duyệt', resume: 'Chạy tiếp', build: 'Mở Tổng quan', env: 'Kiểm tra môi trường', usage: 'Xem Usage' };

/** Việc cần xử lý, nặng trước; mỗi việc có nút đi tới chỗ sửa. */
function issueList(v: DashboardView): string {
  if (!v.issues.length) return `<p class="ok small issue-none">${icon('check')}Không có việc nào cần bạn xử lý.</p>`;
  return `<ul class="issues">${v.issues
    .map((i) => {
      const btn = !i.action ? ''
        : i.action === 'env' ? `<button type="button" class="sm" data-screen="M9">${ACTION.env}</button>`
          : i.action === 'usage' ? `<button type="button" class="sm" data-screen="M7">${ACTION.usage}</button>`
            : i.projectId ? `<button type="button" class="sm" data-project="${esc(i.projectId)}" data-act="${i.action}">${ACTION[i.action]}</button>` : '';
      return `<li class="issue" data-tone="${i.tone}"><span class="sic ${i.tone}">${icon(ISSUE_ICON[i.tone])}</span><div><b class="small">${esc(i.title)}</b>${i.project ? ` <span class="small muted">· ${esc(i.project)}</span>` : ''}<div class="small muted">${esc(i.detail)}</div></div>${btn}</li>`;
    })
    .join('')}</ul>`;
}

const STEP_KEYS = ['analyze', 'design', 'scaffold', 'build'] as const;
const STEP_TITLE: Record<(typeof STEP_KEYS)[number], string> = { analyze: 'Phân tích', design: 'Kiến trúc', scaffold: 'Dựng khung', build: 'Build' };

function projectTable(v: DashboardView): string {
  if (!v.perProject.length) return '<p class="muted small bb-pad">Chưa có dự án.</p>';
  const rows = v.perProject
    .map((p) => {
      const segs = STEP_KEYS.map((k) => `<span class="seg ${p.steps[k]}" title="${STEP_TITLE[k]}: ${p.steps[k]}"></span>`).join('');
      const [label, tone] = p.lastStatus ? (STATUS[p.lastStatus] ?? [p.lastStatus, '']) : ['Chưa chạy', ''];
      return `<tr><th scope="row"><b>${esc(p.name)}</b></th><td><span class="segs" role="img" aria-label="${STEP_KEYS.map((k) => `${STEP_TITLE[k]} ${p.steps[k]}`).join(', ')}">${segs}</span></td><td class="num">${p.runs}</td><td class="num">${p.tasksTotal ? `${p.tasksDone} / ${p.tasksTotal}` : '–'}</td><td class="num">${p.g4Total ? `${p.g4Passed} / ${p.g4Total}` : '–'}</td><td class="num">${tokensShort(p.tokens)}</td><td class="num">${p.lastRunAt ? when(p.lastRunAt) : '–'}</td><td><span class="chip ${tone}">${label}</span></td></tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="mt"><thead><tr><th scope="col">Dự án</th><th scope="col">4 bước</th><th scope="col" class="num">Lần chạy</th><th scope="col" class="num">Task</th><th scope="col" class="num">G4</th><th scope="col" class="num">Token</th><th scope="col" class="num">Lần cuối</th><th scope="col">Kết quả</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Kết quả các lần chạy: thanh xếp chồng Xong / Tạm dừng / Lỗi / Đang chạy + lý do dừng. */
function runOutcome(v: DashboardView): string {
  const r = v.runStats;
  const total = r.done + r.paused + r.failed + r.running;
  if (!total) return '<p class="muted small">Chưa có lần chạy.</p>';
  const parts: [string, string, number][] = [['pos', 'Xong', r.done], ['warn', 'Tạm dừng', r.paused], ['neg', 'Lỗi', r.failed], ['blue', 'Đang chạy', r.running]];
  const bar = parts.filter(([, , n]) => n).map(([t, l, n]) => `<span class="st ${t}" data-w="${Math.max(2, Math.round((n / total) * 100))}" title="${l}: ${n}"></span>`).join('');
  const legend = parts.map(([t, l, n]) => `<div class="kv small"><span><i class="dot ${t}"></i> ${l}</span><b class="num">${n}</b></div>`).join('');
  const reasons = Object.entries(r.byReason).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="chip">${esc(PAUSE[k] ?? k)} · ${n}</span>`).join('');
  return `<div class="stacked" role="img" aria-label="${parts.map(([, l, n]) => `${l} ${n}`).join(', ')}">${bar}</div>${legend}${reasons ? `<p class="small muted mt8">Lý do tạm dừng</p><div class="chips">${reasons}</div>` : ''}`;
}

function healthBox(v: DashboardView): string {
  const h = v.health;
  if (!h) return '';
  const env = h.envOk === null ? '<span class="muted">chưa kiểm</span>' : h.envOk ? '<span class="ok">Đủ</span>' : `<span class="neg">Thiếu ${h.envMissing.length}</span>`;
  const quota = h.quotaPercent === null ? '<span class="muted">chưa đặt</span>' : `<span class="${h.quotaLevel === 'over' ? 'neg' : h.quotaLevel === 'warn' ? 'warn' : 'ok'}">${Math.round(h.quotaPercent)}%</span>`;
  return box('Máy và hạn mức', 'monitor', `<div class="kv small"><span>Môi trường</span><b>${env}</b></div><div class="kv small"><span>Hạn mức tháng</span><b>${quota}</b></div>${h.quotaPercent !== null ? `<div class="qbar"><b data-w="${Math.min(100, Math.round(h.quotaPercent))}"></b></div>` : ''}`, { body: 'tight', right: '<button type="button" class="link small" data-screen="M9">Kiểm tra</button>' });
}

export function renderDashboard(v: DashboardView): string {
  const opts = [`<option value=""${v.selected ? '' : ' selected'}>Tất cả dự án</option>`, ...v.projects.map((p) => `<option value="${esc(p.id)}"${p.id === v.selected ? ' selected' : ''}>${esc(p.name)}</option>`)].join('');
  const picker = v.projects.length > 1 ? `<label class="picker"><span class="muted">Dự án</span><select data-dash="project">${opts}</select></label>` : '';
  const head = `<div class="hd"><div><h1>Dashboard</h1><p class="sub">Số liệu thật đo từ các lần chạy trên máy này: tiến độ, chất lượng, chi phí và việc cần bạn xử lý.</p></div><div class="acts">${picker}</div></div>`;
  const k = v.kpi;
  if (!v.runs.length && !k.tasksTotal) {
    return `<section class="dash">${head}${box('Chưa có số liệu', 'chart', `<p>Tạo dự án và chạy đội Agent: thời gian, token, task, kết quả G4 và việc cần xử lý sẽ hiện ở đây.</p><button type="button" class="cta" data-screen="M1">${icon('plus')}Dự án mới</button>`)}</section>`;
  }
  const running = v.perProject.filter((p) => p.lastStatus === 'running').length;
  const band = kband([
    ['Dự án', String(v.selected ? 1 : v.projects.length), running ? `${running} đang chạy` : `${v.runStats.done + v.runStats.paused + v.runStats.failed + v.runStats.running} lần chạy`],
    ['Task hoàn thành', k.tasksTotal ? pct(k.tasksDone, k.tasksTotal) : '–', `${k.tasksDone} / ${k.tasksTotal} task`],
    ['Đạt G4', k.g4Total ? pct(k.g4Passed, k.g4Total) : '–', k.g4Total ? `${k.g4Passed} / ${k.g4Total} phần build` : 'chưa build'],
    ['Thời gian', k.minutes === null ? '–' : `${num(k.minutes)} phút`, 'các lần chạy đã xong'],
    ['Token', tokensShort(k.tokens), k.usd === null ? 'Gói Claude' : `≈ $${k.usd.toFixed(2)}`],
    ['Cần bạn', String(k.interventions), `${k.retries} vòng tự sửa`],
  ]);
  return `<section class="dash">${head}
<section class="box mb">${band}</section>
<div class="grid-side"><div class="stackv">
${box('Cần xử lý', 'alert', issueList(v), { body: 'tight', right: `<span class="chip ${v.issues.some((i) => i.tone === 'neg') ? 'neg' : v.issues.length ? 'warn' : 'pos'}">${v.issues.length}</span>` })}
${box('Theo dự án', 'folder', projectTable(v), { body: 'flush' })}
${box('Các lần chạy', 'clock', runsTable(v), { body: 'flush', right: `<span class="small muted">${v.runs.length} lần gần nhất</span>` })}
</div><div class="stackv">
${box('Kết quả lần chạy', 'target', runOutcome(v))}
${box('Token theo Agent', 'users', agentChart(v), { body: 'tight' })}
${healthBox(v)}
</div></div>
</section>`;
}
