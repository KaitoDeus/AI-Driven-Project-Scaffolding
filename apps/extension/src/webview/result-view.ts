// Màn M4 (Kết quả, UC-08) và khối duyệt thiết kế trên M3. Chỉ import kiểu để webview không phải gộp zod.
import type { ProjectView } from '@aipso/contracts';
import { avatar, icon } from './art.js';
import { box, kband } from './frame.js';
import { projectTabs, type ProjectTab } from './project-tabs.js';
import { esc } from './team-view.js';

/** Giống ARCH_LABEL và QUALITY_LABEL trong @aipso/contracts (test kiểm). */
export const ARCH_NAMES: Record<string, string> = {
  'mvc-layered': 'MVC phân lớp',
  'modular-monolith': 'Modular monolith',
  'modular-monolith-scale': 'Modular monolith sẵn sàng mở rộng ngang',
  'split-admin': 'Tách khu khách và khu quản trị',
  'event-driven': 'Hướng sự kiện trong ứng dụng',
  'state-machine': 'Máy trạng thái',
};
/** Giống CRITIC_KIND_LABEL và STRESS_LABEL trong @aipso/contracts (test kiểm). */
export const ISSUE_KIND_NAMES: Record<string, string> = { contradiction: 'Mâu thuẫn', missing: 'Thiếu', infeasible: 'Khó khả thi', unclear: 'Khó hiểu' };
export const STRESS_NAMES: Record<string, string> = { fits: 'Vừa kiến trúc', extend: 'Mở rộng, không sửa lõi', 'core-change': 'Phải sửa phần lõi' };
const SEVERITY_NAMES: Record<string, string> = { critical: 'nghiêm trọng', major: 'quan trọng', minor: 'nhỏ' };

export const CRITERIA_NAMES: Record<string, string> = {
  unambiguous: 'Đơn nghĩa',
  singular: 'Đơn nhất',
  verifiable: 'Kiểm chứng được',
  traceable: 'Truy vết được',
  complete: 'Đầy đủ',
};
const G1 = 85;
const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
const stripAnsi = (s: string) => s.replace(ANSI_RE, '');
const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const score = (n: number) => String(n).replace('.', ',');

/** Điểm chất lượng requirement (29148) và mẫu kiến trúc: dùng chung cho M3 (điểm duyệt) và M4. */
export function renderQuality(v: ProjectView): string {
  const r = v.review;
  if (!r) return '';
  // Phản biện tick thêm ghi ở criticReview; dữ liệu cũ để lỗ hổng trong review.issues.
  const issues = v.criticReview?.issues ?? r.issues ?? [];
  const tickets = v.criticReview?.ticketsOpened ?? r.ticketsOpened;
  const rows = Object.keys(CRITERIA_NAMES)
    .map((k) => {
      const n = (r.byCriterion as Record<string, number | undefined>)[k];
      return n === undefined
        ? `<tr><th scope="row">${esc(CRITERIA_NAMES[k] ?? k)}</th><td colspan="2" class="muted">Không áp dụng (không bật Agent Tiêu chí chấp nhận)</td></tr>`
        : `<tr><th scope="row">${esc(CRITERIA_NAMES[k] ?? k)}</th><td><meter min="0" max="100" value="${Math.max(0, Math.min(100, n))}" low="85" optimum="100">${score(n)}</meter></td><td>${score(n)}</td></tr>`;
    })
    .join('');
  return box('Chất lượng requirement', 'target', `<p class="muted small">Điểm do code chấm theo ISO/IEC/IEEE 29148, ngưỡng ${G1}.${v.criticReview || issues.length ? ' Agent Phản biện (AI) chỉ bắt lỗi nặng: mâu thuẫn, thiếu dữ liệu bắt buộc, trái tài liệu.' : ''}</p>
<table class="criteria"><tbody>${rows}</tbody></table>
${issues.length ? `<details open><summary>${issues.length} lỗ hổng AI tìm ra${tickets ? `, ${tickets} phiếu đã gửi Agent sở hữu` : ''}</summary><ul>${issues.slice(0, 30).map((x) => `<li><span class="chip ${x.severity === 'critical' ? 'missing' : ''}">${esc(ISSUE_KIND_NAMES[x.kind] ?? x.kind)} · ${esc(SEVERITY_NAMES[x.severity] ?? x.severity)}</span> <code>${esc(x.target)}</code> ${esc(x.message)}</li>`).join('')}</ul></details>` : ''}
${r.findings.length ? `<details><summary>${r.findings.length} chỗ code chấm ghi nhận</summary><ul>${r.findings.slice(0, 30).map((f) => `<li>${esc(f.message)}</li>`).join('')}</ul></details>` : ''}`, { cls: 'quality', right: `<span class="chip ${r.score >= G1 ? 'ok' : 'missing'}">${score(r.score)}/100 · G1 ${r.score >= G1 ? 'đạt' : 'chưa đạt'}</span>` });
}

