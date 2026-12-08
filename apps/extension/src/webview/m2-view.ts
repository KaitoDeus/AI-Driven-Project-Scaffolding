// Màn M2 (Chức năng & hỏi lại, UC-05, UC-06): xem bộ chức năng Spec Agent đề xuất, bỏ hoặc thêm chức năng,
// trả lời câu hỏi định hướng, khóa stack rồi chạy tiếp. Chỉ import kiểu để webview không phải gộp zod.
import type { Feature, ProjectView, Question } from '@aipso/contracts';
import { esc } from './team-view.js';

/** Lựa chọn đang sửa trên M2 (giữ trong webview đến khi bấm xác nhận). */
export interface M2Draft {
  /** Mã băm đề xuất mà bản nháp này thuộc về. */
  hash: string;
  removed: string[];
  added: string;
  answers: Record<string, string>;
  locked: boolean;
  /** Skill chọn cài vào khung (id owner/repo@skill). */
  skills: string[];
}

export function m2Draft(v: ProjectView): M2Draft | null {
  const p = v.proposal;
  if (!p) return null;
  const suggested = Object.fromEntries(allQuestions(v).map((q) => [q.id, q.suggested]));
  const confirmedIds = v.answers && v.confirmed ? new Set(v.confirmed.features.map((f) => f.id)) : null;
  return {
    hash: p.hash,
    // Chưa xác nhận: chức năng bổ trợ mức Could (không thiếu thì web vẫn trọn) để trống, còn lại tick sẵn.
    removed: confirmedIds ? p.data.features.filter((f) => !confirmedIds.has(f.id)).map((f) => f.id) : p.data.features.filter((f) => f.origin === 'extra' && f.priority === 'Could').map((f) => f.id),
    added: '',
    answers: { ...suggested, ...(v.answers ?? {}) },
    locked: !!v.answers,
    skills: v.skillsPicked ?? (v.skillCandidates?.candidates ?? []).filter((c) => c.recommended).map((c) => c.id),
  };
}

const count = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

/** Khối "Skill cho khung": skill tìm trên skills.sh theo ý người dùng ở M1; tick để cài vào .claude/skills/ khi dựng khung. */
export function renderSkills(v: ProjectView, d: M2Draft): string {
  const s = v.skillCandidates;
  if (!s) return '';
  const err = s.error ? `<p class="note" role="status">${esc(s.error)}</p>` : '';
  const byWish = s.queries.map((q) => {
    const list = s.candidates.filter((c) => c.wish === q.wish);
    const items = list.length
      ? list.map((c) => `<li class="skill-card${d.skills.includes(c.id) ? ' on' : ''}"><label class="inline"><input type="checkbox" data-skill="${esc(c.id)}"${d.skills.includes(c.id) ? ' checked' : ''}> <b>${esc(c.skill)}</b></label>
<span class="muted small">${esc(c.repo)} · ${count(c.installs)} lượt cài</span> ${c.trusted ? '<span class="chip ok">Nguồn tin cậy</span>' : '<span class="chip optional">Nguồn khác, xem kỹ trước khi cài</span>'}${c.recommended ? ' <span class="chip info">AIPSO đề xuất</span>' : ''}
<a href="${esc(c.url)}" class="small">Xem trên skills.sh</a></li>`).join('')
      : '<li class="muted">Không tìm thấy skill hợp stack React · NestJS · Prisma · PostgreSQL.</li>';
    return `<h3>${esc(q.wish)} <span class="muted small">(tìm: ${esc(q.query)})</span></h3><ul class="skill-list">${items}</ul>`;
  }).join('');
  return `<section class="skills-pick"><h2>Skill cho khung <span class="muted">(đã chọn ${d.skills.length})</span></h2>
<p class="muted">Tìm trên skills.sh theo ý bạn nhập ở M1. Skill được tải, quét mẫu nguy hiểm rồi chép vào <code>.claude/skills/</code> khi dựng khung; không đổi quyền của khung.</p>${err}${byWish}</section>`;
}

/** Câu hỏi vòng 1 của đề xuất và câu hỏi nối tiếp (vòng 2). */
export const allQuestions = (v: ProjectView): Question[] => [...(v.proposal?.data.questions ?? []), ...(v.followups?.questions ?? [])];

