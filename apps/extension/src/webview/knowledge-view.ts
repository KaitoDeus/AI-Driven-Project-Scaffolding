// Màn M10 (Bộ tri thức) theo mockup docs/mockups/extension/M10.png. Chỉ import kiểu để webview không phải gộp zod.
import type { KnowledgeSystem } from '@aipso/contracts';
import { icon } from './art.js';
import { box, kband } from './frame.js';
import { esc } from './team-view.js';

export interface KbViewState {
  builtIn: KnowledgeSystem[];
  mine: KnowledgeSystem[];
  /** Loại đang xem (mã). */
  selected: string | null;
  /** Bản đang sửa của loại "Của tôi" (chưa lưu). */
  draft: KnowledgeSystem | null;
  dirty: boolean;
  error: string | null;
}

const item = (k: KnowledgeSystem, on: boolean, mine: boolean) =>
  `<li><button type="button" class="kb-item${on ? ' on' : ''}" data-select="${esc(k.id)}" aria-current="${on}"><span class="kb-ic">${icon(mine ? 'edit' : 'box')}</span><span class="kb-t"><b>${esc(k.name)}</b><span class="small muted">${k.features.length} chức năng · ${k.roles.length} vai trò</span></span></button></li>`;

/** Chức năng bắt buộc: lưới có số thứ tự; loại của tôi có nút bỏ từng chức năng. */
function featureGrid(k: KnowledgeSystem, mine: boolean): string {
  return `<ol class="kb-feats">${k.features
    .map((f, i) => `<li><span class="n num">${String(i + 1).padStart(2, '0')}</span><span class="f">${esc(f)}</span>${mine ? `<button type="button" class="ic xs" data-del="features" data-i="${i}" aria-label="Bỏ chức năng ${esc(f)}">×</button>` : ''}</li>`)
    .join('')}</ol>`;
}

