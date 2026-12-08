// Màn M3 (Đội Agent) vẽ từ TeamSnapshot theo mockup docs/mockups/extension/M3a.png, M3d.png, M3.png.
// Chỉ import kiểu để webview không phải gộp zod.
import type { AgentId, GateId, PipelineStep, ProjectView, RecentItem, TaskView, TeamSnapshot } from '@aipso/contracts';
import { box } from './frame.js';
import { avatar, icon, type AvatarState } from './art.js';
import { ARCH_NAMES, renderQuality } from './result-view.js';

/** Giống STEP_LABEL trong @aipso/contracts (test kiểm). */
export const STEP_NAMES: Record<PipelineStep, string> = {
  analyze: 'Phân tích yêu cầu',
  design: 'Kiến trúc và giao diện',
  scaffold: 'Dựng khung project',
  build: 'Build đủ chức năng',
};
const STEPS: PipelineStep[] = ['analyze', 'design', 'scaffold', 'build'];
const GATES: GateId[] = ['G1', 'G2a', 'G2', 'G3', 'G4'];
/** Cổng chính hiện dưới mỗi bước (mockup: "Phân tích yêu cầu · G1 đạt"). */
const STEP_GATE: Record<PipelineStep, GateId> = { analyze: 'G1', design: 'G2', scaffold: 'G3', build: 'G4' };

export const AGENT_NAME: Record<string, string> = {
  orchestrator: 'Agent tổng', extract: 'Trích xuất', spec: 'Spec', domain: 'Mô hình nghiệp vụ', accept: 'Tiêu chí chấp nhận',
  critic: 'Phản biện', arch: 'Kiến trúc', design: 'Thiết kế module', ux: 'UX/UI', scaffold: 'Scaffold', validator: 'Validator',
  fix: 'Sửa khung', build: 'Build',
};
const HANDLE: Record<string, string> = { orchestrator: 'lead' };
const TASK_STATE: Record<string, string> = { waiting: 'Chờ', running: 'Đang làm', done: 'Xong', skipped: 'Đã có, bỏ qua', retrying: 'Làm lại', failed: 'Lỗi' };
const STEP_STATE: Record<string, string> = { pending: 'chờ', running: 'đang làm', done: 'xong', paused: 'tạm dừng', failed: 'lỗi' };
const RUN_STATE: Record<TeamSnapshot['status'], [string, string]> = {
  idle: ['optional', 'Chưa chạy'],
  running: ['warn', 'Đang chạy'],
  paused: ['blue', 'Tạm dừng'],
  done: ['pos', 'Xong'],
  failed: ['neg', 'Lỗi'],
};
const PAUSE: Record<string, string> = {
  user: 'Bạn đã tạm dừng',
  budget: 'Chạm ngân sách bạn đặt',
  tickets: 'Còn phiếu nghiêm trọng sau khi hết vòng sửa, cần bạn quyết: xem các phiếu Đang mở bên dưới, bấm Chạy tiếp để chấp nhận phần còn lại và đi tiếp',
  ai: 'AI chưa dùng được, làm lại cũng không khỏi',
  review: 'Chờ bạn xác nhận',
};

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Số kiểu Việt Nam: 12.500 (không phụ thuộc ICU của trình duyệt). */
const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const dash = (n: number) => (n ? num(n) : '–');
const secs = (ms: number) => (ms ? `${(ms / 1000).toFixed(1).replace('.', ',')} giây` : '–');
/** Thời lượng gọn: 42 giây, 3 phút, 1 giờ 5 phút. */
function dur(ms: number): string {
  if (!ms) return '–';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} giây`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}
/** Token gọn: 231 nghìn, 1,2 triệu. */
const tokensShort = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')} triệu` : n >= 1000 ? `${Math.round(n / 1000)} nghìn` : String(n));
/** "Chưa có" cho ô của bước Build (mockup giữ khung, chưa có dữ liệu). */
const notYet = (why: string) => `<span class="muted" title="${esc(why)}">chưa có</span>`;

