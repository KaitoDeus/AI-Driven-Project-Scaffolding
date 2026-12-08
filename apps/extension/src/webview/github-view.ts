// Màn M5 (GitHub) theo mockup docs/mockups/extension/M5.png. Chỉ import kiểu để webview không phải gộp zod.
import type { GithubView } from '@aipso/contracts';
import { avatar, icon } from './art.js';
import { box } from './frame.js';
import { projectTabs } from './project-tabs.js';
import { esc } from './team-view.js';

function ago(iso: string, now: Date): string {
  const min = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'vừa xong';
  if (min < 60) return `${min} phút`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} giờ` : `${Math.round(h / 24)} ngày`;
}

/** Công tắc bấm được (lưu input/github-options.json). */
const toggle = (label: string, key: 'autoPush' | 'pushModuleBranches', on: boolean, hint: string, busy: boolean) =>
  `<div class="row-opt"><span><b>${esc(label)}</b><span class="small muted">${esc(hint)}</span></span><button type="button" class="switch${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-gh-opt="${key}" aria-label="${esc(label)}"${busy ? ' disabled' : ''}></button></div>`;
/** Mục luôn bật (không tắt được): chip khóa, không giả là công tắc bấm được. */
const fixed = (label: string, hint: string) =>
  `<div class="row-opt"><span><b>${esc(label)}</b><span class="small muted">${esc(hint)}</span></span><span class="chip lock-c">${icon('lock')}Luôn bật</span></div>`;

/** Topics mặc định khi người dùng chưa đặt (khớp TOPICS trong github/push.ts). */
const DEFAULT_TOPICS = ['aipso-generated', 'react', 'nestjs', 'postgresql', 'prisma', 'typescript'];
const hhmm = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Avatar commit theo loại việc: khung (Scaffold), build/ghép (Build), còn lại Agent tổng. */
function commitAgent(subject: string): string {
  if (/^chore: khung/.test(subject)) return 'scaffold';
  if (/^(feat|merge|chore\(build\)|chore\(shared\))/.test(subject)) return 'build';
  return 'orchestrator';
}

