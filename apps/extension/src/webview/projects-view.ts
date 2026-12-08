// Màn M0 (Tất cả dự án, UC-03) theo mockup docs/mockups/extension/M0.png. Chỉ import kiểu để webview không phải gộp zod.
import type { PipelineStep, ProjectSummary, StepState } from '@aipso/contracts';
import { icon } from './art.js';
import { box, kband } from './frame.js';
import { esc } from './team-view.js';

export type ProjectFilter = 'all' | 'web' | 'running' | 'waiting' | 'paused' | 'done' | 'missing';
export type ProjectsLayout = 'cards' | 'table';
export type ProjectsSort = 'updated' | 'name' | 'status';
export interface ProjectsViewState {
  filter: ProjectFilter;
  query: string;
  /** Dạng thẻ (mặc định) hoặc bảng. */
  layout?: ProjectsLayout;
  sort?: ProjectsSort;
}

type Tone = 'pos' | 'warn' | 'blue' | 'neg';
/** Nhóm hiển thị của một dự án: chờ bạn (duyệt, quyết phiếu, chưa chạy) tách khỏi tạm dừng vì lý do khác. */
type Group = 'running' | 'waiting' | 'paused' | 'done' | 'missing';

const STEPS: PipelineStep[] = ['analyze', 'design', 'scaffold', 'build'];
const STEP_SHORT: Record<PipelineStep, string> = { analyze: 'Phân tích', design: 'Kiến trúc', scaffold: 'Dựng khung', build: 'Build' };
const REVIEW: Record<string, [string, string]> = {
  M2: ['Chờ bạn duyệt chức năng', 'Duyệt chức năng'],
  M3: ['Chờ bạn duyệt kiến trúc', 'Duyệt kiến trúc'],
  M11: ['Chờ bạn duyệt giao diện', 'Duyệt giao diện'],
};
const PAUSED: Record<string, string> = { user: 'Bạn đã tạm dừng', budget: 'Chạm ngân sách', ai: 'Hết hạn mức AI', tickets: 'Chờ bạn quyết phiếu' };

function groupOf(p: ProjectSummary): Group {
  if (p.status === 'missing') return 'missing';
  if (p.status === 'running') return 'running';
  if (p.status === 'done') return 'done';
  if (p.status === 'new' || (p.status === 'paused' && (p.pauseReason === 'review' || p.pauseReason === 'tickets'))) return 'waiting';
  return 'paused';
}

/** Bước đang ở (đầu tiên chưa xong), 1–4. */
const stepNo = (p: ProjectSummary) => {
  const i = p.steps ? STEPS.findIndex((s) => p.steps![s] !== 'done') : 0;
  return i < 0 ? 4 : i + 1;
};

export function statusChip(p: ProjectSummary): [Tone, string] {
  const g = groupOf(p);
  if (g === 'missing') return ['neg', 'Mất thư mục'];
  if (g === 'done') return ['pos', 'Khung chạy được'];
  if (g === 'running') {
    const st = p.steps && STEPS.find((s) => p.steps![s] === 'running');
    return ['warn', st ? `Đang chạy · ${STEP_SHORT[st]}` : 'Đang chạy'];
  }
  if (p.status === 'new') return ['blue', 'Chưa chạy'];
  if (g === 'waiting') return ['blue', p.pauseReason === 'review' ? (REVIEW[p.pauseScreen ?? '']?.[0] ?? 'Chờ bạn xác nhận') : PAUSED.tickets!];
  if (p.status === 'failed') return ['neg', `Lỗi ở bước ${stepNo(p)}`];
  return ['neg', `Tạm dừng ở bước ${stepNo(p)}`];
}

const FILTERS: [ProjectFilter, string, Tone | null, (g: Group) => boolean][] = [
  ['all', 'Tất cả', null, () => true],
  ['web', 'Web đang chạy', 'pos', () => false],
  ['running', 'Đang chạy', 'warn', (g) => g === 'running'],
  ['waiting', 'Chờ bạn', 'blue', (g) => g === 'waiting'],
  ['paused', 'Tạm dừng', 'neg', (g) => g === 'paused'],
  ['done', 'Xong khung', 'pos', (g) => g === 'done'],
  ['missing', 'Mất thư mục', 'neg', (g) => g === 'missing'],
];
/** Luôn hiện như mockup; Xong khung, Mất thư mục chỉ hiện khi có. */
const ALWAYS = new Set<ProjectFilter>(['all', 'web', 'running', 'waiting', 'paused']);