/** Hẹn tự chạy tiếp khi gói Claude mở lại (extension giữ hẹn, giờ hiển thị theo giờ máy). */
function autoResume(view: ProjectView | null): string {
  if (!view?.autoResumeAt) return '';
  const d = new Date(view.autoResumeAt);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return ` <b>Tự chạy tiếp lúc ${hhmm}</b> (khi cửa sổ còn mở). <button type="button" data-action="run.cancelAutoResume">Hủy tự chạy</button>`;
}

/** Thanh 4 bước: vạch tiến độ (xong xanh lá, đang làm xanh dương theo số việc xong), tên bước, trạng thái và cổng chính. */
function stepBar(s: TeamSnapshot): string {
  const items = STEPS.map((st) => {
    const tasks = Object.values(s.tasks).filter((t) => t.step === st);
    const done = tasks.filter((t) => t.state === 'done' || t.state === 'skipped').length;
    const state = s.steps[st];
    const pct = state === 'done' ? 100 : tasks.length ? Math.round((done / tasks.length) * 100) : 0;
    const g = STEP_GATE[st];
    const gv = s.gates[g];
    const gate = gv === true ? `${g} đạt` : gv === false ? `${g} trượt` : '';
    const label = gate || STEP_STATE[state] || state;
    return `<li class="${state}"><span class="ln" role="img" aria-label="${esc(STEP_NAMES[st])}: ${pct}%"><b class="w${Math.round(pct / 10) * 10}"></b></span><b>${esc(STEP_NAMES[st])}</b> · <span class="${gv === false ? 'neg' : ''}">${esc(label)}</span></li>`;
  }).join('');
  const gates = GATES.map((g) => {
    const v = s.gates[g];
    const [cls, text] = v === true ? ['ok', 'đạt'] : v === false ? ['missing', 'trượt'] : ['optional', 'chưa'];
    return `<span class="chip ${cls}">${g} ${text}</span>`;
  }).join(' ');
  return `<ol class="stepbar">${items}</ol><p class="gates" aria-label="Cổng chất lượng">${gates}</p>`;
}

interface AgentRow {
  agent: AgentId;
  tasks: [string, TaskView][];
}

/** Gộp việc theo Agent, giữ thứ tự xuất hiện. */
function byAgent(s: TeamSnapshot): AgentRow[] {
  const rows = new Map<AgentId, AgentRow>();
  for (const [id, t] of Object.entries(s.tasks)) {
    const r = rows.get(t.agent) ?? { agent: t.agent, tasks: [] };
    r.tasks.push([id, t]);
    rows.set(t.agent, r);
  }
  return [...rows.values()];
}

type ProjectUsage = NonNullable<ProjectView['usage']>;

/** Đồng hồ trực tiếp: main.ts cập nhật mọi [data-since] mỗi giây. */
const since = (iso: string | undefined) => (iso ? `<span class="since" data-since="${esc(iso)}">0:00</span>` : '');