/** Trùng contracts (AGENT_DECIDES, MULTI_SEP): webview chỉ import kiểu. */
export const AGENT_DECIDES = 'Để Agent quyết';
export const MULTI_SEP = '; ';
const IMPACT: Record<string, [string, string]> = { high: ['missing', 'Ảnh hưởng cao'], medium: ['info', 'Ảnh hưởng vừa'], low: ['optional', 'Ảnh hưởng thấp'] };

/** Một câu hỏi theo dạng trả lời: chọn một (có Ý khác), chọn nhiều, số, viết ngắn; luôn có "Để Agent quyết". */
export function renderQuestion(q: Question, answer: string | undefined): string {
  const id = esc(q.id);
  const a = answer ?? q.suggested;
  const sug = (o: string) => (o === q.suggested ? ' <span class="muted">(đề xuất)</span>' : '');
  const radio = (o: string, label = esc(o)) => `<label class="option${a === o ? ' on' : ''}"><input type="radio" name="q-${id}" data-q="${id}" value="${esc(o)}"${a === o ? ' checked' : ''}> ${label}${sug(o)}</label>`;
  const decide = radio(AGENT_DECIDES, `${AGENT_DECIDES} <span class="muted">(dùng đề xuất: ${esc(q.suggested)}${q.unit ? ` ${esc(q.unit)}` : ''})</span>`).replace(' <span class="muted">(đề xuất)</span>', '');
  let body: string;
  if (q.kind === 'single') {
    const other = a !== AGENT_DECIDES && !q.options.includes(a) ? a : '';
    body = `<div class="row2">${q.options.map((o) => radio(o)).join('')}</div>
<label class="q-other">Ý khác <input type="text" data-q="${id}" data-other value="${esc(other)}" maxlength="300" placeholder="Viết câu trả lời của bạn"></label>`;
  } else if (q.kind === 'multi') {
    const picked = new Set(a.split(MULTI_SEP));
    body = `<div class="row2">${q.options.map((o) => `<label class="option${picked.has(o) ? ' on' : ''}"><input type="checkbox" data-qm="${id}" value="${esc(o)}"${picked.has(o) ? ' checked' : ''}> ${esc(o)}</label>`).join('')}</div><p class="muted small">Chọn được nhiều. Đề xuất: ${esc(q.suggested)}</p>`;
  } else if (q.kind === 'number') {
    const n = a === AGENT_DECIDES ? '' : a;
    body = `<label class="q-num"><span class="sr-only">Trả lời ${id}</span><input type="number" data-q="${id}" value="${esc(n)}" placeholder="${esc(q.suggested)}"> ${esc(q.unit)} <span class="muted">(đề xuất ${esc(q.suggested)})</span></label>`;
  } else {
    const t = a === AGENT_DECIDES ? '' : a;
    body = `<label class="q-other"><span class="sr-only">Trả lời ${id}</span><input type="text" data-q="${id}" value="${esc(t)}" maxlength="300" placeholder="${esc(q.suggested)}"></label><p class="muted small">Đề xuất: ${esc(q.suggested)}</p>`;
  }
  const [cls, label] = IMPACT[q.impact] ?? IMPACT.medium!;
  const src = q.sources.length ? ` <span class="muted small">· Căn cứ: ${q.sources.map(esc).join(', ')}</span>` : '';
  return `<fieldset class="question" data-impact="${esc(q.impact)}"><legend>${id}. ${esc(q.question)} <span class="chip ${cls}">${label}</span></legend>${q.why ? `<p class="muted">${esc(q.why)}${src}</p>` : src ? `<p>${src}</p>` : ''}${body}<div class="q-decide">${decide}</div></fieldset>`;
}

/** Trùng contracts (ASPECTS, ASPECT_LABEL): webview chỉ import kiểu. Test kiểm khớp. */
export const ASPECT_IDS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9', 'K10'] as const;
export const ASPECT_NAMES: Record<(typeof ASPECT_IDS)[number], string> = {
  K1: 'Vai trò và tài khoản', K2: 'Dữ liệu và ràng buộc', K3: 'Trạng thái và quy tắc', K4: 'Luồng màn hình và điều hướng', K5: 'Danh sách',
  K6: 'Thông báo và phản hồi', K7: 'Quản trị và cấu hình', K8: 'Giao diện và trải nghiệm', K9: 'Phi chức năng', K10: 'Vận hành và lộ trình',
};

