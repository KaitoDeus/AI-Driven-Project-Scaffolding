// Giao diện webview bản khung: khung bên điều hướng, tiêu đề màn, Kiểm tra môi trường (M9), Đội Agent (M3).
// Giao diện đầy đủ từng màn theo mockup sẽ thay file này.
import type { AiStatus, GithubView, KnowledgeSystem, NewProjectState, ToWebview, ProjectSummary, ProjectView, TeamSnapshot, UsageReport, DashboardView, StoryView, SidebarState, SettingsView } from '@aipso/contracts';
import './style.css';
import { setMediaBase } from './art.js';
import { renderEnv } from './env-view.js';
import { emptyDraft, renderNewProject, SAMPLE, type NewProjectDraft } from './new-project-view.js';
import { renderProjects, type ProjectFilter, type ProjectsLayout, type ProjectsSort, type ProjectsViewState } from './projects-view.js';
import { renderDashboard } from './dashboard-view.js';
import { renderSidebar } from './sidebar-view.js';
import type { ProjectTab } from './project-tabs.js';
import { renderStory, type StoryFilter } from './story-view.js';
import { renderUsage, type UsageRange } from './usage-view.js';
import { renderTeam } from './team-view.js';
import { m2Draft, m2Features, renderM2, type M2Draft } from './m2-view.js';
import { renderResult } from './result-view.js';
import { renderM11, type M11Confirm } from './m11-view.js';
import { renderKnowledge, type KbViewState } from './knowledge-view.js';
import { renderGithub } from './github-view.js';
import { renderSettings, type SettingsTab } from './settings-view.js';

type EnvCheck = { id: string; label: string; required: string; found: string | null; status: 'ok' | 'missing' | 'warn' | 'optional'; installable: boolean; hint: string | null };
type EnvReport = { checkedAt: string; checks: EnvCheck[] };
type Incoming =
  | { type: 'state'; screen: string; env: EnvReport | null }
  | { type: 'env.report'; report: EnvReport }
  | { type: 'error'; message: string }
  | { type: 'run.snapshot'; snapshot: TeamSnapshot }
  | { type: 'ai.status'; status: AiStatus }
  | { type: 'projects.list'; projects: ProjectSummary[] }
  | { type: 'm1.state'; state: NewProjectState }
  | { type: 'usage.report'; report: UsageReport; ai: Pick<AiStatus, 'mode' | 'apiKeySet' | 'geminiKeySet'> }
  | { type: 'dashboard.state'; view: DashboardView }
  | { type: 'story.state'; view: StoryView | null }
  | { type: 'sidebar.state'; state: SidebarState }
  | { type: 'project.view'; view: ProjectView | null }
  | { type: 'ui.confirmBusiness'; text: string; term: string }
  | { type: string };

declare function acquireVsCodeApi(): { postMessage(msg: unknown): void };
const vscode = acquireVsCodeApi();
const app = document.getElementById('app')!;
setMediaBase(document.body.dataset.media ?? null);

const TITLE: Record<string, string> = {
  M0: 'Dự án', M1: 'Dự án mới', M2: 'Chức năng & hỏi lại', M3: 'Đội Agent', M4: 'Kết quả', M5: 'GitHub', M6: 'Story',
  M7: 'Usage & hạn mức', M8: 'Dashboard', M9: 'Kiểm tra môi trường', M10: 'Bộ tri thức', M11: 'Duyệt giao diện', M12: 'Cài đặt',
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const go = (screen: string) => vscode.postMessage({ type: 'navigate', screen });

let sideState: SidebarState | null = null;
function sidebar(): void {
  app.innerHTML = renderSidebar(sideState, document.body.dataset.mark ?? null);
  applySizes(app);
}
// Khung bên: bấm mục menu, dự án gần đây, Cài đặt, Trợ giúp (gắn một lần, nội dung vẽ lại khi có dữ liệu mới).
if (document.body.dataset.screen === 'sidebar') {
  app.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const g = t.closest<HTMLButtonElement>('button[data-go]');
    if (g) return go(g.dataset.go!);
    const r = t.closest<HTMLButtonElement>('button[data-project]');
    if (r) return post({ type: 'projects.action', id: r.dataset.project, action: r.dataset.done === 'true' ? 'build' : 'review', screen: 'M3' });
    const c = t.closest<HTMLButtonElement>('button[data-cmd]');
    if (c) post({ type: 'sidebar.command', cmd: c.dataset.cmd });
  });
}