function agentRow(r: AgentRow, usage: ProjectUsage | null = null): string {
  const ts = r.tasks.map(([, t]) => t);
  const running = r.tasks.find(([, t]) => t.state === 'running' || t.state === 'retrying');
  const failed = r.tasks.find(([, t]) => t.state === 'failed');
  const done = ts.filter((t) => t.state === 'done' || t.state === 'skipped').length;
  const skipped = ts.filter((t) => t.state === 'skipped').length;
  const all = ts.length;
  const state: AvatarState = running ? 'work' : done === all ? 'done' : '';
  const pct = Math.round((done / all) * 100);
  let line: string;
  if (running) {
    const [id, t] = running;
    line = `${t.state === 'retrying' ? 'Làm lại' : 'Đang làm'} <code>${esc(id)}</code>${t.attempt > 1 ? ` · lần ${t.attempt}` : ''}${t.note ? ` · ${esc(t.note)}` : ''}${all > 1 ? ` · ${done}/${all} việc xong` : ''}`;
  } else if (failed) line = `<span class="neg">Lỗi ở <code>${esc(failed[0])}</code></span>`;
  else if (done === all) line = `Xong · ${all} việc${skipped ? ` · ${skipped} đã có, bỏ qua` : ''}`;
  else line = `Chờ · ${done}/${all} việc xong`;
  const ms = ts.reduce((a, t) => a + t.durationMs, 0);
  const tokens = ts.reduce((a, t) => a + t.tokensIn + t.tokensOut, 0);
  const live = running ? running[1] : null;
  const metric = live ? since(live.startedAt) || 'đang chạy' : all > 1 && done < all ? `${done} / ${all} việc` : ms ? dur(ms) : skipped === all ? 'đã có' : '–';
  const mine = usage?.byAgent.find((a) => a.agent === r.agent);
  const projTok = mine ? mine.tokensIn + mine.tokensOut : 0;
  const tokText = [tokens ? `${num(tokens)} token lần này` : '', projTok ? `${tokensShort(projTok)} token cả dự án` : ''].filter(Boolean).join(' · ');
  const name = AGENT_NAME[r.agent] ?? r.agent;
  return `<li class="agent${live ? ' live' : ''}" data-agent="${esc(r.agent)}">${avatar(r.agent, 44, state)}
<div class="who"><div><b>${esc(name)}</b> <span class="muted">@${esc(HANDLE[r.agent] ?? r.agent)}</span>${live ? ' <span class="chip live-chip"><i class="dot" aria-hidden="true"></i>Đang làm</span>' : ''}</div><div class="small line">${line}</div>${tokText ? `<div class="small muted tok">${tokText}</div>` : ''}</div>
<span class="pbar${state === 'done' ? ' done' : ''}${live ? ' live' : ''}" role="img" aria-label="${pct}% việc xong${live ? ', đang làm' : ''}"><b class="w${Math.max(live ? 10 : 0, Math.round(pct / 10) * 10)}"></b></span>
<span class="small metric">${metric}</span>
<span class="tools"><button type="button" class="ic sm" disabled title="Chưa có: chạy lại riêng một Agent" aria-label="Chạy lại ${esc(name)}: chưa có">${icon('refresh')}</button><button type="button" class="ic sm" disabled title="Chưa có: xem log riêng (log ở .aipso/runs/)" aria-label="Log ${esc(name)}: chưa có">${icon('term')}</button></span></li>`;
}

function recentList(items: RecentItem[]): string {
  if (!items.length) return '<p class="muted small">Chưa có việc nào xong trong lần chạy này.</p>';
  const text = (r: RecentItem) => {
    const who = r.agent ? `@${HANDLE[r.agent] ?? r.agent}` : 'Agent tổng';
    if (r.kind === 'done') return `${who} xong <code>${esc(r.taskId ?? '')}</code>`;
    if (r.kind === 'retry') return `${who} làm lại <code>${esc(r.taskId ?? '')}</code> ${esc(r.detail)}`;
    if (r.kind === 'ticket') return `${who} mở phiếu: ${esc(r.detail)}`;
    return `Cổng ${esc(r.detail)}`;
  };
  const hhmm = (iso: string) => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `<ul class="recent">${items.map((r) => `<li>${avatar(r.agent ?? 'orchestrator', 24)}<span>${text(r)}</span><span class="small muted">${hhmm(r.at)}</span></li>`).join('')}</ul>`;
}

function ticketList(s: TeamSnapshot): string {
  if (!s.tickets.length) return '<p class="muted small">Chưa có phiếu.</p>';
  return `<ul class="tickets">${s.tickets
    .map((t) => `<li>${avatar(t.fromAgent, 24)}<div><div>${esc(t.title)}</div><div class="small muted">gửi ${esc(AGENT_NAME[t.toAgent] ?? t.toAgent)}</div></div><span class="chip soft ${t.status === 'closed' ? 'pos' : 'warn'}">${t.status === 'closed' ? 'Đã sửa' : 'Đang mở'}</span></li>`)
    .join('')}</ul>`;
}

