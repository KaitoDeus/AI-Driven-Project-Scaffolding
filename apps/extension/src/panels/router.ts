import { parseToExtension, type Feature, type KnowledgeSystem, type ScreenId, type SettingsPatch, type ToExtension, type UsageLimits } from '@aipso/contracts';
import { assertTrusted } from '../guards.js';

type ProjectAction = Extract<ToExtension, { type: 'projects.action' }>['action'];

export type RouteDeps = {
  isTrusted: () => boolean;
  open: (screen: ScreenId) => void;
  openExternal: (url: string) => void;
  recheck: () => void | Promise<void>;
  sendState: () => void;
  postError: (message: string) => void;
  log: (message: string) => void;
  runDemo: () => void;
  pauseRun: () => void;
  resumeRun: () => void;
  /** Hủy hẹn tự chạy tiếp (hết hạn mức gói Claude). */
  cancelAutoResume: () => void | Promise<void>;
  /** Thử kết nối AI: gọi AI 1 lượt ngắn trong thư mục tạm, không đụng workspace nên không cần Workspace Trust. */
  testAi: () => void | Promise<void>;
  setKey: (provider?: 'anthropic' | 'gemini') => void | Promise<void>;
  /** Gửi dữ liệu của màn vừa mở (M0 danh sách dự án, M1 trạng thái form, M7 usage, M9 AI). */
  screenData: (screen: ScreenId) => void | Promise<void>;
  projectAction: (id: string, action: ProjectAction, screen?: 'M2' | 'M3' | 'M11') => void | Promise<void>;
  m1: (action: 'pickDir' | 'pickDocs' | 'clearDocs') => void | Promise<void>;
  createProject: (draft: Record<string, unknown>) => void | Promise<void>;
  /** M1: tìm skill trên skills.sh cho ô skill. */
  searchSkills: (query: string) => void | Promise<void>;
  saveLimits: (limits: UsageLimits) => void | Promise<void>;
  /** M2: lưu bộ chức năng, câu trả lời, khóa stack rồi chạy tiếp. */
  confirmM2: (features: Feature[], answers: Record<string, string>, skills?: string[]) => void | Promise<void>;
  approveDesign: () => void | Promise<void>;
  choosePattern: (pattern: string) => void | Promise<void>;
  /** M11: chọn hướng, yêu cầu sửa, duyệt giao diện (đều chạy tiếp), mở trang tổng bằng trình duyệt. */
  ui: (action: 'choose' | 'request' | 'approve' | 'openBrowser', value?: string, scope?: 'ui' | 'business') => void | Promise<void>;
  openResult: (target: 'folder' | 'prompt' | 'report') => void | Promise<void>;
  /** M4 Build Agent: bắt đầu build (ghi input/build.json rồi chạy), xác nhận dựng lại khung, mở website. Đều cần Workspace Trust. */
  build: (action: 'start' | 'rescaffold' | 'openWebsite', mode?: 'sequential' | 'parallel') => void | Promise<void>;
  /** M8: xem Dashboard của một dự án (null = tất cả); chỉ đọc, không cần Workspace Trust. */
  dashboard: (id: string | null) => void | Promise<void>;
  /** M5: bật/tắt công tắc Cấu hình GitHub (ghi .aipso/input/github-options.json, cần Workspace Trust). */
  ghOption: (key: 'autoPush' | 'pushModuleBranches', value: boolean) => void | Promise<void>;
  /** Tab File: mở file trong thư mục khung (chỉ đọc, extension kiểm đường dẫn nằm trong khung). */
  openFile: (path: string) => void | Promise<void>;
  /** Tab Cấu hình: lưu cách chạy (ghi .aipso/input/run-options.json, cần Workspace Trust). */
  saveOptions: (o: { runMode: 'auto' | 'review'; workers: number; buildAfterScaffold: boolean }) => void | Promise<void>;
  /** M5 Kho: tên repo, topics, nhánh chính (ghi .aipso/input/github-options.json, cần Workspace Trust). */
  ghConfig: (c: { repoName: string | null; topics: string[]; branch: string | null }) => void | Promise<void>;
  /** M12 Cài đặt: ghi Settings aipso.* phạm vi người dùng (không đụng workspace nên không cần Workspace Trust). */
  settings: (patch: SettingsPatch) => void | Promise<void>;
  openSettingsJson: () => void | Promise<void>;
  /** Khung bên: mở Cài đặt hoặc trợ giúp. */
  sidebarCommand: (cmd: 'settings' | 'help') => void | Promise<void>;
  /** M10 Bộ tri thức: ghi globalStorage (không đụng workspace nên không cần Workspace Trust). */
  kb: (action: 'add' | 'copy' | 'save' | 'remove' | 'import' | 'export', id?: string, system?: KnowledgeSystem) => void | Promise<void>;
  /** M5 GitHub: init và push ghi vào thư mục dự án nên cần Workspace Trust. */
  github: (action: 'refresh' | 'init' | 'push' | 'open' | 'copyClone') => void | Promise<void>;
};

/** Thao tác ghi vào thư mục dự án hoặc chạy đội Agent: cần Workspace Trust. */
const NEEDS_TRUST = new Set<ProjectAction>(['restore', 'resume', 'propose', 'build', 'addSkill']);