let env: EnvReport | null = null;
let team: TeamSnapshot | null = null;
let ai: AiStatus | null = null;
let projects: ProjectSummary[] | null = null;
const projView: ProjectsViewState = { filter: 'all', query: '' };
let m1: NewProjectState | null = null;
let draft: NewProjectDraft | null = null;
let usage: { report: UsageReport; ai: Pick<AiStatus, 'mode' | 'apiKeySet' | 'geminiKeySet'> } | null = null;
let dash: DashboardView | null = null;
let story: { view: StoryView | null } | null = null;
let storyFilter: StoryFilter = 'all';
let storyQuery = '';
/** M10: bộ tri thức và bản đang sửa (chỉ trong webview cho tới khi bấm Lưu). */
let kb: KbViewState | null = null;
/** M5: dữ liệu GitHub của dự án đang làm (extension gửi). */
let gh: GithubView | null = null;
let range: UsageRange = 14;
/** M12: Settings hiện tại (extension gửi) và tab đang mở. */
let settings: SettingsView | null = null;
let sTab: SettingsTab = 'ai';
let view: ProjectView | null = null;
/** Tab đang mở của M4 (Tổng quan, File, Cấu hình). */
let m4Tab: ProjectTab = 'overview';
let m2d: M2Draft | null = null;
const post = (m: unknown) => vscode.postMessage(m);
/** CSP của webview chặn style viết trong thẻ: HTML ghi số đo vào data-h/data-w, gán kích thước bằng JS (CSSOM được phép). */
function applySizes(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-h]').forEach((e) => { e.style.height = `${Number(e.dataset.h) || 0}%`; });
  root.querySelectorAll<HTMLElement>('[data-w]').forEach((e) => { e.style.width = `${Number(e.dataset.w) || 0}%`; });
}
const loading = (text: string) => el('p', { class: 'muted' }, text);

/* M0 Tất cả dự án */
function projectsView(): HTMLElement {
  const box = el('section', { class: 'm0-box' });
  if (!projects) return loading('Đang đọc danh sách dự án…');
  box.innerHTML = renderProjects(projects, projView, new Date());
  applySizes(box);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const f = t.closest<HTMLButtonElement>('button[data-filter]');
    if (f) {
      projView.filter = f.dataset.filter as ProjectFilter;
      screen('M0');
      return;
    }
    const l = t.closest<HTMLButtonElement>('button[data-layout]');
    if (l) {
      projView.layout = l.dataset.layout as ProjectsLayout;
      screen('M0');
      return;
    }
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (!b) return;
    if (b.dataset.action === 'new') go('M1');
    else post({ type: 'projects.action', id: b.dataset.id, action: b.dataset.action, ...(b.dataset.review ? { screen: b.dataset.review } : {}) });
  });
  box.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (!sel.matches('[data-psort]')) return;
    projView.sort = sel.value as ProjectsSort;
    screen('M0');
  });
  box.addEventListener('input', (e) => {
    const i = e.target as HTMLInputElement;
    if (!i.matches('[data-search]')) return;
    projView.query = i.value;
    const pos = i.selectionStart ?? i.value.length;
    screen('M0');
    const again = app.querySelector<HTMLInputElement>('[data-search]');
    again?.focus();
    again?.setSelectionRange(pos, pos);
  });
  return box;
}