export function renderArchitecture(v: ProjectView): string {
  const a = v.architecture;
  if (!a) return '';
  // Kết luận Phản biện khi thử xếp chức năng lộ trình vào kiến trúc (FR-55).
  const stress = (name: string) => {
    const x = v.archReview?.items.find((i) => i.name === name);
    if (!x) return '';
    const core = x.coreChanges.map((c) => `${c.target}: ${c.change}`).join('; ');
    return ` <span class="chip ${x.verdict === 'core-change' ? 'missing' : 'ok'}">${esc(STRESS_NAMES[x.verdict] ?? x.verdict)}</span>${core ? ` <span class="muted">${esc(core)}</span>` : ''}`;
  };
  const top = [...a.scores].sort((x, y) => y.score - x.score).slice(0, 3);
  const modules = a.modules
    .map((m) => `<tr><th scope="row"><code>${esc(m.id)}</code> ${esc(m.name)}</th><td>${m.requirements.length}</td><td>${m.entities.length}</td><td>${m.dependsOn.length ? m.dependsOn.map((d) => `<code>${esc(d)}</code>`).join(' ') : '–'}</td></tr>`)
    .join('');
  return box(`Kiến trúc: ${esc(ARCH_NAMES[a.pattern] ?? a.pattern)}`, 'layers', `<ul class="scores">${top.map((s) => `<li><b>${esc(ARCH_NAMES[s.pattern] ?? s.pattern)}</b> ${s.score} điểm <span class="muted">${esc(s.reasons.join('; '))}</span></li>`).join('')}</ul>
<div class="scroll"><table><thead><tr><th scope="col">Module</th><th scope="col">Requirement</th><th scope="col">Entity</th><th scope="col">Phụ thuộc</th></tr></thead><tbody>${modules}</tbody></table></div>
${a.roadmap.length ? `<h3>Lộ trình giai đoạn sau (chừa chỗ)</h3><ul>${a.roadmap.map((r) => `<li><b>${esc(r.name)}</b> <span class="muted">${esc(r.plan)}</span>${stress(r.name)}</li>`).join('')}</ul>` : ''}
<p class="muted small">Hợp đồng chung <code>${esc(a.contractHash)}</code></p>`, { cls: 'arch' });
}

/** Khối điểm duyệt thiết kế trên M3 (chế độ "Có điểm duyệt"). */
export function renderDesignReview(v: ProjectView): string {
  return `<section class="approve"><p class="note" role="status">Thiết kế xong. Xem mẫu kiến trúc và các module, rồi duyệt để dựng khung.</p>
${renderArchitecture(v)}
<button type="button" class="primary big" data-action="design.approve">Duyệt thiết kế và dựng khung</button></section>`;
}