function trusted(d: RouteDeps): boolean {
  try {
    assertTrusted(d.isTrusted());
    return true;
  } catch (e) {
    d.postError((e as Error).message);
    return false;
  }
}

/** Xử lý thông điệp từ webview. Sai kiểu thì ghi log và bỏ qua, không ném lỗi. */
export async function routeMessage(raw: unknown, d: RouteDeps): Promise<void> {
  const msg = parseToExtension(raw);
  if (!msg) {
    d.log(`Bỏ qua thông điệp không hợp lệ từ webview: ${JSON.stringify(raw)?.slice(0, 200)}`);
    return;
  }
  switch (msg.type) {
    case 'ready':
      d.sendState();
      return;
    case 'navigate':
      d.open(msg.screen);
      await d.screenData(msg.screen);
      // Mở màn Kiểm tra môi trường thì kiểm ngay, kể cả khi mở từ khung bên.
      if (msg.screen === 'M9') await d.recheck();
      return;
    case 'openExternal':
      d.openExternal(msg.url);
      return;
    case 'env.recheck':
      await d.recheck();
      return;
    case 'ai.probe':
      await d.testAi();
      return;
    case 'ai.setKey':
      await d.setKey(msg.provider);
      return;
    case 'projects.action':
      if (NEEDS_TRUST.has(msg.action) && !trusted(d)) return;
      await d.projectAction(msg.id, msg.action, msg.screen);
      return;
    case 'm1.pickDir':
    case 'm1.pickDocs':
    case 'm1.clearDocs':
      await d.m1(msg.type.slice(3) as 'pickDir' | 'pickDocs' | 'clearDocs');
      return;
    case 'skills.search':
      // Chỉ đọc danh mục công khai trên skills.sh, không ghi gì vào máy người dùng ngoài thư mục tạm.
      await d.searchSkills(msg.query);
      return;
    case 'm1.create':
      if (!trusted(d)) return;
      await d.createProject(msg.draft);
      return;
    case 'limits.save':
      await d.saveLimits(msg.limits);
      return;
    case 'm2.confirm':
      if (!trusted(d)) return;
      await d.confirmM2(msg.features, msg.answers, msg.skills);
      return;
    case 'design.approve':
      if (!trusted(d)) return;
      await d.approveDesign();
      return;
    case 'design.choosePattern':
      if (!trusted(d)) return;
      await d.choosePattern(msg.pattern);
      return;
    case 'ui.choose':
    case 'ui.request':
    case 'ui.approve':
      if (!trusted(d)) return;
      if (msg.type === 'ui.request') await d.ui('request', msg.text, msg.scope);
      else await d.ui(msg.type === 'ui.choose' ? 'choose' : 'approve', msg.type === 'ui.choose' ? msg.direction : undefined);
      return;
    case 'ui.openBrowser':
      await d.ui('openBrowser');
      return;
    case 'kb.add':
    case 'kb.import':
    case 'kb.export':
      await d.kb(msg.type.slice(3) as 'add' | 'import' | 'export');
      return;
    case 'kb.copy':
    case 'kb.remove':
      await d.kb(msg.type === 'kb.copy' ? 'copy' : 'remove', msg.id);
      return;
    case 'gh.init':
    case 'gh.push':
      if (!trusted(d)) return;
      await d.github(msg.type === 'gh.init' ? 'init' : 'push');
      return;
    case 'gh.refresh':
    case 'gh.open':
    case 'gh.copyClone':
      await d.github(msg.type.slice(3) as 'refresh' | 'open' | 'copyClone');
      return;
    case 'kb.save':
      await d.kb('save', msg.id, msg.system);
      return;
    case 'gh.option':
      if (!trusted(d)) return;
      await d.ghOption(msg.key, msg.value);
      return;
    case 'gh.config':
      if (!trusted(d)) return;
      await d.ghConfig({ repoName: msg.repoName, topics: msg.topics, branch: msg.branch });
      return;
    case 'settings.set':
      await d.settings(msg.patch);
      return;
    case 'settings.openJson':
      await d.openSettingsJson();
      return;
    case 'project.options':
      if (!trusted(d)) return;
      await d.saveOptions({ runMode: msg.runMode, workers: msg.workers, buildAfterScaffold: msg.buildAfterScaffold });
      return;
    case 'file.open':
      await d.openFile(msg.path);
      return;
    case 'sidebar.command':
      await d.sidebarCommand(msg.cmd);
      return;
    case 'dashboard.select':
      await d.dashboard(msg.id);
      return;
    case 'build.start':
    case 'build.rescaffold':
    case 'build.openWebsite':
      if (!trusted(d)) return;
      if (msg.type === 'build.start') await d.build('start', msg.mode);
      else await d.build(msg.type === 'build.rescaffold' ? 'rescaffold' : 'openWebsite');
      return;
    case 'result.open':
      await d.openResult(msg.target);
      return;
    case 'run.pause':
      d.pauseRun();
      return;
    case 'run.cancelAutoResume':
      await d.cancelAutoResume();
      return;
    case 'run.demo':
    case 'run.resume':
      if (!trusted(d)) return;
      if (msg.type === 'run.demo') d.runDemo();
      else d.resumeRun();
      return;
  }
}