/** Bỏ dấu tiếng Việt để tìm "dat lich" ra "Đặt lịch". */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function ago(iso: string, now: Date): string {
  const min = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'vừa xong';
  if (min < 60) return `${min} phút trước`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} giờ trước`;
  const d = Math.round(h / 24);
  return d === 1 ? 'hôm qua' : `${d} ngày trước`;
}

const seg = (st: StepState | undefined) => `<span class="seg ${st ?? 'pending'}"></span>`;

function progress(p: ProjectSummary): string {
  if (!p.steps) return '<span class="muted">–</span>';
  const done = STEPS.filter((s) => p.steps![s] === 'done').length;
  const label = done === 4 ? 'Xong cả 4 bước' : done === 0 && p.status === 'new' ? 'Chưa bắt đầu' : `Bước ${stepNo(p)} · ${STEP_SHORT[STEPS[stepNo(p) - 1]!]}`;
  return `<div class="segs" role="img" aria-label="Xong ${done}/4 bước">${STEPS.map((s) => seg(p.steps![s])).join('')}</div><span class="small muted">${label}</span>`;
}

const btn = (action: string, id: string, text: string, cls = '', extra = '') => `<button type="button" class="${cls}" data-action="${action}" data-id="${esc(id)}"${extra}>${text}</button>`;

/** Bốn cột bàn giao: tiêu đề và nút dùng chung lưới 4 ô nên icon thẳng hàng với chữ. */
const HANDOVER: [string, string][] = [['rocket', 'Web'], ['cloud', 'GitHub'], ['down', 'ZIP'], ['file', 'HDSD']];
const handoverHead = () => `<span class="ho-grid ho-head">${HANDOVER.map(([, l]) => `<span>${l}</span>`).join('')}</span>`;

/** Bốn nút bàn giao theo mockup; chưa có thì tắt kèm lý do (Web, ZIP, HDSD có ở bước Build; GitHub ở màn GitHub). */
function handover(p?: ProjectSummary): string {
  const off = (name: string, label: string, why: string) => `<button type="button" class="ic sm" disabled title="${esc(why)}" aria-label="${esc(`${label}: ${why}`)}">${icon(name)}</button>`;
  const gh = p?.stats?.github;
  return `<span class="ho-grid">${[
    off('rocket', 'Mở web', 'Chưa có: web chạy được ở bước Build đủ chức năng'),
    gh ? `<button type="button" class="ic sm on" data-action="github" data-id="${esc(p!.id)}" title="Đã đẩy: ${esc(gh)} · mở màn GitHub" aria-label="GitHub: ${esc(gh)}">${icon('cloud')}</button>` : off('cloud', 'GitHub', 'Chưa có: đẩy GitHub ở màn GitHub'),
    off('down', 'Xuất ZIP', 'Chưa có: xuất ZIP ở bước Build đủ chức năng'),
    off('file', 'HDSD', 'Chưa có: HDSD viết ở bước Build đủ chức năng'),
  ].join('')}</span>`;
}

/** Menu "…": mở thư mục, gỡ khỏi danh sách (thư mục mất: khôi phục, tìm lại). */
function more(p: ProjectSummary): string {
  const items =
    p.status === 'missing'
      ? [p.hasBackup ? btn('restore', p.id, 'Khôi phục') : '', btn('relocate', p.id, 'Tìm lại'), btn('remove', p.id, 'Gỡ khỏi danh sách')]
      : [
          btn('open', p.id, 'Mở thư mục'),
          // Khung đã dựng xong: thêm skill từ skills.sh thẳng vào .claude/skills/ của khung, không dựng lại khung.
          ...(p.steps?.scaffold === 'done' ? [btn('addSkill', p.id, 'Thêm skill cho khung')] : []),
          btn('remove', p.id, 'Gỡ khỏi danh sách'),
        ];
  return `<details class="menu"><summary class="ic sm" aria-label="Thêm thao tác cho ${esc(p.name)}">${icon('more')}</summary><div class="menu-list">${items.join('')}</div></details>`;
}

/** Việc tiếp theo: liên kết mở màn duyệt, hoặc nút chạy. */
function nextAction(p: ProjectSummary): string {
  if (p.status === 'missing') return p.hasBackup ? btn('restore', p.id, 'Khôi phục', 'link') : '';
  if (p.status === 'paused' && p.pauseReason === 'review' && REVIEW[p.pauseScreen ?? '']) {
    return btn('review', p.id, REVIEW[p.pauseScreen!]![1], 'link', ` data-review="${esc(p.pauseScreen!)}"`);
  }
  if (p.status === 'paused' && p.pauseReason === 'tickets') return btn('review', p.id, 'Xem phiếu', 'link', ' data-review="M3"');
  if (p.status === 'paused' || p.status === 'failed') return btn('resume', p.id, `${icon('play')}Chạy tiếp`, 'sm');
  if (p.status === 'new') return btn('propose', p.id, `${icon('play')}${esc(p.next ?? 'Bắt đầu')}`, 'sm');
  if (p.status === 'done') return btn('build', p.id, esc(p.next ?? 'Build đủ chức năng'), 'link');
  return '';
}

const ORDER: Record<Group, number> = { waiting: 0, paused: 1, running: 2, missing: 3, done: 4 };
const tokensShort = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')} tr` : n >= 10_000 ? `${Math.round(n / 1000)} n` : num(n));
const ddmm = (iso: string) => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

