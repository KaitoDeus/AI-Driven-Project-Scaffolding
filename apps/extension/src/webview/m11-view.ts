// Màn M11 (Duyệt giao diện, FR-69) theo mockup docs/mockups/extension/M11.png. Chỉ import kiểu để webview không phải gộp zod.
import type { PageCheck, ProjectView } from '@aipso/contracts';
import { esc } from './team-view.js';

type Ui = NonNullable<ProjectView['ui']>;

/** Ô màu bằng SVG fill (CSP của webview cấm style=). */
const swatches = (colors: Record<string, string>) =>
  ['ground', 'text', 'accent', 'surface', 'border']
    .map((k) => colors[k])
    .filter((c): c is string => !!c && /^#[0-9a-f]{3,8}$/i.test(c))
    .slice(0, 4)
    .map((c) => `<svg class="swatch" width="28" height="18" viewBox="0 0 28 18" aria-hidden="true"><rect width="28" height="18" rx="3" fill="${c}" stroke="#d4d2ce"/></svg>`)
    .join('');

/**
 * Thẻ các hướng. "Xem" chỉ đổi ảnh ngay trong webview (không chạy Agent); "Chọn hướng này" mới ghi lựa chọn và chạy tiếp.
 * chosen = lựa chọn mới nhất của người dùng (ui-choice.json), rơi về hướng đã vẽ trong ui.json.
 */
function directionCards(ui: Ui, chosen: string | null, viewing: string): string {
  return ui.directions
    .map((d) => {
      const on = d.id === viewing;
      const hasPage = ui.pages.some((p) => p.direction === d.id);
      return `<li class="dir${on ? ' on' : ''}" data-dir="${esc(d.id)}"><div class="dir-head"><b>${esc(d.name)}</b>${d.id === ui.recommended ? ' <span class="chip ok">Đề xuất</span>' : ''}${d.id === chosen ? ' <span class="chip">Đã chọn</span>' : ''}${on ? ' <span class="chip optional">Đang xem</span>' : ''}</div>
<div class="swatches">${swatches(d.tokens.colors)}</div><p class="muted">${esc(d.idea)}</p>
<div class="actions">${on || !hasPage ? '' : `<button type="button" data-preview="${esc(d.id)}">Xem</button>`}${chosen === d.id ? '' : `<button type="button" data-action="ui.choose" data-direction="${esc(d.id)}">Chọn hướng này</button>`}</div></li>`;
    })
    .join('');
}

function selfCheck(c: PageCheck | undefined): string {
  if (!c) return '';
  const row = (label: string, ok: boolean | null, extra = '') => `<tr><th scope="row">${label}</th><td><span class="chip ${ok === false ? 'missing' : 'ok'}">${ok === false ? 'Chưa đạt' : 'Đạt'}</span>${extra}</td></tr>`;
  const list = (xs: string[]) => (xs.length ? `<ul class="muted">${xs.slice(0, 6).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  return `<section class="card"><h3>Agent tự kiểm</h3><table class="criteria"><tbody>
${row('Tương phản và đo inspect (WCAG 2.2 AA, tràn ngang, 390–1440 px)', !c.fails.length, list(c.fails))}
${row('Nút chính trong màn đầu', c.primaryAboveFold !== false)}
${row('Số liệu khớp, không lỗi console', !c.consoleErrors.length, list(c.consoleErrors))}
</tbody></table>${c.warns.length ? `<details><summary>${c.warns.length} cảnh báo</summary>${list(c.warns)}</details>` : ''}</section>`;
}

/** M11: ảnh trang đang chọn (1440 + 390), tab các trang, 3 hướng phong cách, tự kiểm, ô yêu cầu sửa, Duyệt giao diện. */
/** Yêu cầu vừa gửi giống đổi nghiệp vụ, chờ người dùng chọn mở phiếu hay chỉ sửa giao diện. */
export type M11Confirm = { text: string; term: string };

/** Hộp hỏi lại thay cho ô yêu cầu sửa (không dùng hộp thoại của trình duyệt, CSP). */
function confirmBox(c: M11Confirm): string {
  return `<div class="m11-confirm card" role="alertdialog" aria-labelledby="m11-confirm-h">
<h3 id="m11-confirm-h">Yêu cầu này đổi nghiệp vụ?</h3>
<p>"${esc(c.text)}" nhắc tới <b>${esc(c.term)}</b> của đề. Agent UX/UI chỉ sửa được mockup; muốn khung project (CSDL, API, trang) đổi theo thì phải sửa tại nguồn.</p>
<p class="muted">Mở phiếu: Spec và Mô hình nghiệp vụ cập nhật requirement, dữ liệu theo yêu cầu (khác tài liệu yêu cầu gốc), rồi Thiết kế, UX/UI, Dựng khung làm lại theo. Bạn duyệt lại ở M3 và M11.</p>
<div class="actions"><button type="button" class="primary" data-action="ui.request.business">Mở phiếu đổi nghiệp vụ</button><button type="button" data-action="ui.request.ui">Chỉ sửa giao diện</button><button type="button" data-action="ui.request.cancel">Hủy</button></div>
</div>`;
}

export function renderM11(v: ProjectView | null, tab: string | null, preview: string | null = null, confirm: M11Confirm | null = null): string {
  const ui = v?.ui;
  if (!v || !ui) return '<p class="card muted">Agent UX/UI chưa vẽ giao diện. Bấm Chạy tiếp ở màn Đội Agent; giao diện được vẽ sau khi phân tích yêu cầu qua cổng G1.</p>';
  const known = (id: string | null | undefined) => (id && ui.directions.some((d) => d.id === id) ? id : null);
  // Lựa chọn mới nhất của người dùng; khác hướng đã vẽ (ui.chosen) thì Agent UX/UI đang hoặc sẽ vẽ lại theo hướng đó.
  const chosen = known(v.uiChoice) ?? ui.chosen;
  const redrawing = !!chosen && chosen !== ui.chosen;
  const dirId = known(preview) ?? chosen ?? ui.recommended;
  const pages = ui.pages.filter((p) => p.direction === dirId);
  const cur = pages.find((p) => p.id === tab) ?? pages[0];
  const shot = (w: number) => {
    const path = cur?.check.shots.find((s) => s.w === w)?.path;
    const src = path ? v.uiShots?.[path] : undefined;
    return src ? `<img src="${esc(src)}" alt="Trang ${esc(cur!.id)} ở ${w} px">` : `<p class="muted">Chưa có ảnh ${w} px</p>`;
  };
  const status = redrawing
    ? '<span class="chip warn">Đang vẽ theo hướng đã chọn</span>'
    : v.uiApproved ? '<span class="chip ok">Đã duyệt</span>' : ui.chosen ? '<span class="chip warn">Chờ bạn duyệt</span>' : '<span class="chip warn">Chờ bạn chọn hướng</span>';
  const chosenName = ui.directions.find((d) => d.id === chosen)?.name ?? chosen;
  const redrawNote = redrawing ? `<p class="note" role="status">Agent UX/UI vẽ các trang theo hướng ${esc(chosenName ?? '')}. Xong thì màn này tự cập nhật để bạn duyệt; trong lúc chờ vẫn xem thử được các hướng.</p>` : '';
  const tabs = pages.map((p) => `<button type="button" class="tab${p === cur ? ' on' : ''}" data-tab="${esc(p.id)}" aria-pressed="${p === cur}">${esc(p.name || p.id)}</button>`).join('');
  return `<div class="m11">
<div class="m11-head"><h2>${esc(v.name)} · Duyệt giao diện ${status}</h2>
<div class="actions"><button type="button" data-action="ui.openBrowser">Mở bằng trình duyệt</button>${ui.chosen && !redrawing && !v.uiApproved ? '<button type="button" class="primary" data-action="ui.approve">Duyệt giao diện</button>' : ''}</div></div>
${redrawNote}
<div class="m11-grid"><div class="m11-main">
<div class="tabs" role="group" aria-label="Các trang">${tabs}</div>
<div class="m11-shots"><div class="desk">${shot(1440)}</div><div class="phone">${shot(390)}</div></div>
<p class="muted">Máy tính 1440 px và điện thoại 390 px. Dữ liệu mẫu theo mô hình nghiệp vụ của đề.</p>
<div class="note">${esc(ui.reason)}</div>
${confirm ? confirmBox(confirm) : '<form class="m11-request" data-form="ui.request"><label>Yêu cầu sửa giao diện<textarea name="ui-request" rows="2" minlength="3" maxlength="2000" placeholder="Ví dụ: nút đặt món màu xanh, menu dạng danh sách"></textarea></label><button type="submit">Gửi</button></form>'}
</div>
<aside class="m11-side"><h3>${ui.directions.length} hướng phong cách</h3><ul class="dirs">${directionCards(ui, chosen, dirId)}</ul>${selfCheck(cur?.check)}</aside></div></div>`;
}