function costPanel(s: TeamSnapshot, usage: ProjectUsage | null = null): string {
  const retries = Object.values(s.tasks).reduce((a, t) => a + Math.max(0, t.attempt - 1), 0);
  const open = s.tickets.filter((t) => t.status === 'open').length;
  const cache = s.calls ? `${s.cacheHits}/${s.calls} lời gọi trúng cache` : 'chưa gọi AI';
  return box('Chi phí lần chạy', 'coin', `<div class="kpis">
<div><div class="small muted">Token</div><div class="kpi">${tokensShort(s.tokensIn + s.tokensOut)}</div></div>
<div><div class="small muted">Ngân sách còn</div><div class="kpi">${notYet('Chưa có: tính khi đặt ngân sách token ở Dự án mới')}</div></div>
<div><div class="small muted">Trả về làm lại</div><div class="kpi">${retries}</div></div>
<div><div class="small muted">Phiếu đang mở</div><div class="kpi">${open}</div></div></div>
<p class="small muted usage">Lần chạy này: ${num(s.tokensIn)} token vào · ${num(s.tokensOut)} token ra · ${cache}${s.calls ? ` (${Math.round((s.cacheHits / s.calls) * 100)}%)` : ''}${s.status === 'running' ? ' · cộng khi mỗi lời gọi AI xong' : ''}</p>${usage ? projectPanel(usage) : ''}`);
}

/** Token cả dự án theo Agent (mọi lần chạy): thanh dài theo tỉ lệ, Agent tốn nhiều nhất trên cùng. */
function projectPanel(u: ProjectUsage): string {
  const total = u.tokensIn + u.tokensOut;
  if (!total) return '';
  const max = Math.max(1, ...u.byAgent.map((a) => a.tokensIn + a.tokensOut));
  const rows = u.byAgent
    .filter((a) => a.tokensIn + a.tokensOut > 0)
    .map((a) => {
      const t = a.tokensIn + a.tokensOut;
      return `<li>${avatar(a.agent as AgentId, 20)}<span class="nm">${esc(AGENT_NAME[a.agent] ?? a.agent)}</span><span class="pbar" role="img" aria-label="${Math.round((t / total) * 100)}% token cả dự án"><b class="w${Math.max(10, Math.round((t / max) * 10) * 10)}"></b></span><span class="num" title="${num(a.tokensIn)} vào · ${num(a.tokensOut)} ra">${tokensShort(t)}</span></li>`;
    })
    .join('');
  return `<div class="proj-usage"><div class="small muted">Cả dự án (mọi lần chạy)</div><div class="kpi">${tokensShort(total)} token</div><p class="small muted">${num(u.tokensIn)} vào · ${num(u.tokensOut)} ra. Build tính token mới, không tính phần đọc lại cache.</p><ul class="agent-usage">${rows}</ul></div>`;
}

