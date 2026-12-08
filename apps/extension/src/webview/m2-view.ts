// Màn M2 (Chức năng & hỏi lại, UC-05, UC-06): xem bộ chức năng Spec Agent đề xuất, bỏ hoặc thêm chức năng,
// trả lời câu hỏi định hướng, khóa stack rồi chạy tiếp. Chỉ import kiểu để webview không phải gộp zod.
import type { Feature, ProjectView } from '@aipso/contracts';
import { esc } from './team-view.js';

/** Lựa chọn đang sửa trên M2 (giữ trong webview đến khi bấm xác nhận). */
export interface M2Draft {
  /** Mã băm đề xuất mà bản nháp này thuộc về. */
  hash: string;
  removed: string[];
  added: string;
  answers: Record<string, string>;
  locked: boolean;
}

export function m2Draft(v: ProjectView): M2Draft | null {
  const p = v.proposal;
  if (!p) return null;
  const suggested = Object.fromEntries(p.data.questions.map((q) => [q.id, q.suggested]));
  const confirmedIds = v.answers && v.confirmed ? new Set(v.confirmed.features.map((f) => f.id)) : null;
  return {
    hash: p.hash,
    removed: confirmedIds ? p.data.features.filter((f) => !confirmedIds.has(f.id)).map((f) => f.id) : [],
    added: '',
    answers: { ...suggested, ...(v.answers ?? {}) },
    locked: !!v.answers,
  };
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

const PRIORITY: Record<string, [string, string]> = { Must: ['ok', 'Bắt buộc'], Should: ['info', 'Nên có'], Could: ['optional', 'Có thể'] };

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
      return `<tr${on ? '' : ' class="off"'}><td><input type="checkbox" data-keep="${esc(f.id)}" aria-label="Giữ ${esc(f.name)}"${on ? ' checked' : ''}></td><th scope="row">${esc(f.id)} ${esc(f.name)}<br><span class="muted">${esc(f.description)}</span></th><td><code>${esc(f.module)}</code></td><td><span class="chip ${cls}">${label}</span></td></tr>`;
    })
    .join('');
  const questions = p.questions
    .map((q) => {
      const opts = q.options
        .map((o) => `<label class="option${d.answers[q.id] === o ? ' on' : ''}"><input type="radio" name="q-${esc(q.id)}" data-q="${esc(q.id)}" value="${esc(o)}"${d.answers[q.id] === o ? ' checked' : ''}> ${esc(o)}${o === q.suggested ? ' <span class="muted">(đề xuất)</span>' : ''}</label>`)
        .join('');
      return `<fieldset class="question"><legend>${esc(q.id)}. ${esc(q.question)}</legend>${q.why ? `<p class="muted">${esc(q.why)}</p>` : ''}<div class="row2">${opts}</div></fieldset>`;
    })
    .join('');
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
<label>Thêm chức năng <span class="muted">(mỗi dòng một chức năng)</span><textarea name="added" rows="2" data-added>${esc(d.added)}</textarea></label>
${roadmap}
<div class="actions"><h2>Câu hỏi định hướng</h2>${p.questions.length ? '<button type="button" data-action="m2.suggest">Dùng hết đề xuất</button>' : ''}</div>
${questions || '<p class="muted">Đề tài đã đủ rõ, Spec Agent không cần hỏi thêm.</p>'}
<label class="inline lock"><input type="checkbox" data-lock${d.locked ? ' checked' : ''}> Khóa stack React · NestJS · Prisma · PostgreSQL <span class="muted">(sau khi khóa không đổi được stack của dự án)</span></label>
<button type="button" class="primary big" data-action="m2.confirm"${can ? '' : ' disabled'}>Xác nhận và chạy tiếp</button>
${can ? '' : `<p class="muted">${kept.length ? 'Tick khóa stack để chạy tiếp.' : 'Giữ ít nhất một chức năng.'}</p>`}
</form>`;
}