/* M1 Dự án mới: giữ bản nháp trong webview, extension kiểm lại khi tạo */
function readDraft(form: HTMLFormElement): NewProjectDraft {
  const f = new FormData(form);
  const v = (k: string) => String(f.get(k) ?? '');
  const models = { ...(draft?.models ?? m1!.models) };
  for (const k of Object.keys(models)) models[k as keyof typeof models] = v(`model.${k}`) || models[k as keyof typeof models];
  return {
    name: v('name'), description: v('description'), sourceKind: v('sourceKind') === 'docs' ? 'docs' : 'knowledge', system: v('system'),
    uiStyle: (v('uiStyle') || 'am-cung') as NewProjectDraft['uiStyle'], autoUi: f.has('autoUi'), runMode: v('runMode') === 'review' ? 'review' : 'auto',
    budgetTokens: v('budgetTokens'), budgetMinutes: v('budgetMinutes'), workers: v('workers') || '3', buildAfterScaffold: f.has('buildAfterScaffold'),
    agents: { accept: f.has('agent.accept'), critic: f.has('agent.critic'), ux: f.has('agent.ux') },
    preset: (v('preset') || 'balanced') as NewProjectDraft['preset'], models,
  };
}
function newProjectView(): HTMLElement {
  if (!m1) return loading('Đang chuẩn bị form…');
  draft ??= emptyDraft(m1);
  const box = el('section', { class: 'm1-box' });
  box.innerHTML = renderNewProject(m1, draft);
  const form = box.querySelector<HTMLFormElement>('form')!;
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    draft = readDraft(form);
    if (t.name === 'preset') draft.models = { ...m1!.presets[draft.preset] };
    if (t.type === 'radio') screen('M1');
  });
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (!b) return;
    draft = readDraft(form);
    const a = b.dataset.action!;
    if (a === 'm1.sample') {
      draft = { ...draft, ...SAMPLE };
      screen('M1');
    } else if (a === 'm1.create') post({ type: 'm1.create', draft });
    else post({ type: a });
  });
  return box;
}

/* M6 Story */
function storyView(): HTMLElement {
  if (!story) return loading('Đang dựng dòng thời gian…');
  const box = el('section', { class: 'm6-box' });
  box.innerHTML = renderStory(story.view, storyFilter, storyQuery);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const f = t.closest<HTMLButtonElement>('button[data-filter]');
    if (f) {
      storyFilter = f.dataset.filter as StoryFilter;
      screen('M6');
      return;
    }
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) go(s.dataset.screen!);
  });
  // Gõ tìm: vẽ lại danh sách, giữ con trỏ trong ô.
  box.addEventListener('input', (e) => {
    const i = e.target as HTMLInputElement;
    if (!i.matches('[data-story-search]')) return;
    storyQuery = i.value;
    const pos = i.selectionStart ?? i.value.length;
    screen('M6');
    const again = app.querySelector<HTMLInputElement>('[data-story-search]');
    again?.focus();
    again?.setSelectionRange(pos, pos);
  });
  return box;
}

/* M8 Dashboard */
function dashView(): HTMLElement {
  if (!dash) return loading('Đang tổng hợp số liệu…');
  const box = el('section', { class: 'm8-box' });
  box.innerHTML = renderDashboard(dash);
  applySizes(box);
  box.querySelector<HTMLSelectElement>('select[data-dash="project"]')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    post({ type: 'dashboard.select', id: v || null });
  });
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    // Việc cần xử lý: duyệt mở Đội Agent (dòng báo có nút tới đúng màn), chạy tiếp, build mở Tổng quan.
    const p = t.closest<HTMLButtonElement>('button[data-project]');
    if (p) post({ type: 'projects.action', id: p.dataset.project, action: p.dataset.act, ...(p.dataset.act === 'review' ? { screen: 'M3' } : {}) });
  });
  return box;
}

/* M7 Usage & hạn mức */
function usageView(): HTMLElement {
  if (!usage) return loading('Đang tổng hợp số liệu…');
  const box = el('section', { class: 'm7-box' });
  box.innerHTML = renderUsage(usage.report, range, usage.ai);
  applySizes(box);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const sc = t.closest<HTMLButtonElement>('button[data-screen]');
    if (sc) return go(sc.dataset.screen!);
    const r = t.closest<HTMLButtonElement>('button[data-range]');
    if (r) {
      range = Number(r.dataset.range) as UsageRange;
      screen('M7');
      return;
    }
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (!b) return;
    if (b.dataset.action === 'limits.save') saveLimits(box);
    else if (b.dataset.action === 'ai.setKey') post({ type: 'ai.setKey', ...(b.dataset.provider ? { provider: b.dataset.provider } : {}) });
    else post({ type: b.dataset.action });
  });
  return box;
}

