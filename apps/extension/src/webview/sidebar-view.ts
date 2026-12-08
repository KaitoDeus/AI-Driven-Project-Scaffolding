// Khung bên (thanh bên) theo mockup docs/mockups/extension: logo, Dự án mới, menu có icon và số đếm, dự án gần đây,
// đội Agent, công cụ, hạn mức tháng, kết nối AI. Chỉ import kiểu để webview không gộp zod.
import type { SidebarState } from '@aipso/contracts';
import { avatar, icon } from './art.js';
import { statusChip } from './projects-view.js';
import { esc } from './team-view.js';

const millions = (n: number) => (n / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

function item(screen: string, ic: string, label: string, right = '', tone = ''): string {
  return `<button type="button" class="nav" data-go="${screen}">${icon(ic)}<span class="t">${label}</span>${right ? `<span class="r${tone ? ` ${tone}` : ''}">${right}</span>` : ''}</button>`;
}

export function renderSidebar(s: SidebarState | null, markUri: string | null): string {
  const brand = `<div class="brand" aria-label="AIPSO">${markUri ? `<img src="${esc(markUri)}" alt="" width="34" height="34">` : ''}<span class="wm"><b class="a">AI</b><b class="p">P</b><b class="s">SO</b></span></div>`;
  const newRow = `<div class="newrow"><button type="button" class="primary" data-go="M1">${icon('plus')}Dự án mới</button><button type="button" class="ic" data-go="M0" aria-label="Tìm dự án">${icon('search')}</button></div>`;
  const teamRight = s?.team.status === 'running' ? `${s.team.active} đang làm` : s?.waiting ? `${s.waiting} chờ bạn` : '';
  const nav = `<nav aria-label="Màn hình">
${item('M8', 'chart', 'Tổng quan')}
${item('M0', 'folder', 'Dự án', s ? String(s.projects) : '')}
${item('M3', 'users', 'Đội Agent', teamRight, s?.team.status === 'running' ? 'g' : '')}
${item('M6', 'clock', 'Story')}
${item('M5', 'branch', 'GitHub')}
${item('M7', 'gauge', 'Usage & hạn mức')}
${item('M12', 'cpu', 'Model AI')}
</nav>`;
  const recent = s?.recent.length
    ? `<p class="sl">Dự án gần đây</p><ul class="side-recent">${s.recent
        .map((p) => {
          const [tone, label] = statusChip(p);
          return `<li><button type="button" class="rp" data-project="${esc(p.id)}" data-done="${p.status === 'done'}"><i class="dot ${tone}"></i><span class="t">${esc(p.name)}</span><span class="s ${tone}">${esc(label)}</span></button></li>`;
        })
        .join('')}</ul>`
    : '';
  const team = s
    ? `<p class="sl">Đội Agent</p><div class="team-row"><span class="stack">${(s.team.agents.length ? s.team.agents : ['orchestrator', 'spec', 'design', 'build']).slice(0, 4).map((a) => avatar(a, 24, s.team.status === 'running' ? '' : 'off')).join('')}</span><span class="small muted">${s.team.status === 'running' ? `${s.team.active} / ${s.team.workers} worker` : 'Đang nghỉ'}</span></div>`
    : '';
  const envRight = s?.env ? (s.env.ok ? 'Đủ' : `Thiếu ${s.env.missing}`) : '';
  const tools = `<nav class="bottom" aria-label="Công cụ">
${item('M9', 'shield', 'Kiểm tra môi trường', envRight, s?.env ? (s.env.ok ? 'g' : 'neg') : '')}
${item('M10', 'files', 'Bộ tri thức')}
${item('M12', 'gear', 'Cài đặt')}
<button type="button" class="nav" data-cmd="help">${icon('help')}<span class="t">Trợ giúp &amp; phím tắt</span></button>
</nav>`;
  const quota = s
    ? s.usage.limit > 0
      ? `<div class="quota"><span>Hạn mức tháng <b>${millions(s.usage.tokens)}</b> / ${millions(s.usage.limit)} triệu token</span><div class="qbar"><b data-w="${Math.min(100, Math.round((s.usage.tokens / s.usage.limit) * 100))}"></b></div></div>`
      : `<div class="quota"><span>Tháng này <b>${millions(s.usage.tokens)}</b> triệu token · chưa đặt hạn mức</span></div>`
    : '';
  const me = s
    ? `<div class="me"><span class="av">AI</span><span><b>${esc(s.ai.label)}</b><span class="small block"><i class="dot ${s.ai.connected ? 'pos' : s.ai.connected === false ? 'neg' : 'muted'}"></i>${s.ai.connected ? 'Đã kết nối' : s.ai.connected === false ? 'Chưa kết nối được' : 'Chưa thử kết nối'}</span></span></div>`
    : '';
  return `<div class="side-wrap">${brand}${newRow}${nav}${recent}${team}<div class="grow"></div>${tools}${quota}${me}</div>`;
}