/** 4 bước có nhãn: vạch màu theo trạng thái + tên bước. */
function stepper(p: ProjectSummary): string {
  if (!p.steps) return '<p class="small muted">Không đọc được tiến độ.</p>';
  return `<ol class="pstep" aria-label="Tiến độ 4 bước">${STEPS.map((s) => `<li class="${p.steps![s]}"><span class="bar"></span><span class="small">${STEP_SHORT[s]}</span></li>`).join('')}</ol>`;
}

/** Thẻ một dự án: đầu thẻ (tên, quy mô, trạng thái), nguồn/cách chạy/GitHub, 4 bước, số liệu, chân thẻ (thời gian, bàn giao, việc tiếp). */
function card(p: ProjectSummary, now: Date): string {
  const [tone, label] = statusChip(p);
  const st = p.stats;
  const name = p.status === 'missing' ? `<b>${esc(p.name)}</b>` : `<button type="button" class="name" data-action="open" data-id="${esc(p.id)}" title="Mở thư mục ${esc(p.dir)}">${esc(p.name)}</button>`;
  const tags = st
    ? [
        st.source ? `<span class="chip">${icon(st.source.kind === 'docs' ? 'file' : 'layers')}${esc(st.source.label)}</span>` : '',
        st.runMode ? `<span class="chip">${st.runMode === 'review' ? 'Có điểm duyệt' : 'Agent tự quyết'}</span>` : '',
        st.github ? `<span class="chip pos">${icon('branch')}${esc(st.github)}</span>` : '',
      ].join('')
    : '';
  const kv = (l: string, v: string) => `<div><dt>${l}</dt><dd class="num">${v}</dd></div>`;
  const stats = st
    ? `<dl class="pstats">${kv('Lần chạy', String(st.runs))}${kv('Token', tokensShort(st.tokens))}${kv('Task build', st.tasksTotal ? `${st.tasksDone} / ${st.tasksTotal}` : '–')}${kv('Đạt G4', st.g4Total ? `${st.g4Passed} / ${st.g4Total}` : '–')}</dl>`
    : '';
  return `<article class="pcard" data-tone="${tone}"><header class="pc-head"><span class="proj-ic">${icon('folder')}</span><div class="proj-t">${name}<div class="small muted">${esc(p.detail ?? 'Chưa phân tích')}</div></div><span class="chip soft ${tone}"><i class="dot"></i>${esc(label)}</span></header>
${tags ? `<div class="chips pc-tags">${tags}</div>` : ''}
${stepper(p)}
${stats}
<div class="pc-meta small muted"><span class="path" title="${esc(p.dir)}">${icon('folder')}${esc(p.dir)}</span><span class="when">${icon('clock')}Cập nhật ${ago(p.updatedAt, now)}${st ? ` · tạo ${ddmm(st.createdAt)}` : ''}</span></div>
<footer class="pc-foot">${handover(p)}<span class="row-actions">${nextAction(p)}${more(p)}</span></footer></article>`;
}