/** Form hạn mức (M7, M12): đọc form[data-form="limits"] rồi gửi limits.save. */
function saveLimits(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>('form[data-form="limits"]');
  if (!form) return;
  const f = new FormData(form);
  const n = (k: string) => Math.max(0, Number(f.get(k) ?? 0) || 0);
  post({ type: 'limits.save', limits: { monthlyTokens: Math.floor(n('monthlyTokens')), monthlyUsd: n('monthlyUsd'), warnPercent: Math.min(100, Math.floor(n('warnPercent'))), onLimit: f.get('onLimit') === 'warn' ? 'warn' : 'pause', perRunTokens: Math.floor(n('perRunTokens')) } });
}

/* M12 Cài đặt: đổi là gửi settings.set ngay (extension ghi Settings rồi gửi lại settings.state). */
function settingsView(): HTMLElement {
  const box = el('section', { class: 'm12-box' });
  const lines = env?.checks.map((c) => ({ label: c.label, status: c.status })) ?? null;
  box.innerHTML = renderSettings(ai, settings, sTab, lines);
  const set = (patch: Record<string, unknown>) => post({ type: 'settings.set', patch });
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const tab = t.closest<HTMLButtonElement>('button[data-stab]');
    if (tab) {
      sTab = tab.dataset.stab as SettingsTab;
      return screen('M12');
    }
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const b = t.closest<HTMLButtonElement>('button');
    if (!b || b.disabled) return;
    // Nút nằm trong label của radio (vd. Đặt key): không để bấm nút chọn luôn radio.
    if (b.closest('label')) e.preventDefault();
    if (b.dataset.setAct === 'openJson') post({ type: 'settings.openJson' });
    else if (b.dataset.set === 'models.reset') set({ key: 'models.reset' });
    else if (b.dataset.resetAgent) set({ key: 'model', agent: b.dataset.resetAgent, value: null });
    else if (b.dataset.step === 'workers' && settings) set({ key: 'workers', value: Math.min(6, Math.max(1, settings.workers + Number(b.dataset.d))) });
    else if (b.dataset.setBool) set({ key: b.dataset.setBool, value: b.getAttribute('aria-checked') !== 'true' });
    else if (b.dataset.action === 'limits.save') saveLimits(box);
    else if (b.dataset.action === 'ai.setKey') post({ type: 'ai.setKey', ...(b.dataset.provider ? { provider: b.dataset.provider } : {}) });
    else if (b.dataset.action) post({ type: b.dataset.action });
  });
  box.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.matches('select.model')) set({ key: 'model', agent: t.dataset.agent, value: t.value });
    else if (t.matches('input[type="radio"][name="ai.mode"], input[type="radio"][name="models.preset"]')) set({ key: t.name, value: t.value });
    else if (t.matches('input[data-set-num]')) {
      const i = t as HTMLInputElement;
      const v = Math.floor(Number(i.value));
      // Ngoài khoảng thì không gửi (extension cũng kiểm lại); báo ngay trên ô.
      const ok = Number.isFinite(v) && v >= Number(i.min) && v <= Number(i.max);
      i.setAttribute('aria-invalid', String(!ok));
      if (ok) set({ key: i.dataset.setNum, value: v });
    }
  });
  return box;
}

/* M9 Kiểm tra môi trường + AI và model */
function envView(): HTMLElement {
  const box = el('section', { class: 'm9-box' });
  box.innerHTML = renderEnv(env as Parameters<typeof renderEnv>[0], ai);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (b && !b.disabled) post({ type: b.dataset.action });
  });
  return box;
}

function teamView(): HTMLElement {
  const box = el('section', { class: 'team-box' });
  // Chạy thử bằng Agent giả thì không vẽ dữ liệu dự án thật.
  box.innerHTML = team ? renderTeam(team, view) : '<p class="muted">Đang tải…</p>';
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (!b || b.disabled) return;
    if (b.dataset.action === 'result.prompt') post({ type: 'result.open', target: 'prompt' });
    else vscode.postMessage({ type: b.dataset.action });
  });
  return box;
}