function readOnly(k: KnowledgeSystem): string {
  const roles = k.roles.length
    ? `<table class="mt"><thead><tr><th scope="col">Vai trò</th><th scope="col">Làm gì</th></tr></thead><tbody>${k.roles.map((r) => `<tr><th scope="row">${esc(r.name)}</th><td class="small">${esc(r.does)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted small bb-pad">Chưa có vai trò.</p>';
  const nfr = k.nfr.length
    ? `<table class="mt"><thead><tr><th scope="col">Yêu cầu</th><th scope="col">Mặc định</th></tr></thead><tbody>${k.nfr.map((n) => `<tr><td class="small">${esc(n.label)}</td><td><b class="small">${esc(n.value)}</b></td></tr>`).join('')}</tbody></table>`
    : '<p class="muted small bb-pad">Chưa có yêu cầu.</p>';
  return `${box('Chức năng bắt buộc', 'check', featureGrid(k, false), { right: `<span class="small muted">Spec Agent luôn đưa vào đề xuất</span>` })}
<div class="grid-2">${box('Vai trò thường gặp', 'users', roles, { body: 'flush' })}${box('Yêu cầu phi chức năng mặc định', 'shield', nfr, { body: 'flush' })}</div>`;
}

/** Loại "Của tôi": sửa tại chỗ (tên, chức năng, vai trò, yêu cầu phi chức năng), bấm Lưu để kiểm cấu trúc và ghi. */
function editable(k: KnowledgeSystem): string {
  const roles = k.roles
    .map((r, i) => `<div class="kb-row"><input data-field="roles.${i}.name" value="${esc(r.name)}" maxlength="40" aria-label="Tên vai trò ${i + 1}"><input data-field="roles.${i}.does" value="${esc(r.does)}" maxlength="120" aria-label="Việc của vai trò ${i + 1}"><button type="button" class="ic sm" data-del="roles" data-i="${i}" aria-label="Bỏ vai trò ${esc(r.name)}">${icon('trash')}</button></div>`)
    .join('');
  const nfr = k.nfr
    .map((n, i) => `<div class="kb-row"><input data-field="nfr.${i}.label" value="${esc(n.label)}" maxlength="80" aria-label="Tên yêu cầu ${i + 1}"><input data-field="nfr.${i}.value" value="${esc(n.value)}" maxlength="60" aria-label="Giá trị yêu cầu ${i + 1}"><button type="button" class="ic sm" data-del="nfr" data-i="${i}" aria-label="Bỏ yêu cầu ${esc(n.label)}">${icon('trash')}</button></div>`)
    .join('');
  return `${box('Chức năng bắt buộc', 'check', `${featureGrid(k, true)}
<form class="kb-add" data-add="features"><label><span class="sr-only">Chức năng bắt buộc mới</span><input name="value" maxlength="80" placeholder="Thêm chức năng, ví dụ: Hẹn giờ lấy"></label><button type="submit" class="sm">${icon('plus')}Thêm</button></form>`, { right: `<span class="small muted">${k.features.length} / 60</span>` })}
<div class="grid-2">${box('Vai trò thường gặp', 'users', `<div class="kb-row head small muted"><span>Vai trò</span><span>Làm gì</span><span></span></div>${roles}<button type="button" class="sm" data-add-row="roles">${icon('plus')}Thêm vai trò</button>`, { right: `<span class="small muted">${k.roles.length} / 12</span>` })}
${box('Yêu cầu phi chức năng mặc định', 'shield', `<div class="kb-row head small muted"><span>Yêu cầu</span><span>Mặc định</span><span></span></div>${nfr}<button type="button" class="sm" data-add-row="nfr">${icon('plus')}Thêm yêu cầu</button>`, { right: `<span class="small muted">${k.nfr.length} / 20</span>` })}</div>`;
}

export function renderKnowledge(v: KbViewState): string {
  const all = [...v.builtIn, ...v.mine];
  const sel = all.find((k) => k.id === v.selected) ?? v.builtIn[0] ?? null;
  const isMine = !!sel && v.mine.some((k) => k.id === sel.id);
  const k = isMine && v.draft && v.draft.id === sel!.id ? v.draft : sel;
  const list = box('Loại hệ thống', 'layers', `<p class="kb-group small muted">Có sẵn <span class="chip">${v.builtIn.length}</span></p><ul class="kb-list">${v.builtIn.map((x) => item(x, x.id === sel?.id, false)).join('')}</ul>
<p class="kb-group small muted">Của tôi <span class="chip">${v.mine.length}</span></p>${v.mine.length ? `<ul class="kb-list">${v.mine.map((x) => item(x, x.id === sel?.id, true)).join('')}</ul>` : '<p class="small muted kb-empty">Chưa có. Bấm Sao chép ở một loại có sẵn, hoặc Thêm loại hệ thống.</p>'}`, { body: 'tight' });
  const how = box('Spec Agent dùng thế nào', 'help', '<p class="small">Chọn loại hệ thống ở Dự án mới (đầu vào "Bộ tri thức"). Spec Agent đưa chức năng bắt buộc vào đề xuất, dùng vai trò và yêu cầu phi chức năng làm mặc định khi đề không nói. Dự án đã tạo giữ bản chép riêng.</p>');
  const head = !k
    ? ''
    : `<section class="box kb-head-box"><div class="kb-head">${isMine ? `<label class="kb-name"><span class="sr-only">Tên loại hệ thống</span><input data-field="name" value="${esc(k.name)}" maxlength="60"></label>` : `<h2>${esc(k.name)}</h2>`}
${k.copiedFrom ? `<span class="chip">sao chép từ ${esc(k.copiedFrom)}</span>` : ''}${isMine ? '<span class="chip blue">Của tôi · sửa được</span>' : `<span class="chip lock-c">${icon('lock')}Có sẵn · chỉ đọc</span>`}
<span class="acts"><button type="button" class="sm" data-kb="copy">${icon('copy')}Sao chép</button>${isMine ? `<button type="button" class="sm danger" data-kb="remove">${icon('trash')}Xóa</button><button type="button" class="cta sm" data-kb="save"${v.dirty ? '' : ' disabled title="Chưa có thay đổi"'}>${icon('check')}Lưu</button>` : ''}</span></div>
${kband([['Chức năng bắt buộc', String(k.features.length)], ['Vai trò', String(k.roles.length)], ['Yêu cầu phi chức năng', String(k.nfr.length)]])}</section>`;
  return `<section class="kb">
<div class="hd"><div><h1>Bộ tri thức</h1><p class="sub">Chức năng bắt buộc, vai trò và yêu cầu phi chức năng mặc định theo loại hệ thống. Spec Agent dùng để không bỏ sót chức năng.</p></div>
<div class="acts"><button type="button" data-kb="import">${icon('down')}Nhập</button><button type="button" data-kb="export"${v.mine.length ? '' : ' disabled title="Chưa có loại của tôi để xuất"'}>${icon('upload')}Xuất</button><button type="button" class="cta" data-kb="add">${icon('plus')}Thêm loại hệ thống</button></div></div>
${v.error ? `<p class="error" role="alert">${esc(v.error)}</p>` : ''}
<div class="kb-cols"><div class="stackv">${list}${how}</div><div class="stackv">${head}${k ? (isMine ? editable(k) : readOnly(k)) : ''}
<p class="small muted">Lưu trên máy (globalStorage), dùng được cho mọi dự án sau. Cấu trúc được kiểm trước khi lưu.</p></div></div>
</section>`;
}