/** M3d: chờ bạn duyệt kiến trúc (chế độ "Có điểm duyệt"). */
function designWait(view: ProjectView): string {
  const a = view.architecture!;
  const top = [...a.scores].sort((x, y) => y.score - x.score).slice(0, 3);
  const max = Math.max(1, ...top.map((x) => x.score));
  const cards = top
    .map((x, i) => `<li class="option${x.pattern === a.pattern ? ' on' : ''}"><span class="no">${i + 1}</span><div><b>${esc(ARCH_NAMES[x.pattern] ?? x.pattern)}</b>${x.pattern === a.pattern ? ' <span class="chip soft blue">Đã chọn</span>' : ''}<div class="small muted">${esc(x.reasons.join('; ') || 'Không có điểm cộng')}</div>${x.pattern === a.pattern ? '' : `<button type="button" class="sm" data-action="design.choosePattern" data-pattern="${esc(x.pattern)}" aria-label="Chọn mẫu ${esc(ARCH_NAMES[x.pattern] ?? x.pattern)}">Chọn mẫu này</button>`}</div><div class="score"><b>${x.score}</b> <span class="muted">điểm</span><span class="pbar"><b class="w${Math.round((x.score / max) * 10) * 10}"></b></span></div></li>`)
    .join('');
  const entities = new Set(a.modules.flatMap((m) => m.entities)).size;
  const modules = a.modules.map((m) => `<tr><th scope="row">${esc(m.name)}</th><td class="small"><code>${esc(m.id)}</code> · ${m.requirements.length} requirement</td></tr>`).join('');
  return `<div class="cols wide-side"><div>
<div class="say">${avatar('arch', 44)}<section class="panel"><b>@arch: dữ kiện mình dùng để chọn kiến trúc</b>
<ul class="facts">${[`${a.modules.length} module`, `${entities} bảng dữ liệu`, `${a.roadmap.length} chức năng lộ trình chừa chỗ`].map((f) => `<li class="chip line">${esc(f)}</li>`).join('')}</ul>
<ol class="options">${cards}</ol><p class="small muted">Điểm do code chấm theo yêu cầu phi chức năng và quy mô; mặc định chọn mẫu điểm cao nhất. Bấm "Chọn mẫu này" để đổi: Agent Kiến trúc và Thiết kế làm lại theo mẫu đó (mất vài phút), rồi bạn duyệt lại.</p>
${a.roadmap.length ? `<details><summary>Lộ trình giai đoạn sau (chừa chỗ)</summary><ul>${a.roadmap.map((r) => `<li><b>${esc(r.name)}</b> <span class="muted">${esc(r.plan)}</span></li>`).join('')}</ul></details>` : ''}</section></div>
<label class="ask"><span class="sr-only">Hỏi lại Agent Kiến trúc</span><input type="text" disabled placeholder="Hỏi lại hoặc yêu cầu sửa kiến trúc… (chưa có)" title="Chưa có: hỏi lại Agent Kiến trúc bằng lời"><button type="button" class="cta sm" disabled>Gửi</button></label>
</div><div>
<section class="panel"><h2>Kiến trúc đã chọn</h2>
<div class="kv"><span>Mẫu kiến trúc</span><b>${esc(ARCH_NAMES[a.pattern] ?? a.pattern)}</b></div>
<div class="kv"><span>Module</span><b>${a.modules.length}</b></div>
<div class="kv"><span>Bảng dữ liệu</span><b>${entities}</b></div>
<div class="kv"><span>Lộ trình chừa chỗ</span><b>${a.roadmap.length}</b></div>
<p class="small muted">Hợp đồng chung đã chốt, mã kiểm <code>${esc(a.contractHash.slice(0, 4))}…${esc(a.contractHash.slice(-3))}</code></p></section>
<section class="card"><h3>Module</h3><table class="compact"><tbody>${modules}</tbody></table></section>
<section class="card"><h3>Sau khi bạn duyệt</h3><p class="small">Đội Agent dựng khung theo kiến trúc đã chọn. Giao diện Agent UX/UI vẽ sẽ chờ bạn duyệt ở màn Duyệt giao diện.</p></section>
</div></div>`;
}

/** Đội Agent mặc định theo bước, hiện khi chưa chạy lần nào (mockup v2): ai làm gì, sẵn sàng. */
const ROSTER: [PipelineStep, [AgentId, string][]][] = [
  ['analyze', [['extract', 'Đọc SRS, PRD, user stories'], ['spec', 'Hỏi lại, viết requirements'], ['domain', 'Vai trò, dữ liệu, quy tắc'], ['accept', 'GWT, luồng màn hình'], ['critic', 'Chấm ISO 29148, tìm lỗ hổng']]],
  ['design', [['arch', 'Chọn mẫu kiến trúc, viết ADR'], ['design', 'Bảng, API, trang của từng module'], ['ux', 'Vẽ mockup, chọn phong cách']]],
  ['scaffold', [['scaffold', 'Sinh khung tất định, không dùng AI'], ['fix', 'Sửa khung khi G3 chưa đạt']]],
  ['build', [['orchestrator', 'Điều phối, kiểm diff, ghép nhánh'], ['build', 'Viết code theo từng module']]],
];

function readyRoster(): string {
  return ROSTER.map(([st, list], i) => `<details class="grpbox"${i === 0 ? ' open' : ''}><summary>${icon('chev', 'chev')}<b>${esc(STEP_NAMES[st])}</b> <span class="chip">${STEP_GATE[st]} chưa</span><span class="meta">${list.length} Agent · sẵn sàng</span>${i === 0 ? '' : `<span class="stack">${list.map(([a]) => avatar(a, 20)).join('')}</span>`}</summary><ul class="agents">${list
    .map(([a, does]) => `<li class="agent ready" data-agent="${a}">${avatar(a, 28)}<div class="who"><div><b>${esc(AGENT_NAME[a] ?? a)}</b> <span class="muted">@${esc(HANDLE[a] ?? a)}</span></div><div class="small line">${esc(does)}</div></div><span class="chip pos">Sẵn sàng</span></li>`)
    .join('')}</ul></details>`).join('');
}