/* M2 Chức năng & hỏi lại */
function m2View(): HTMLElement {
  const box = el('section', { class: 'm2-box' });
  box.innerHTML = renderM2(view, m2d);
  box.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (!m2d) return;
    if (t.dataset.keep) m2d.removed = t.checked ? m2d.removed.filter((x) => x !== t.dataset.keep) : [...m2d.removed, t.dataset.keep];
    else if (t.dataset.q) m2d.answers[t.dataset.q] = t.value;
    else if (t.matches('[data-lock]')) m2d.locked = t.checked;
    else if (t.matches('[data-added]')) m2d.added = t.value;
    screen('M2');
  });
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (!b || b.disabled || !m2d || !view?.proposal) return;
    const added = box.querySelector<HTMLTextAreaElement>('[data-added]');
    if (added) m2d.added = added.value;
    if (b.dataset.action === 'm2.all' || b.dataset.action === 'm2.none') {
      m2d.removed = b.dataset.action === 'm2.all' ? [] : view.proposal.data.features.map((f) => f.id);
      screen('M2');
    } else if (b.dataset.action === 'm2.suggest') {
      for (const q of view.proposal.data.questions) m2d.answers[q.id] = q.suggested;
      screen('M2');
    } else if (b.dataset.action === 'm2.confirm') post({ type: 'm2.confirm', features: m2Features(view, m2d), answers: m2d.answers, stackLocked: true });
  });
  return box;
}

/* M11 Duyệt giao diện */
let m11Tab: string | null = null;
/** Hướng đang xem thử (chỉ trong webview, không chạy Agent). */
let m11Preview: string | null = null;
/** Yêu cầu vừa gửi giống đổi nghiệp vụ: chờ người dùng chọn mở phiếu hay chỉ sửa giao diện. */
let m11Confirm: M11Confirm | null = null;
function m11View(): HTMLElement {
  const box = el('section', { class: 'm11-box' });
  box.innerHTML = renderM11(view, m11Tab, m11Preview, m11Confirm);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const tab = t.closest<HTMLButtonElement>('button[data-tab]');
    if (tab) {
      m11Tab = tab.dataset.tab!;
      return screen('M11');
    }
    const pv = t.closest<HTMLButtonElement>('button[data-preview]');
    if (pv) {
      m11Preview = pv.dataset.preview!;
      m11Tab = null;
      return screen('M11');
    }
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (b?.dataset.action === 'ui.choose') {
      // Hiện lựa chọn ngay (không chờ extension ghi file và gửi lại view), rồi mới gửi đi.
      const direction = b.dataset.direction!;
      if (view) view = { ...view, uiChoice: direction };
      m11Preview = direction;
      m11Tab = null;
      screen('M11');
      post({ type: 'ui.choose', direction });
    }
    else if (b?.dataset.action === 'ui.request.business' || b?.dataset.action === 'ui.request.ui') {
      const scope = b.dataset.action === 'ui.request.business' ? ('business' as const) : ('ui' as const);
      const text = m11Confirm?.text ?? '';
      m11Confirm = null;
      screen('M11');
      if (text) {
        post({ type: 'ui.request', text, scope });
        const msg = scope === 'business'
          ? `Đã mở phiếu cho Spec và Mô hình nghiệp vụ: "${text.slice(0, 80)}". Đội Agent làm lại từ phân tích; xong thì duyệt lại thiết kế và giao diện.`
          : `Đã gửi "${text.slice(0, 80)}". Agent UX/UI đang sửa giao diện, xong màn này tự cập nhật.`;
        app.querySelector('.m11-request')?.after(el('p', { class: 'note', role: 'status' }, msg));
      }
    } else if (b?.dataset.action === 'ui.request.cancel') {
      m11Confirm = null;
      screen('M11');
    }
    else if (b?.dataset.action === 'ui.approve') post({ type: 'ui.approve' });
    else if (b?.dataset.action === 'ui.openBrowser') post({ type: 'ui.openBrowser' });
  });
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = (new FormData(e.target as HTMLFormElement).get('ui-request') ?? '').toString().trim();
    if (text.length < 3) return;
    post({ type: 'ui.request', text });
    // Báo ngay là đã nhận (Agent UX/UI sửa từ bản gốc + mọi yêu cầu; xong thì màn tự cập nhật).
    const form = e.target as HTMLFormElement;
    form.reset();
    form.after(el('p', { class: 'note', role: 'status' }, `Đã gửi "${text.slice(0, 80)}". Agent UX/UI đang sửa giao diện, xong màn này tự cập nhật.`));
  });
  return box;
}