/**
 * Thanh độ bao phủ (mức Nâng cao): mỗi khía cạnh một ô — tài liệu đã quyết, cần bạn trả lời (có câu hỏi),
 * hoặc Agent quyết (còn hở, không hỏi: Spec dùng mặc định). Ô có câu hỏi là liên kết tới nhóm câu hỏi.
 */
export function renderCoverage(v: ProjectView): string {
  const c = v.coverage;
  if (!c) return '';
  const qs = allQuestions(v);
  const state = (a: (typeof c.aspects)[number]) => (a.status === 'decided' ? 'srs' : qs.some((q) => q.aspect === a.id) ? 'ask' : 'agent');
  const LABEL = { srs: 'Tài liệu đã quyết', ask: 'Cần bạn trả lời', agent: 'Agent quyết' } as const;
  const tiles = c.aspects.map((a) => {
    const s = state(a);
    const inner = `<b>${a.id}</b> ${esc(ASPECT_NAMES[a.id])}<span class="small">${LABEL[s]}</span>`;
    return `<li class="asp ${s}"${a.note ? ` title="${esc(a.note)}"` : ''}>${s === 'ask' ? `<a href="#asp-${a.id}">${inner}</a>` : inner}</li>`;
  }).join('');
  const covered = c.aspects.filter((a) => state(a) !== 'agent').length;
  return `<section class="coverage"><h2>Độ bao phủ <span class="muted">${covered}/10 khía cạnh có tài liệu hoặc câu hỏi</span></h2>
<div class="meter" role="img" aria-label="Độ bao phủ ${covered} trên 10"><b class="w${covered * 10}"></b></div>
<ul class="asp-grid">${tiles}</ul></section>`;
}