/** Agent chia nhóm theo bước (mockup v2): bước xong gập lại kèm avatar, bước đang làm mở ra. */
function agentGroups(s: TeamSnapshot, usage: ProjectUsage | null = null): string {
  const groups = STEPS.map((st) => {
    const sub: TeamSnapshot = { ...s, tasks: Object.fromEntries(Object.entries(s.tasks).filter(([, t]) => t.step === st)) };
    const rows = byAgent(sub);
    if (!rows.length) return '';
    const ts = Object.values(sub.tasks);
    const state = s.steps[st];
    const g = STEP_GATE[st];
    const gv = s.gates[g];
    const chip = gv === true ? `<span class="chip pos">${icon('check')}${g} đạt</span>` : gv === false ? `<span class="chip neg">${g} trượt</span>` : state === 'running' ? `<span class="chip blue">Đang chạy</span>` : `<span class="chip">${esc(STEP_STATE[state] ?? state)}</span>`;
    const ms = ts.reduce((a, t) => a + t.durationMs, 0);
    const tok = ts.reduce((a, t) => a + t.tokensIn + t.tokensOut, 0);
    const meta = [`${rows.length} Agent`, ms ? dur(ms) : null, tok ? `${tokensShort(tok)} token` : null].filter(Boolean).join(' · ');
    const open = state !== 'done';
    const avs = rows.map((r) => avatar(r.agent, 20, 'done')).join('');
    return `<details class="grpbox"${open ? ' open' : ''}><summary>${icon('chev', 'chev')}<b>${esc(STEP_NAMES[st])}</b> ${chip}<span class="meta">${meta}</span>${open ? '' : `<span class="stack">${avs}</span>`}</summary><ul class="agents">${rows.map((r) => agentRow(r, usage)).join('')}</ul></details>`;
  }).join('');
  return groups || readyRoster();
}