/* M5 GitHub */
function ghView(): HTMLElement {
  const box = el('section', { class: 'gh-box' });
  if (!gh) return loading('Đang đọc git của khung…');
  box.innerHTML = renderGithub(gh, new Date());
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const o = t.closest<HTMLButtonElement>('button[data-gh-opt]');
    if (o && !o.disabled) {
      post({ type: 'gh.option', key: o.dataset.ghOpt, value: o.getAttribute('aria-checked') !== 'true' });
      return;
    }
    const b = t.closest<HTMLButtonElement>('button[data-gh]');
    if (!b || b.disabled) return;
    if (b.dataset.gh === 'config') {
      const f = new FormData(box.querySelector<HTMLFormElement>('form[data-form="gh-config"]')!);
      const repoName = f.get('repoName');
      post({
        type: 'gh.config',
        repoName: typeof repoName === 'string' && repoName.trim() ? repoName.trim() : null,
        topics: String(f.get('topics') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20),
        branch: (f.get('branch') as string | null) || null,
      });
    } else post({ type: `gh.${b.dataset.gh}` });
  });
  return box;
}

/* M10 Bộ tri thức */
function kbDraft(): KnowledgeSystem | null {
  if (!kb?.selected) return null;
  const mine = kb.mine.find((k) => k.id === kb!.selected);
  if (!mine) return null;
  if (!kb.draft || kb.draft.id !== mine.id) kb.draft = structuredClone(mine);
  return kb.draft;
}
function kbChanged(): void {
  kb!.dirty = true;
  kb!.error = null;
}
function kbView(): HTMLElement {
  const box = el('section', { class: 'kb-box' });
  if (!kb) return loading('Đang đọc bộ tri thức…');
  box.innerHTML = renderKnowledge(kb);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const sel = t.closest<HTMLButtonElement>('button[data-select]');
    if (sel) {
      kb = { ...kb!, selected: sel.dataset.select!, draft: null, dirty: false, error: null };
      return screen('M10');
    }
    const a = t.closest<HTMLButtonElement>('button[data-kb]');
    if (a && !a.disabled) {
      const act = a.dataset.kb!;
      if (act === 'copy' || act === 'remove') post({ type: `kb.${act}`, id: kb!.selected });
      else if (act === 'save') post({ type: 'kb.save', id: kb!.selected, system: kbDraft() });
      else post({ type: `kb.${act}` });
      return;
    }
    const d = kbDraft();
    if (!d) return;
    const del = t.closest<HTMLButtonElement>('button[data-del]');
    if (del) {
      (d[del.dataset.del as 'features' | 'roles' | 'nfr'] as unknown[]).splice(Number(del.dataset.i), 1);
      kbChanged();
      return screen('M10');
    }
    const row = t.closest<HTMLButtonElement>('button[data-add-row]');
    if (row) {
      if (row.dataset.addRow === 'roles') d.roles.push({ name: '', does: '' });
      else d.nfr.push({ label: '', value: '' });
      kbChanged();
      screen('M10');
    }
  });
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = kbDraft();
    const text = String(new FormData(e.target as HTMLFormElement).get('value') ?? '').trim();
    if (!d || text.length < 2) return;
    if (!d.features.some((f) => f.toLowerCase() === text.toLowerCase())) d.features.push(text);
    kbChanged();
    screen('M10');
    app.querySelector<HTMLInputElement>('form[data-add] input')?.focus();
  });
  // Gõ vào ô: cập nhật bản nháp, không vẽ lại (giữ con trỏ), chỉ bật nút Lưu.
  box.addEventListener('input', (e) => {
    const i = e.target as HTMLInputElement;
    const path = i.dataset.field;
    const d = kbDraft();
    if (!path || !d) return;
    const [k, idx, f] = path.split('.');
    if (k === 'name') d.name = i.value;
    else ((d[k as 'roles' | 'nfr'] as unknown as Record<string, string>[])[Number(idx)]!)[f!] = i.value;
    kbChanged();
    const save = app.querySelector<HTMLButtonElement>('button[data-kb="save"]');
    if (save) { save.disabled = false; save.removeAttribute('title'); }
  });
  return box;
}