export function renderGithub(v: GithubView | null, now: Date): string {
  if (!v?.project) return '<p class="card muted">Chưa chọn dự án. Mở "Dự án" và chọn một dự án đã dựng khung.</p>';
  if (!v.project.khungDir) return `<section class="gh"><div class="hd"><div><h1>${icon('branch')} GitHub</h1><p class="sub">${esc(v.project.name)}</p></div></div><p class="note" role="status">Chưa có khung project. Đẩy GitHub dùng được sau bước Dựng khung (bước 3).</p></section>`;
  const r = v.record;
  const title = r ? `${r.owner}/${r.name}` : (v.repoName ?? 'repo-aipso');
  const g = v.git;
  const sub = [
    r ? `Đã đẩy ${ago(r.pushedAt, now)} trước` : 'Chưa đẩy lên GitHub',
    g ? `nhánh <code>${esc(g.branch)}</code>${g.dirty ? ` · ${g.dirty} file chưa commit` : ''}` : 'thư mục khung chưa có git',
    v.scan ? (v.scan.ok ? 'quét bí mật sạch' : `<span class="neg">quét bí mật: ${v.scan.findings.length} phát hiện</span>`) : null,
    'đăng nhập bằng tài khoản GitHub của VS Code',
  ].filter(Boolean).join(' · ');
  const busy = !!v.busy;
  const acts = `<button type="button" data-gh="refresh"${busy ? ' disabled' : ''}>${icon('refresh')}Đồng bộ</button>
<button type="button" data-gh="open"${r ? '' : ' disabled title="Chưa đẩy lên GitHub"'}>${icon('ext')}Mở trên GitHub</button>
<button type="button" class="cta" data-gh="push"${busy ? ' disabled' : ''}>${icon('upload')}Đẩy lên GitHub</button>`;
  const notes = [
    v.busy ? `<p class="note" role="status">${esc(v.busy)}…</p>` : '',
    v.error ? `<p class="error" role="alert">${esc(v.error)}</p>` : '',
    v.notice ? `<p class="note ok" role="status">${esc(v.notice)}</p>` : '',
    v.scan && !v.scan.ok ? box('Bí mật cần xử lý trước khi đẩy', 'alert', `<ul>${v.scan.findings.slice(0, 20).map((f) => `<li><code>${esc(f)}</code></li>`).join('')}</ul>`, { cls: 'accent mb' }) : '',
  ].join('');
  const checkOf = (name: string) => v.checks.find((c) => c.branch === name);
  const checkCell = (name: string) => {
    const c = checkOf(name);
    if (c) return `<span class="chip ${c.g4 ? 'pos' : 'neg'}">${c.g4 ? icon('check') : ''}G4 ${c.g4 ? 'đạt' : 'trượt'}${c.rounds ? ` · ${c.rounds} vòng sửa` : ''}</span>`;
    if (name === g?.branch && v.checks.length) return `<span class="chip pos">${icon('check')}G4 sau mỗi lần ghép</span>`;
    return '<span class="muted small">–</span>';
  };
  const worker = (name: string) => (name.startsWith('mod/') ? `${avatar('build', 20)}<span>@build</span>` : `${avatar('orchestrator', 20)}<span>@lead</span>`);
  const gone = g ? v.checks.filter((c) => !g.branches.some((b) => b.name === c.branch)) : [];
  const state = (b: { current: boolean; merged: boolean }) => (b.current ? '<span class="chip">Nhánh hiện tại</span>' : b.merged ? '<span class="chip pos">Đã ghép vào main</span>' : '<span class="chip warn">Chưa ghép</span>');
  const branches = g
    ? `<div class="table-wrap"><table class="mt"><thead><tr><th scope="col">Nhánh</th><th scope="col">Worker</th><th scope="col">Kiểm tra</th><th scope="col" class="right">Commit</th><th scope="col" class="right">Trạng thái</th></tr></thead><tbody>${g.branches
        .map((b) => `<tr><td><code><b>${esc(b.name)}</b></code></td><td><span class="who">${worker(b.name)}</span></td><td>${checkCell(b.name)}</td><td class="right num">${b.commits}</td><td class="right">${state(b)}</td></tr>`)
        .join('')}${gone
        .map((c) => `<tr class="gone"><td><code>${esc(c.branch)}</code></td><td><span class="who">${worker(c.branch)}</span></td><td>${checkCell(c.branch)}</td><td class="right"><code class="hash">${esc(c.commit)}</code></td><td class="right muted small">Đã ghép, đã xóa nhánh</td></tr>`)
        .join('')}</tbody></table></div>`
    : `<div class="bb-pad"><p>Thư mục khung <code>${esc(v.project.khungDir)}</code> chưa có git.</p><button type="button" data-gh="init"${busy ? ' disabled' : ''}>${icon('branch')}Khởi tạo git</button> <span class="small muted">Tạo nhánh main và commit đầu toàn bộ khung. Bấm Đẩy lên GitHub cũng tự khởi tạo.</span></div>`;
  const commits = g?.commits.length
    ? `<ul class="commits">${g.commits.map((c) => `<li>${avatar(commitAgent(c.subject), 24)}<span class="subj"><span class="ell block">${esc(c.subject)}</span><span class="small muted">${ago(c.at, now)} trước</span></span><code class="hash small">${esc(c.hash)}</code></li>`).join('')}</ul>`
    : '<p class="muted small">Chưa có commit.</p>';
  const last = r
    ? `<dl class="kband" data-n="3"><div class="kb-i"><dt>Lúc</dt><dd class="v2">${hhmm(r.pushedAt)}</dd></div><div class="kb-i"><dt>Đẩy</dt><dd class="v2"><code>${esc(r.branch)} · ${esc(r.commit)}</code></dd></div><div class="kb-i"><dt>Quét bí mật</dt><dd class="v2 ${v.scan && !v.scan.ok ? 'neg' : 'ok'}">${v.scan ? `${v.scan.findings.length} phát hiện` : '0 phát hiện'}</dd></div></dl>`
    : '<p class="small muted">Chưa đẩy lần nào. Bấm Đẩy lên GitHub: quét bí mật, hỏi xác nhận, tạo repo riêng tư rồi đẩy.</p>';
  const clone = r ? `gh repo clone ${r.owner}/${r.name}` : 'Chưa có repo';
  const o = v.options;
  const mainBranches = (g?.branches ?? []).filter((b) => !b.name.startsWith('mod/')).map((b) => b.name);
  const pick = o.branch && mainBranches.includes(o.branch) ? o.branch : g?.branch;
  const topics = o.topics.length ? o.topics : DEFAULT_TOPICS;
  const kho = `<form data-form="gh-config" class="gh-config">
<label class="field2"><span>Tên repo</span><input name="repoName" value="${esc(r ? r.name : (v.repoName ?? ''))}" maxlength="50" spellcheck="false" autocomplete="off" aria-describedby="repo-hint"${r ? ' disabled' : ''}><span id="repo-hint" class="small muted">${r ? 'Đã tạo repo, đổi tên trên GitHub rồi bấm Đồng bộ.' : 'Chữ thường, số, "-", kết thúc bằng -aipso. Chỉ đổi được trước lần đẩy đầu.'}</span></label>
<div class="row2"><label class="field2"><span>Nhánh chính</span><select name="branch"${mainBranches.length ? '' : ' disabled'}>${mainBranches.map((b) => `<option value="${esc(b)}"${b === pick ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
<div class="field2"><span>Tài khoản</span><span class="small"><i class="dot pos"></i> Đăng nhập VS Code</span></div></div>
<label class="field2"><span>Chủ đề (topics)</span><input name="topics" value="${esc(topics.join(', '))}" spellcheck="false" autocomplete="off" aria-describedby="topics-hint"><span id="topics-hint" class="small muted">Cách nhau bằng dấu phẩy; chữ thường, số, "-".</span></label>
<div class="chips">${topics.map((t) => `<span class="chip blue">${esc(t)}</span>`).join('')}</div>
<button type="button" class="sm" data-gh="config"${busy ? ' disabled' : ''}>${icon('check')}Lưu cấu hình kho</button></form>`;
  const nBranches = g?.branches.length ?? 0;
  const nCommits = g?.branches.find((b) => b.current)?.commits ?? 0;
  const sub2 = `<code>${esc(title)}</code>${g ? ` · ${nCommits} commit · ${nBranches} nhánh` : ''} · ${sub}`;
  return `<section class="gh">
<div class="hd"><div><h1>GitHub <span class="chip lock-c">${icon('lock')}Riêng tư</span></h1><p class="sub">${sub2}</p></div><div class="acts">${acts}</div></div>
${projectTabs('github')}
${notes}
<div class="grid-side"><div class="stackv">
${box('Nhánh', 'branch', branches, { body: 'flush', right: '<span class="small muted">mỗi module một nhánh, ghép theo thứ tự phụ thuộc</span>' })}
${box('Commit gần đây', 'git', commits, { body: 'tight' })}
${box('Lần đẩy gần nhất', 'upload', last, { body: r ? 'flush' : '', right: r ? `<span class="chip pos">${icon('check')}Thành công</span>` : '' })}
</div><div class="stackv">
${box('Cấu hình đẩy', 'sliders', `${toggle('Tự đẩy sau khi build xong', 'autoPush', o.autoPush, 'Build đủ chức năng xong, mọi phần đạt G4 thì tự đẩy', busy)}
${toggle('Đẩy cả nhánh module', 'pushModuleBranches', o.pushModuleBranches, 'Đẩy thêm các nhánh mod/* còn trên máy', busy)}
${fixed('Commit sau mỗi task', 'Agent tổng commit, không để Agent tự commit')}
${fixed('Quét bí mật trước khi đẩy', 'Có phát hiện thì dừng, không đẩy')}
${fixed('Repo riêng tư', 'Tạo repo ở chế độ private')}`, { body: 'tight' })}
${box('Kho', 'git', kho)}
${box('Lấy mã về máy', 'down', `<div class="clone"><code>${esc(clone)}</code><button type="button" class="ic sm" data-gh="copyClone"${r ? '' : ' disabled'} aria-label="Chép lệnh clone">${icon('copy')}</button></div>`)}
</div></div>
</section>`;
}