/** view: dự án thật đang chạy (điểm duyệt, điểm chất lượng); không có khi chạy thử bằng Agent giả. */
export function renderTeam(s: TeamSnapshot, view: ProjectView | null = null): string {
  const waitM2 = s.status === 'paused' && s.pauseReason === 'review' && s.pauseScreen === 'M2';
  const waitM11 = s.status === 'paused' && s.pauseReason === 'review' && s.pauseScreen === 'M11';
  const waitDesign = s.status === 'paused' && s.pauseReason === 'review' && s.pauseScreen === 'M3' && !!view?.architecture;
  const [tone, stateText] = waitDesign || waitM2 || waitM11 ? ['blue', 'Chờ bạn duyệt'] : RUN_STATE[s.status];
  const tasks = Object.values(s.tasks);
  const done = tasks.filter((t) => t.state === 'done' || t.state === 'skipped').length;
  const cur = STEPS.find((st) => s.steps[st] === 'running' || s.steps[st] === 'paused');
  const sub = [
    view ? null : 'Chạy thử bằng Agent giả, không gọi AI',
    cur ? `${STEP_NAMES[cur]}` : null,
    tasks.length ? `${done} / ${tasks.length} việc xong` : 'Chưa có lần chạy',
    view ? `cách chạy ${view.runMode === 'review' ? 'Có điểm duyệt' : 'Agent tự quyết'}` : null,
    s.startedAt && s.status === 'running' ? `bắt đầu ${new Date(s.startedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : null,
  ].filter(Boolean).join(' · ');
  const running = s.status === 'running';
  const acts = [
    view?.scaffold ? '<button type="button" data-action="result.prompt">Xem PROMPT.md</button>' : '',
    '<button type="button" data-action="run.demo">Chạy thử (Agent giả)</button>',
    waitDesign ? `<button type="button" class="cta" data-action="design.approve">${icon('check')}Duyệt và chạy tiếp</button>` : '',
    running ? `<button type="button" class="danger" data-action="run.pause">${icon('pause')}Tạm dừng</button>` : '<button type="button" data-action="run.pause" disabled title="Đội Agent đang không chạy">Tạm dừng</button>',
    !running && !waitDesign ? `<button type="button" class="cta" data-action="run.resume">${icon('play')}Chạy tiếp</button>` : '',
  ].join('');
  const detail = s.pauseDetail ? `: ${esc(s.pauseDetail)}` : '';
  const pause = s.status === 'paused' && s.pauseReason && !waitDesign
    ? `<p class="note" role="status">${esc(PAUSE[s.pauseReason] ?? s.pauseReason)}${detail}${autoResume(view)}${waitM2 ? ' <button type="button" class="cta sm" data-screen="M2">Mở Chức năng &amp; hỏi lại</button>' : ''}${waitM11 ? ' <button type="button" class="cta sm" data-screen="M11">Mở Duyệt giao diện</button>' : ''}</p>`
    : '';
  const doneNote = s.status === 'done' && view?.scaffold ? '<p class="note ok" role="status">Đã dựng xong khung project. <button type="button" class="cta sm" data-screen="M4">Xem kết quả</button></p>' : '';
  const rows = Object.entries(s.tasks)
    .map(([id, t]) => `<tr data-task="${esc(id)}"><th scope="row">${esc(AGENT_NAME[t.agent] ?? t.agent)}</th><td>${esc(id)}${t.note ? `<div class="small muted">${esc(t.note)}</div>` : ''}</td><td><span class="chip task-${t.state}">${esc(TASK_STATE[t.state] ?? t.state)}</span></td><td>${t.attempt || '–'}</td><td>${esc(t.level)}</td><td>${secs(t.durationMs)}</td><td>${dash(t.tokensIn)}</td><td>${dash(t.tokensOut)}</td><td>${t.calls ? `${t.cacheHits}/${t.calls}` : '–'}</td></tr>`)
    .join('');
  const usage = s.calls
    ? `<p class="usage">${num(s.tokensIn)} token vào · ${num(s.tokensOut)} token ra · cache ${s.cacheHits}/${s.calls} lời gọi (${Math.round((s.cacheHits / s.calls) * 100)}%)</p>`
    : '';
  const table = `<details class="tasks box"${tasks.length ? '' : ' open'}><summary class="bh">${icon('list')}<h2>Chi tiết từng việc (${tasks.length})</h2></summary><div class="bb">${usage}
<div class="scroll"><table class="mt"><thead><tr><th scope="col">Agent</th><th scope="col">Việc</th><th scope="col">Trạng thái</th><th scope="col">Lần thử</th><th scope="col">Nấc</th><th scope="col">Thời gian</th><th scope="col">Token vào</th><th scope="col">Token ra</th><th scope="col">Cache</th></tr></thead>
<tbody>${rows || '<tr><td colspan="9" class="muted">Chưa có lần chạy. Bấm "Chạy thử (Agent giả)" để xem đội Agent làm việc.</td></tr>'}</tbody></table></div></div></details>`;
  const team = box('Đội Agent', 'users', agentGroups(s, view?.usage ?? null), {
    body: 'stack',
    right: `<span class="small muted">${tasks.length ? `${byAgent(s).length} Agent · ${done} / ${tasks.length} việc` : '12 Agent · sẵn sàng · chưa chạy lần nào'}</span><span class="small" title="Đổi số worker ở tab Cấu hình của dự án">Worker song song <b class="num">${view?.options?.workers ?? view?.build?.workers ?? '–'}</b></span>`,
  });
  const side = `<div class="stackv">${costPanel(s, view?.usage ?? null)}
${view?.review ? renderQuality(view) : ''}
${box('Vừa xong', 'clock', recentList(s.recent ?? []), { body: 'tight', right: view ? '<button type="button" class="link small" data-screen="M6">Story</button>' : '' })}
${box('Phiếu', 'list', ticketList(s), { body: 'tight', right: s.tickets.length ? `<span class="chip">${s.tickets.length}</span>` : '' })}</div>`;
  const body = waitDesign && view ? `${designWait(view)}<div class="stackv">${team}${table}</div>` : `<div class="grid-side"><div class="stackv">${team}${table}</div>${side}</div>`;
  return `<div class="team">
<div class="hd"><div><h1>${esc(view?.name ?? 'Chạy thử đội Agent')} <span class="chip soft ${tone}">${esc(stateText)}</span></h1><p class="sub">${esc(sub)}</p></div><div class="acts">${acts}</div></div>
${pause}${doneNote}
<section class="box pad mb">${stepBar(s)}</section>
${body}
</div>`;
}