/** Mức Cơ bản (và Nâng cao): chỗ hở Agent tự chọn mặc định thay vì hỏi. */
export function renderAssumptions(v: ProjectView): string {
  const a = v.proposal?.data.assumptions ?? [];
  return a.length ? `<details class="assumptions"><summary>Agent đã tự chọn ${a.length} mặc định (muốn khác thì ghi vào "Thêm chức năng" hoặc ô "Ý khác" của câu liên quan)</summary><ul>${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
}

/** Câu hỏi M2: mức Cao hiện trước; Vừa và Thấp gập lại (đã có đáp án đề xuất); câu hỏi vòng 2 nổi lên đầu. */
export function renderQuestions(v: ProjectView, answers: Record<string, string>): string {
  const first = v.proposal?.data.questions ?? [];
  const more = v.followups?.questions ?? [];
  const block = (qs: Question[]) => qs.map((q) => renderQuestion(q, answers[q.id])).join('');
  const followups = more.length ? `<div class="note followups" role="status"><p><b>Spec Agent hỏi thêm ${more.length} câu</b> sau câu trả lời của bạn.</p></div>${block(more)}` : '';
  if (!first.length && !more.length) return '<p class="muted">Tài liệu và đề tài đã đủ rõ, Spec Agent không cần hỏi thêm.</p>';
  // Mức Nâng cao: câu hỏi nhóm theo khía cạnh K1–K10 (ô bao phủ trỏ tới đây); câu không có khía cạnh để cuối.
  if (v.coverage) {
    const groups = ASPECT_IDS.map((k) => [k, first.filter((q) => q.aspect === k)] as const).filter(([, qs]) => qs.length);
    const loose = first.filter((q) => !q.aspect);
    return `${followups}${groups.map(([k, qs]) => `<h3 class="asp-h" id="asp-${k}">${k} · ${esc(ASPECT_NAMES[k])}</h3>${block(qs)}`).join('')}${loose.length ? `<h3 class="asp-h">Câu hỏi khác</h3>${block(loose)}` : ''}`;
  }
  const high = first.filter((q) => q.impact === 'high');
  const rest = first.filter((q) => q.impact !== 'high');
  return `${followups}${block(high)}${rest.length ? `<details class="q-more"${high.length ? '' : ' open'}><summary>Câu hỏi ảnh hưởng vừa và thấp (${rest.length}) · đã điền đáp án đề xuất</summary>${block(rest)}</details>` : ''}`;
}

/** Bộ chức năng gửi lên: đề xuất trừ phần bỏ, cộng chức năng thêm (mỗi dòng một chức năng). */
export function m2Features(v: ProjectView, d: M2Draft): Feature[] {
  const base = v.proposal!.data.features.filter((f) => !d.removed.includes(f.id));
  let n = Math.max(0, ...v.proposal!.data.features.map((f) => Number(f.id.slice(1)) || 0));
  const extra = d.added
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .map((name): Feature => ({ id: `F${String(++n).padStart(2, '0')}`, name: name.slice(0, 120), description: 'Bạn thêm ở M2', module: 'other', priority: 'Should' }));
  return [...base, ...extra];
}

/** Chức năng có trong tài liệu yêu cầu: mô tả bắt đầu bằng mã của tài liệu "(FR-01)". */
export const fromSrs = (f: Feature) => f.origin !== 'extra' && /^\(FR-?\d+\)/i.test(f.description.trim());

const PRIORITY: Record<string, [string, string]> ={ Must: ['ok', 'Bắt buộc'], Should: ['info', 'Nên có'], Could: ['optional', 'Có thể'] };

const FLAG: Record<string, string> = { ambiguous: 'Mơ hồ', conflict: 'Mâu thuẫn', missing: 'Còn thiếu' };

/** Yêu cầu Agent Trích xuất đọc từ tài liệu (UC-20): số lượng, dẫn nguồn, chỗ mâu thuẫn, file không đọc được (1a). */
export function renderExtracted(v: ProjectView): string {
  const x = v.extracted;
  if (!x) return '';
  const read = x.sources.filter((s) => !s.problem);
  const problems = x.sources.filter((s) => s.problem).map((s) => `<li>${esc(s.problem!)}</li>`).join('');
  const rows = x.items
    .map(
      (i) =>
        `<tr><th scope="row">${esc(i.id)}</th><td>${esc(i.role)}</td><td>${esc(i.action)}${i.constraints.length ? `<br><span class="muted">${esc(i.constraints.join('; '))}</span>` : ''}</td><td><span class="muted">${esc(i.source.file)} · ${esc(i.source.loc)}</span></td><td>${i.flags.map((f) => `<span class="chip ${f === 'conflict' ? 'missing' : 'optional'}">${FLAG[f] ?? f}</span>`).join(' ')}</td></tr>`,
    )
    .join('');
  const conflicts = x.conflicts.length ? `<p class="note" role="status">Chỗ mâu thuẫn trong tài liệu: ${x.conflicts.map((c) => `${c.items.join(', ')}: ${esc(c.note)}`).join(' · ')}. Spec Agent sẽ hỏi bạn ở phần câu hỏi bên dưới.</p>` : '';
  return `<details class="extracted"${problems || x.conflicts.length ? ' open' : ''}><summary><h2>Yêu cầu trích từ tài liệu <span class="muted">(${x.items.length} yêu cầu từ ${read.length} tài liệu)</span></h2></summary>
${problems ? `<div class="note bad" role="alert"><p>Không đọc được:</p><ul>${problems}</ul></div>` : ''}
${conflicts}
<div class="scroll"><table><thead><tr><th scope="col">Mã</th><th scope="col">Vai trò</th><th scope="col">Yêu cầu</th><th scope="col">Nguồn</th><th scope="col">Đánh dấu</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

export function renderM2(v: ProjectView | null, d: M2Draft | null): string {
  if (!v) return '<p class="muted">Chưa chọn dự án. Mở "Dự án" và bấm việc cần làm tiếp của một dự án.</p>';
  if (!v.proposal || !d) {
    return `<p class="muted">Spec Agent chưa đề xuất chức năng cho "${esc(v.name)}". Bấm "Đề xuất chức năng" ở màn Dự án để bắt đầu.</p><button type="button" data-screen="M0">Mở Dự án</button>`;
  }
  const p = v.proposal.data;
  const kept = m2Features(v, d);
  const rows = p.features
    .map((f) => {
      const on = !d.removed.includes(f.id);
      const [cls, label] = PRIORITY[f.priority] ?? ['optional', f.priority];
      const src = f.origin === 'extra' ? ' <span class="chip soft warn">Ngoài SRS</span>' : fromSrs(f) ? ' <span class="chip soft">Từ tài liệu</span>' : '';
      return `<tr${on ? '' : ' class="off"'}><td><input type="checkbox" data-keep="${esc(f.id)}" aria-label="Giữ ${esc(f.name)}"${on ? ' checked' : ''}></td><th scope="row">${esc(f.id)} ${esc(f.name)}${src}<br><span class="muted">${esc(f.description)}</span></th><td><code>${esc(f.module)}</code></td><td><span class="chip ${cls}">${label}</span></td></tr>`;
    })
    .join('');
  // Bỏ chức năng có trong tài liệu yêu cầu: cảnh báo (vẫn cho bỏ, người dùng quyết).
  const droppedSrs = p.features.filter((f) => fromSrs(f) && d.removed.includes(f.id));
  const srsWarn = droppedSrs.length ? `<p class="note bad" role="alert">Bạn đang bỏ ${droppedSrs.length} chức năng có trong tài liệu yêu cầu: ${droppedSrs.map((f) => esc(f.name)).join(', ')}. Web sẽ thiếu phần tài liệu yêu cầu.</p>` : '';
  const questions = renderQuestions(v, d.answers);
  const roadmap = p.roadmap.length ? `<h2>Lộ trình giai đoạn sau</h2><ul>${p.roadmap.map((r) => `<li>${esc(r.name)}${r.description ? ` <span class="muted">· ${esc(r.description)}</span>` : ''}</li>`).join('')}</ul>` : '';
  const extracted = renderExtracted(v);
  const can = d.locked && kept.length > 0;
  const done = v.confirmed?.by === 'user' && v.answers ? '<p class="note ok" role="status">Bạn đã xác nhận bản này. Sửa rồi xác nhận lại thì đội Agent làm lại từ bước viết requirements.</p>' : '';
  return `<form class="m2" novalidate>
<p class="lead"><b>${esc(v.name)}</b> · ${esc(p.systemType)}. ${esc(p.summary)} <span class="muted">Mục tiêu: ${esc(p.goal)}</span></p>
${done}
${extracted}
<div class="actions"><h2>Bộ chức năng đề xuất <span class="muted">(giữ ${kept.length}/${p.features.length + kept.length - p.features.filter((f) => !d.removed.includes(f.id)).length} chức năng)</span></h2>
<span><button type="button" data-action="m2.all"${d.removed.length ? '' : ' disabled'}>Chọn tất cả</button> <button type="button" data-action="m2.none"${d.removed.length === p.features.length ? ' disabled' : ''}>Bỏ chọn tất cả</button></span></div>
<div class="scroll"><table><thead><tr><th scope="col"><span class="sr-only">Giữ</span></th><th scope="col">Chức năng</th><th scope="col">Module</th><th scope="col">Mức</th></tr></thead><tbody>${rows}</tbody></table></div>
${srsWarn}
<label>Thêm chức năng <span class="muted">(mỗi dòng một chức năng)</span><textarea name="added" rows="2" data-added>${esc(d.added)}</textarea></label>
${roadmap}
${renderSkills(v, d)}
${renderCoverage(v)}
<div class="actions"><h2>Câu hỏi làm rõ</h2>${allQuestions(v).length ? '<button type="button" data-action="m2.suggest">Dùng hết đề xuất</button>' : ''}</div>
${questions}
${renderAssumptions(v)}
<label class="inline lock"><input type="checkbox" data-lock${d.locked ? ' checked' : ''}> Khóa stack React · NestJS · Prisma · PostgreSQL <span class="muted">(sau khi khóa không đổi được stack của dự án)</span></label>
<button type="button" class="primary big" data-action="m2.confirm"${can ? '' : ' disabled'}>Xác nhận và chạy tiếp</button>
${can ? '' : `<p class="muted">${kept.length ? 'Tick khóa stack để chạy tiếp.' : 'Giữ ít nhất một chức năng.'}</p>`}
</form>`;
}