/* M4 Kết quả */
function resultView(): HTMLElement {
  const box = el('section', { class: 'm4-box' });
  box.innerHTML = renderResult(view, m4Tab);
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const s = t.closest<HTMLButtonElement>('button[data-screen]');
    if (s) return go(s.dataset.screen!);
    const b = t.closest<HTMLButtonElement>('button[data-action]');
    if (b?.dataset.action === 'result.prompt') post({ type: 'result.open', target: 'prompt' });
    else if (b?.dataset.action === 'result.folder') post({ type: 'result.open', target: 'folder' });
    else if (b?.dataset.action === 'result.report') post({ type: 'result.open', target: 'report' });
    else if (b?.dataset.action === 'build.start') {
      const mode = box.querySelector<HTMLInputElement>('input[name="buildMode"]:checked')?.value === 'parallel' ? 'parallel' : 'sequential';
      post({ type: 'build.start', mode });
    } else if (b?.dataset.action === 'build.rescaffold') post({ type: 'build.rescaffold' });
    else if (b?.dataset.action === 'build.openWebsite') post({ type: 'build.openWebsite' });
    else if (b?.dataset.action === 'options.save') {
      const f = new FormData(box.querySelector<HTMLFormElement>('form[data-form="options"]')!);
      post({ type: 'project.options', runMode: f.get('runMode') === 'review' ? 'review' : 'auto', workers: Math.min(6, Math.max(1, Number(f.get('workers')) || 3)), buildAfterScaffold: f.has('buildAfterScaffold') });
    }
    const fb = t.closest<HTMLButtonElement>('button[data-file]');
    if (fb) post({ type: 'file.open', path: fb.dataset.file });
  });
  return box;
}

function screen(id: string): void {
  document.body.dataset.screen = id;
  const head = el('header', {}, el('h1', {}, TITLE[id] ?? id));
  if (id === 'M9') {
    app.replaceChildren(envView());
    return;
  }
  if (id === 'M3') {
    app.replaceChildren(teamView());
    return;
  }
  if (id === 'M0') {
    app.replaceChildren(projectsView());
    return;
  }
  if (id === 'M1') {
    app.replaceChildren(head, newProjectView());
    return;
  }
  if (id === 'M2') {
    app.replaceChildren(head, m2View());
    return;
  }
  if (id === 'M4') {
    app.replaceChildren(resultView());
    return;
  }
  if (id === 'M11') {
    app.replaceChildren(head, m11View());
    return;
  }
  if (id === 'M5') {
    app.replaceChildren(ghView());
    return;
  }
  if (id === 'M10') {
    app.replaceChildren(kbView());
    return;
  }
  if (id === 'M6') {
    app.replaceChildren(storyView());
    return;
  }
  if (id === 'M8') {
    app.replaceChildren(dashView());
    return;
  }
  if (id === 'M12') {
    app.replaceChildren(settingsView());
    return;
  }
  if (id === 'M7') {
    app.replaceChildren(usageView());
    return;
  }
  app.replaceChildren(head, el('div', { class: 'card' }, el('b', {}, 'Đang làm'), el('p', { class: 'muted' }, 'Màn hình này đang được xây dựng theo mockup đã duyệt.')));
}