function tableView(shown: ProjectSummary[], now: Date): string {
  const rows = shown
    .map((p) => {
      const [tone, label] = statusChip(p);
      const name = p.status === 'missing' ? `<b>${esc(p.name)}</b>` : `<button type="button" class="name" data-action="open" data-id="${esc(p.id)}" title="Mở thư mục ${esc(p.dir)}">${esc(p.name)}</button>`;
      const run = p.lastRun ? `<span class="small muted block">${num(p.lastRun.tokens)} token</span>` : '';
      return `<tr><th scope="row"><div class="proj"><span class="proj-ic">${icon('folder')}</span><div class="proj-t">${name}<div class="small muted">${esc(p.detail ?? 'Chưa phân tích')}</div><div class="small muted path">${esc(p.dir)}</div></div></div></th>
<td><span class="chip soft ${tone}"><i class="dot"></i>${esc(label)}</span></td><td>${progress(p)}</td>
<td class="small">${ago(p.updatedAt, now)}${run}</td><td class="ho-cell">${handover(p)}</td><td class="next-cell"><div class="row-actions">${nextAction(p)}${more(p)}</div></td></tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="mt projects-t"><thead><tr><th scope="col">Dự án</th><th scope="col">Trạng thái</th><th scope="col">Tiến độ 4 bước</th><th scope="col">Cập nhật</th><th scope="col" class="ho-cell" aria-label="Bàn giao: Web, GitHub, ZIP, HDSD">${handoverHead()}</th><th scope="col" class="next-cell">Việc tiếp theo</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6" class="muted">Không có dự án khớp bộ lọc.</td></tr>'}</tbody></table></div>`;
}

export function renderProjects(list: ProjectSummary[], v: ProjectsViewState, now: Date): string {
  const head = (sub: string, extra = '') => `<div class="hd"><div><h1>Tất cả dự án</h1><p class="sub">${sub}</p></div><div class="acts">${extra}<button type="button" class="cta" data-action="new">${icon('plus')}Dự án mới</button></div></div>`;
  if (!list.length) {
    return `<section class="projects empty">${head('Chưa có dự án AIPSO nào trên máy.')}${box('Bắt đầu', 'folder', `<p>Chưa có dự án AIPSO nào trên máy. Bấm <b>Dự án mới</b> để bắt đầu từ tài liệu yêu cầu hoặc bộ tri thức.</p><button type="button" class="cta" data-action="new">${icon('plus')}Dự án mới</button>`)}</section>`;
  }
  const layout = v.layout ?? 'cards';
  const sort = v.sort ?? 'updated';
  const groups = new Map(list.map((p) => [p.id, groupOf(p)]));
  const count = (f: (g: Group) => boolean) => list.filter((p) => f(groups.get(p.id)!)).length;
  const n = { running: count((g) => g === 'running'), waiting: count((g) => g === 'waiting'), paused: count((g) => g === 'paused'), done: count((g) => g === 'done'), missing: count((g) => g === 'missing') };
  const tokens = list.reduce((a, p) => a + (p.stats?.tokens ?? 0), 0);
  const tasks = list.reduce((a, p) => [a[0]! + (p.stats?.tasksDone ?? 0), a[1]! + (p.stats?.tasksTotal ?? 0)], [0, 0]);
  const pushed = list.filter((p) => p.stats?.github).length;
  const sub = `${list.length} dự án trên máy · 0 web đang chạy · ${n.running} đang chạy · ${n.waiting} chờ bạn · ${n.paused} tạm dừng`;
  const band = kband([
    ['Dự án', String(list.length), n.missing ? `${n.missing} mất thư mục` : `${pushed} đã đẩy GitHub`],
    ['Đang chạy', String(n.running), 'đội Agent đang làm'],
    ['Chờ bạn', String(n.waiting), 'duyệt hoặc quyết phiếu'],
    ['Tạm dừng', String(n.paused), 'gồm lần chạy lỗi'],
    ['Xong khung', String(n.done), 'khung chạy được'],
    ['Task build', tasks[1] ? `${tasks[0]} / ${tasks[1]}` : '–', `${tokensShort(tokens)} token đã dùng`],
  ]);
  const pills = FILTERS.filter(([id, , , f]) => ALWAYS.has(id) || count(f) > 0)
    .map(([id, label, tone, f]) => {
      const off = id === 'web' ? ' disabled title="Chưa có: web chạy ở bước Build đủ chức năng"' : '';
      return `<button type="button" class="pill${tone ? ` dot-${tone}` : ''}" data-filter="${id}" aria-pressed="${v.filter === id}"${off}>${label} <b>${count(f)}</b></button>`;
    })
    .join('');
  const pass = FILTERS.find(([id]) => id === v.filter)?.[3] ?? (() => true);
  const q = fold(v.query.trim());
  const shown = list
    .filter((p) => pass(groups.get(p.id)!) && (!q || fold(p.name).includes(q) || fold(p.dir).includes(q) || fold(p.detail ?? '').includes(q)))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'vi') : sort === 'status' ? ORDER[groups.get(a.id)!] - ORDER[groups.get(b.id)!] || b.updatedAt.localeCompare(a.updatedAt) : b.updatedAt.localeCompare(a.updatedAt)));
  const sortSel = `<label class="psort"><span class="sr-only">Sắp xếp</span><select data-psort>${([['updated', 'Mới cập nhật'], ['status', 'Cần bạn trước'], ['name', 'Tên A–Z']] as const).map(([k, l]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const layoutSeg = `<span class="seg2" role="group" aria-label="Kiểu xem"><button type="button" data-layout="cards" aria-pressed="${layout === 'cards'}"${layout === 'cards' ? ' class="on"' : ''}>${icon('layers')}Thẻ</button><button type="button" data-layout="table" aria-pressed="${layout === 'table'}"${layout === 'table' ? ' class="on"' : ''}>${icon('list')}Bảng</button></span>`;
  const main = layout === 'table'
    ? box('Danh sách dự án', 'folder', tableView(shown, now), { body: 'flush', right: `<span class="small muted">${shown.length} / ${list.length} dự án</span>` })
    : shown.length ? `<div class="pcards">${shown.map((p) => card(p, now)).join('')}</div>` : box('Danh sách dự án', 'folder', '<p class="muted">Không có dự án khớp bộ lọc.</p>');
  // Cột phải: việc cần bạn, hoạt động gần đây, dự án đang ở bước nào.
  const need = list.filter((p) => ['waiting', 'paused', 'missing'].includes(groups.get(p.id)!)).sort((a, b) => ORDER[groups.get(a.id)!] - ORDER[groups.get(b.id)!]);
  const needBox = box('Cần bạn xử lý', 'bell', need.length
    ? need.map((p) => { const [tone, label] = statusChip(p); return `<div class="need"><span class="sic ${tone}">${icon(tone === 'blue' ? 'bell' : 'alert')}</span><div><b class="small">${esc(p.name)}</b><div class="small muted">${esc(label)}</div></div><span class="row-actions">${nextAction(p)}</span></div>`; }).join('')
    : `<p class="ok small">${icon('check')} Không có dự án nào chờ bạn.</p>`, { body: 'tight', right: `<span class="chip ${need.length ? 'warn' : 'pos'}">${need.length}</span>` });
  const recent = list.filter((p) => p.lastRun).sort((a, b) => b.lastRun!.at.localeCompare(a.lastRun!.at)).slice(0, 5);
  const RUN: Record<string, [string, string]> = { done: ['pos', 'xong'], running: ['blue', 'đang chạy'], paused: ['warn', 'tạm dừng'], failed: ['neg', 'lỗi'] };
  const recentBox = box('Hoạt động gần đây', 'clock', recent.length
    ? recent.map((p) => { const [t, l] = RUN[p.lastRun!.status] ?? ['', p.lastRun!.status]; return `<div class="ev2"><i class="dot ${t}"></i><span class="small"><b>${esc(p.name)}</b> · lần chạy ${l}</span><span class="small muted">${ago(p.lastRun!.at, now)}</span></div>`; }).join('')
    : '<p class="small muted">Chưa có lần chạy nào.</p>', { body: 'tight' });
  const atStep = [1, 2, 3, 4].map((i) => list.filter((p) => p.steps && p.status !== 'done' && p.status !== 'missing' && stepNo(p) === i).length);
  const stepRows = [...STEPS.map((s, i) => [STEP_SHORT[s], atStep[i]!] as const), ['Xong khung', n.done] as const];
  const max = Math.max(1, ...stepRows.map(([, c]) => c));
  const stepBox = box('Dự án theo bước', 'chart', `<ul class="hbars">${stepRows.map(([l, c]) => `<li><span class="small">${l}</span><span class="track"><span class="fill" data-w="${c ? Math.max(4, Math.round((c / max) * 100)) : 0}"></span></span><span class="num small">${c}</span></li>`).join('')}</ul>`, { body: 'tight' });
  return `<section class="projects">
${head(sub, layoutSeg)}
<section class="box mb">${band}</section>
<div class="toolbar"><div class="filters" role="group" aria-label="Lọc theo trạng thái">${pills}</div>
<div class="tools-r"><label class="search">${icon('search')}<span class="sr-only">Tìm dự án</span><input type="search" data-search placeholder="Tìm theo tên, chức năng…" value="${esc(v.query)}"></label>${sortSel}</div></div>
<div class="grid-side"><div class="stackv">${main}<p class="small muted">${icon('help')} Bấm tên dự án để mở thư mục. Mỗi dự án lưu lịch sử trong .aipso/ của chính nó và có bản sao lưu trên máy.</p></div>
<div class="stackv">${needBox}${recentBox}${stepBox}</div></div>
</section>`;
}