/** Thư mục khung = thư mục dự án + thư mục con mang tên dự án (dùng đúng dấu phân cách của đường dẫn). */
export function khungDir(dir: string, outDir: string): string {
  if (outDir === '.') return dir;
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${outDir}`;
}

/** Giống G3_STEP_LABEL trong @aipso/contracts (test kiểm); webview không nạp mã chạy của contracts. */
export const G3_STEP_NAMES: Record<string, string> = { install: 'Cài thư viện', lint: 'Lint', typecheck: 'Kiểm kiểu', build: 'Build', test: 'Unit test', health: 'Health (backend + PostgreSQL)' };

/** Khối "Chạy thử khung (G3)" trên M4: 6 bước, bước lỗi kèm log cuối, các lần Agent sửa khung sửa kèm nguồn file. */
export function renderG3(v: ProjectView): string {
  const g = v.g3;
  if (!g) return '';
  const ok = g.status === 'passed';
  const steps = g.steps
    .map((st) => `<li class="g3-step ${st.ok ? 'ok' : 'bad'}"><span class="chip ${st.ok ? 'ok' : 'missing'}">${st.ok ? 'Đạt' : 'Lỗi'}</span> ${esc(G3_STEP_NAMES[st.id] ?? st.id)} <span class="muted">${(st.ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây</span>${st.ok ? '' : `<pre class="log">${esc(stripAnsi(st.tail).split('\n').slice(-15).join('\n'))}</pre>`}</li>`)
    .join('');
  const fixes = g.fixes.length
    ? `<details><summary>${g.fixes.length} vòng sửa của Agent sửa khung</summary><ul>${g.fixes
        .map((f) => `<li>Vòng ${f.round}: ${esc(f.summary || 'không có mô tả')}${f.reverted ? ` <span class="chip missing">Đã hoàn tác: ${esc(f.reverted)}</span>` : ''}<ul>${f.files
          .map((x) => `<li><code>${esc(x.path)}</code> · ${x.origin === 'template' ? '[lỗi mẫu AIPSO] mẫu stack pack' : 'sinh từ thiết kế, đã mở phiếu cho Thiết kế module'}</li>`)
          .join('')}</ul></li>`)
        .join('')}</ul></details>`
    : '';
  const design = g.designIssue ? `<p class="note">Lỗi do thiết kế, đã gửi phiếu cho Thiết kế module: ${esc(g.designIssue)}</p>` : '';
  const patches = g.patchesApplied.length ? `<p class="muted">Đã áp lại ${g.patchesApplied.length} bản vá lưu từ lần trước.</p>` : '';
  return box('Chạy thử khung (G3)', 'monitor', `<p class="small muted">${g.rounds} vòng sửa · frontend :3000 · backend :4000/api/health · PostgreSQL :5432</p>
<ul class="g3-steps">${steps}</ul>${patches}${design}${fixes}`, { cls: 'g3', right: `<span class="chip ${ok ? 'ok' : 'missing'}">G3 chạy thật ${ok ? 'đạt' : 'chưa đạt'}</span>` });
}

export function renderResult(v: ProjectView | null, tab: ProjectTab = 'overview'): string {
  if (!v) return '<p class="muted">Chưa chọn dự án. Mở "Dự án" và bấm việc cần làm tiếp của một dự án.</p>';
  const s = v.scaffold;
  if (!s) {
    return `<div class="hd"><div><h1>${esc(v.name)}</h1><p class="sub">"${esc(v.name)}" chưa có khung project. Đội Agent dựng khung sau khi phân tích và thiết kế xong.</p></div></div><button type="button" data-screen="M3">${icon('users')}Xem Đội Agent</button>`;
  }
  // G3 gồm kiểm tĩnh (Validator) và chạy thật (g3); chưa chạy thật thì chỉ tính kiểm tĩnh.
  const ok = s.validator.errors === 0 && (!v.g3 || v.g3.status === 'passed');
  const parts = v.build?.parts ?? [];
  const built = parts.some((p) => p.part === '_integration');
  const status = built
    ? `<span class="chip ok">${icon('check')}Web đã build xong</span>`
    : `<span class="chip ${ok ? 'ok' : 'missing'}">G3 ${ok ? 'đạt' : 'chưa đạt'}</span>`;
  const sub = `Khung project đã ghi vào <code>${esc(khungDir(v.dir, s.outDir))}</code> · ${num(s.counts.requirements)} requirement · ${num(s.counts.modules)} module · Validator ${s.validator.errors} lỗi, ${s.validator.warnings} cảnh báo${v.g3 ? ` · chạy thật: ${v.g3.status === 'passed' ? 'đạt' : 'chưa đạt'}` : ''}`;
  const toolbar = `<div class="acts">
<button type="button" data-action="result.folder">${icon('folder')}Mở thư mục</button>
<button type="button" data-action="result.prompt">${icon('file')}PROMPT.md</button>
<button type="button" data-action="result.report">${icon('files')}Báo cáo khung</button></div>`;
  const skills = s.skills?.length ? box('Skill thêm từ skills.sh', 'files', `<ul>${s.skills.map((x) => `<li><code>${esc(x.id)}</code> · ${x.ok ? `đã cài ${x.files} file` : `không cài: ${esc(x.problem ?? '')}`}</li>`).join('')}</ul>`) : '';
  const issues = (s.validator.issues.length ? box('Ghi chú của Validator', 'alert', `<details${ok ? '' : ' open'}><summary>${s.validator.issues.length} ghi chú</summary><ul>${s.validator.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>`) : '') + skills;
  const head = `<div class="hd"><div><h1>${esc(v.name)} ${status}</h1><p class="sub">${sub}</p></div>${toolbar}</div>
${projectTabs(tab)}`;
  if (tab === 'files') return `<div class="result">${head}${renderFiles(v)}</div>`;
  if (tab === 'config') return `<div class="result">${head}${renderConfig(v)}</div>`;
  const lower = [renderUi(v), renderDocs(v)].filter(Boolean);
  return `<div class="result">
${head}
<div class="m4-top">${renderHero(v, built, ok)}${renderBuild(v)}</div>
<div class="grid-3 mb">${renderSteps(v, ok)}${renderModules(v)}${renderG3(v)}</div>
${renderParts(v)}
${lower.length ? `<div class="m4-lower mb">${lower.join('')}</div>` : ''}
<div class="stackv">${issues}${renderQuality(v)}${renderArchitecture(v)}</div>
</div>`;
}

/** Tab File: tài liệu chính trong thư mục khung, mỗi file một nút mở trong editor. */
function renderFiles(v: ProjectView): string {
  const files = v.files ?? [];
  const what: Record<string, string> = {
    'PROMPT.md': 'Prompt một lần cho Coding Agent',
    'CLAUDE.md': 'Quy tắc tổng, stack, bảng mặc định',
    'PROCESS.md': 'Quy trình mỗi task',
    'DECISIONS.md': 'Giả định Agent tự quyết',
    'HISTORY.md': 'Lịch sử build',
    'BAO-CAO-KHUNG.md': 'Báo cáo khung, G3',
    'README.md': 'Cài đặt và chạy',
    'docs/TASKS.md': 'Danh sách task theo module',
    'docs/HDSD.md': 'Hướng dẫn sử dụng web',
  };
  const rows = files
    .map((f) => `<li><button type="button" class="file" data-file="${esc(f)}">${icon('file')}<span><b>${esc(f)}</b>${what[f] ? `<span class="small muted block">${esc(what[f]!)}</span>` : ''}</span></button></li>`)
    .join('');
  return `<section class="card"><div class="card-head"><h2>${icon('files')}Tài liệu trong khung</h2><span class="small muted">Bấm để mở trong editor</span></div>${rows ? `<ul class="file-list">${rows}</ul>` : '<p class="muted">Chưa có tài liệu nào.</p>'}</section>`;
}

/** Tab Cấu hình: cách chạy của dự án (input/run-options.json); lưu áp dụng cho lần chạy sau. */
function renderConfig(v: ProjectView): string {
  const o = v.options ?? { runMode: 'auto' as const, workers: 3, buildAfterScaffold: false };
  const radio = (value: string, label: string, hint: string) =>
    `<label class="opt"><input type="radio" name="runMode" value="${value}"${o.runMode === value ? ' checked' : ''}><span><b>${label}</b><span class="small muted block">${hint}</span></span></label>`;
  return `<section class="card config"><div class="card-head"><h2>${icon('gear')}Cách chạy</h2><span class="small muted">Áp dụng cho lần chạy sau</span></div>
<form data-form="options">
<fieldset class="runmode"><legend>Kiểu chạy</legend>${radio('auto', 'Agent tự quyết', 'Làm lại đến khi đạt, phiếu còn lại sau 2 vòng được ghi nhận')}${radio('review', 'Có điểm duyệt', 'Dừng chờ bạn duyệt chức năng, thiết kế, giao diện')}</fieldset>
<label class="field"><span><b>Số worker</b><span class="small muted block">Số việc chạy cùng lúc; build song song dùng số này</span></span><input type="number" name="workers" min="1" max="6" value="${o.workers}"></label>
<label class="field check"><input type="checkbox" name="buildAfterScaffold"${o.buildAfterScaffold ? ' checked' : ''}><span><b>Xong khung thì build luôn</b><span class="small muted block">Không cần bấm "Build đủ chức năng"</span></span></label>
<button type="button" class="primary" data-action="options.save">${icon('check')}Lưu cấu hình</button>
</form></section>`;
}

/** Khối chính trên M4: web đã build thì địa chỉ + Mở website; chưa build thì số liệu khung (dải KPI) và cổng. */
function renderHero(v: ProjectView, built: boolean, ok: boolean): string {
  const s = v.scaffold!;
  const parts = v.build?.parts ?? [];
  const chip = (g: string, st: boolean | null) => `<span class="chip ${st ? 'pos' : st === false ? 'neg' : ''}">${st ? icon('check') : ''}${g} ${st ? 'đạt' : st === false ? 'chưa đạt' : 'chưa'}</span>`;
  const gates = [
    chip('G1', v.review ? v.review.score >= G1 : null),
    chip('G2', v.architecture ? true : null),
    chip('G3', ok),
    chip('G4', parts.length ? parts.every((p) => p.g4.passed) && built : null),
  ].join('');
  if (built) {
    return box('Web đã build xong', 'rocket', `<p class="url mono">http://localhost:3000</p>
<p class="small muted">"Mở website" bật database, chạy backend và frontend trong terminal của editor, chờ health check rồi mở trình duyệt.</p>
<button type="button" class="cta" data-action="build.openWebsite">${icon('rocket')}Mở website</button>
${kband([['Hướng dẫn sử dụng', 'docs/HDSD.md'], ['Database', 'PostgreSQL 16'], ['Cổng', 'web 3000 · API 4000']])}`, { cls: 'hero2', right: gates });
  }
  const tiles = kband([
    ['Requirement', num(s.counts.requirements)],
    ['Module', num(s.counts.modules)],
    ['Bảng dữ liệu', num(s.counts.entities)],
    ['API', num(s.counts.endpoints)],
    ['Trang', num(s.counts.pages)],
    ['File khung', num(s.files)],
  ]);
  return box('Khung project chạy được', 'box', tiles, {
    cls: 'hero2',
    body: 'flush',
    right: gates,
    foot: `${icon('alert')}${v.g3?.status === 'passed' ? 'Đã chạy thử đạt G3. ' : 'Chưa chạy thử G3. '}Bước tiếp theo: build đủ chức năng ở khối bên cạnh, hoặc mở PROMPT.md để build bằng Claude Code.`,
  });
}

/** Thẻ "Module": module của kiến trúc theo thứ tự, số requirement và bảng. */
function renderModules(v: ProjectView): string {
  const a = v.architecture;
  if (!a?.modules.length) return '';
  const rows = a.modules
    .map((m) => `<div class="mod"><code class="b">mod/${esc(m.id)}</code><span class="small muted ell">${m.requirements.length} requirement · ${esc(m.entities.join(', ') || 'không có bảng')}</span></div>`)
    .join('');
  return box('Module', 'layers', `${rows}<p class="small muted">Nền tảng T01–T03 làm trước, Tích hợp + HDSD làm sau cùng.</p>`, { body: 'tight', right: '<span class="small muted">theo thứ tự phụ thuộc</span>' });
}

/** Thẻ "Tài liệu khung": vài file chính, bấm mở; đủ danh sách ở tab File. */
function renderDocs(v: ProjectView): string {
  const files = (v.files ?? []).filter((f) => ['PROMPT.md', 'docs/TASKS.md', 'BAO-CAO-KHUNG.md', 'README.md', 'DECISIONS.md', 'docs/HDSD.md'].includes(f)).slice(0, 5);
  if (!files.length) return '';
  return box('Tài liệu khung', 'files', `<ul class="file-list compact">${files.map((f) => `<li><button type="button" class="file" data-file="${esc(f)}">${icon('file')}<code>${esc(f)}</code></button></li>`).join('')}</ul>`, { body: 'tight', right: '<button type="button" class="link small" data-ptab="files">Tab File</button>' });
}

/** Thẻ "Kết quả các bước": phân tích, kiến trúc, dựng khung, build. */
function renderSteps(v: ProjectView, ok: boolean): string {
  const s = v.scaffold!;
  const parts = v.build?.parts ?? [];
  const passed = parts.filter((p) => p.g4.passed).length;
  const row = (k: string, val: string, tone = '') => `<div class="kv"><span>${k}</span><b class="${tone}">${val}</b></div>`;
  return box('Kết quả các bước', 'check', `${row('Phân tích · requirements', `${num(s.counts.requirements)} yêu cầu`)}
${row('Kiến trúc · module', `${num(s.counts.modules)} module`)}
${row('Dựng khung · G3', ok ? 'Đạt' : 'Chưa đạt', ok ? 'ok' : 'neg')}
${row('Build · G4', parts.length ? `${passed} / ${parts.length} phần đạt` : 'Chưa build', parts.length && passed === parts.length ? 'ok' : 'muted')}`, { body: 'tight' });
}

const PART_NAME: Record<string, string> = { _foundation: 'Nền tảng', _integration: 'Tích hợp' };
const range = (ts: string[]) => (ts.length > 1 ? `${ts[0]}–${ts.at(-1)}` : (ts[0] ?? ''));

/** Bảng kết quả build từng phần (G4, vòng sửa, commit, token) và dựng lại khung. */
function renderParts(v: ProjectView): string {
  const parts = v.build?.parts ?? [];
  if (!parts.length) return '';
  const rows = parts
    .map(
      (p) =>
        `<tr><th scope="row">${esc(PART_NAME[p.part] ?? `Module ${p.part}`)}</th><td>${esc(range(p.tasks))}</td><td><span class="chip ${p.g4.passed ? 'ok' : 'missing'}">G4 ${p.g4.passed ? 'đạt' : 'trượt'}</span></td><td class="num">${p.rounds}</td><td><code>${esc(p.commit.slice(0, 7))}</code>${p.branch ? ` <span class="muted">${esc(p.branch)}</span>` : ''}</td><td class="num" title="${esc(`Tổng ${num(p.tokensIn + p.tokensOut)} token, trong đó ${num(p.cacheReadTokens ?? 0)} đọc lại từ cache`)}">${num(p.tokensIn - (p.cacheReadTokens ?? 0) + p.tokensOut)}${p.freshSessions ? ` <span class="small muted">${p.freshSessions} phiên mới</span>` : ''}</td></tr>`,
    )
    .join('');
  return box('Build từng phần', 'branch', `<div class="table-wrap"><table class="mt"><thead><tr><th scope="col">Phần</th><th scope="col">Task</th><th scope="col">G4</th><th scope="col">Vòng sửa</th><th scope="col">Commit</th><th scope="col">Token mới</th></tr></thead><tbody>${rows}</tbody></table></div>
<details class="bb-pad"><summary>Dựng lại khung</summary><p class="muted">Đề hoặc thiết kế đổi thì khung phải dựng lại; việc này ghi đè code đã build (vẫn còn trong lịch sử git).</p><button type="button" class="danger" data-action="build.rescaffold">Dựng lại khung (ghi đè code đã build)</button></details>`, { cls: 'parts mb', body: 'flush', right: '<span class="small muted">G4 + commit mỗi phần</span>' });
}

/** Khối "Build đủ chức năng" trên M4 (UC-19): chọn Lần lượt/Song song rồi bấm build; viền cam như mockup. */
export function renderBuild(v: ProjectView): string {
  if (v.g3?.status !== 'passed') {
    return box('Build đủ chức năng', 'rocket', '<p class="muted">Khung cần qua G3 chạy thật trước khi build đủ chức năng.</p>');
  }
  const b = v.build ?? { request: null, parts: [], workers: 3 };
  // Đã có phần Tích hợp đạt G4 là build xong: không hiện "Build tiếp" (bấm cũng không còn phần nào để làm).
  if (b.parts.some((p) => p.part === '_integration' && p.g4.passed)) {
    return box('Build đủ chức năng', 'rocket', `<p><span class="chip ok">Đã build xong</span> ${b.parts.length} phần đạt G4.</p>
<p class="small muted">Đổi đề hoặc thiết kế thì dựng lại khung ở mục "Build từng phần" rồi build lại.</p>`, { cls: 'build-card2', right: avatar('build', 24) });
  }
  const mode = b.request?.mode ?? 'sequential';
  const radio = (value: string, label: string, hint: string) =>
    `<label class="opt"><input type="radio" name="buildMode" value="${value}"${mode === value ? ' checked' : ''}><span><b>${label}</b><span class="muted small">${hint}</span></span></label>`;
  return box('Build đủ chức năng', 'rocket', `<fieldset class="build-mode"><legend>Cách build</legend>${radio('sequential', 'Lần lượt', 'Một module mỗi lúc trên nhánh chính')}${radio('parallel', `Song song (${b.workers} worker)`, 'Mỗi module một git worktree, ghép lần lượt')}</fieldset>
<button type="button" class="cta big" data-action="build.start">${icon('play')}${b.parts.length ? 'Build tiếp' : 'Build đủ chức năng'}</button>
<p class="small muted">Nền tảng → từng module (BE + FE, G4 + commit; trượt thì hoàn tác) → tích hợp và hướng dẫn sử dụng.</p>`, { cls: 'accent build-card2', right: avatar('build', 24) });
}

/** Khối giao diện trên M4: ảnh trang đầu của hướng đã chọn, trạng thái duyệt, mở M11. */
export function renderUi(v: ProjectView): string {
  const ui = v.ui;
  if (!ui?.chosen) return '';
  const first = ui.pages.find((p) => p.direction === ui.chosen);
  const path = first?.check.shots.find((x) => x.w === 1440)?.path;
  const src = path ? v.uiShots?.[path] : undefined;
  const name = ui.directions.find((d) => d.id === ui.chosen)?.name ?? ui.chosen;
  return box(`${v.uiApproved ? 'Giao diện đã duyệt' : 'Giao diện chờ duyệt'}: ${esc(name)}`, 'eye', `${src ? `<img src="${esc(src)}" alt="Trang ${esc(first!.id)} ở 1440 px">` : ''}
<p class="muted small">${ui.pages.filter((p) => p.direction === ui.chosen).length} trang mockup.</p>`, { cls: 'ui-block', right: '<button type="button" class="link small" data-screen="M11">Xem bản lớn</button>' });
}