window.addEventListener('message', (e: MessageEvent<Incoming>) => {
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.type === 'state' && 'screen' in m) {
    env = m.env ?? env;
    if (document.body.dataset.screen !== 'sidebar') screen(m.screen);
  } else if (m.type === 'env.report' && 'report' in m) {
    env = m.report;
    if (document.body.dataset.screen === 'M9') screen('M9');
    else if (document.body.dataset.screen === 'M12' && sTab === 'env') screen('M12');
  } else if (m.type === 'run.snapshot' && 'snapshot' in m) {
    team = m.snapshot;
    if (document.body.dataset.screen === 'M3') screen('M3');
  } else if (m.type === 'ai.status' && 'status' in m) {
    ai = m.status;
    const cur = document.body.dataset.screen;
    if (cur === 'M9' || cur === 'M12') screen(cur);
  } else if (m.type === 'settings.state' && 'view' in m) {
    settings = (m as unknown as Extract<ToWebview, { type: 'settings.state' }>).view;
    if (document.body.dataset.screen === 'M12') screen('M12');
  } else if (m.type === 'projects.list' && 'projects' in m) {
    projects = m.projects;
    if (document.body.dataset.screen === 'M0') screen('M0');
  } else if (m.type === 'm1.state' && 'state' in m) {
    const prevMode = m1?.aiMode;
    m1 = m.state;
    if (draft && prevMode && m1.aiMode && prevMode !== m1.aiMode) {
      draft.preset = m1.preset;
      draft.models = { ...m1.models };
    }
    if (document.body.dataset.screen === 'M1') screen('M1');
  } else if (m.type === 'gh.state' && 'view' in m) {
    gh = (m as unknown as Extract<ToWebview, { type: 'gh.state' }>).view;
    if (document.body.dataset.screen === 'M5') screen('M5');
  } else if (m.type === 'kb.state' && 'builtIn' in m) {
    const k = m as unknown as Extract<ToWebview, { type: 'kb.state' }>;
    // Lỗi kiểm cấu trúc: giữ bản đang sửa để người dùng sửa tiếp; lưu được thì bỏ bản nháp.
    const selected = k.select ?? kb?.selected ?? k.builtIn[0]?.id ?? null;
    const keep = k.error && kb?.draft && kb.draft.id === selected;
    kb = { builtIn: k.builtIn, mine: k.mine, selected, draft: keep ? kb!.draft : null, dirty: keep ? kb!.dirty : false, error: k.error };
    if (document.body.dataset.screen === 'M10') screen('M10');
  } else if (m.type === 'sidebar.state' && 'state' in m) {
    sideState = m.state as SidebarState;
    if (document.body.dataset.screen === 'sidebar') sidebar();
  } else if (m.type === 'story.state' && 'view' in m) {
    story = { view: m.view };
    if (document.body.dataset.screen === 'M6') screen('M6');
  } else if (m.type === 'dashboard.state' && 'view' in m) {
    dash = m.view;
    if (document.body.dataset.screen === 'M8') screen('M8');
  } else if (m.type === 'usage.report' && 'report' in m) {
    usage = { report: m.report, ai: m.ai };
    if (document.body.dataset.screen === 'M7') screen('M7');
  } else if (m.type === 'project.view' && 'view' in m) {
    view = m.view;
    if (view?.proposal && m2d?.hash !== view.proposal.hash) m2d = m2Draft(view);
    else if (!view?.proposal) m2d = null;
    const cur = document.body.dataset.screen;
    if (cur === 'M2' || cur === 'M3' || cur === 'M4' || cur === 'M11') screen(cur);
  } else if (m.type === 'ui.confirmBusiness' && 'term' in m) {
    // Extension thấy yêu cầu ở M11 giống đổi nghiệp vụ: chưa ghi gì, hỏi lại người dùng.
    m11Confirm = { text: m.text, term: m.term };
    if (document.body.dataset.screen === 'M11') screen('M11');
  } else if (m.type === 'error' && 'message' in m) {
    const note = el('div', { class: 'error', role: 'alert' }, m.message);
    app.prepend(note);
    setTimeout(() => note.remove(), 6000);
  }
});

if (document.body.dataset.screen === 'sidebar') sidebar();
else screen(document.body.dataset.screen ?? 'M0');
vscode.postMessage({ type: 'ready' });

/* Thanh tab dự án (M4, M5, M6): Story → M6, GitHub → M5, còn lại là tab của M4. */
app.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-ptab]');
  if (!t) return;
  const tab = t.dataset.ptab as ProjectTab;
  if (tab === 'story') go('M6');
  else if (tab === 'github') go('M5');
  else {
    m4Tab = tab;
    if (document.body.dataset.screen === 'M4') screen('M4');
    else go('M4');
  }
});
