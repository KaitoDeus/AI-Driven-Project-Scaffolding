import { describe, expect, it } from 'vitest';
import { ScreenId } from '@aipso/contracts';
import { placementOf } from './placement.js';
import { renderHtml } from './html.js';
import { routeMessage, type RouteDeps } from './router.js';

describe('placementOf', () => {
  it('M3 và M8 mở tab riêng', () => {
    expect(placementOf('M3').panelKey).toBe('M3');
    expect(placementOf('M8').panelKey).toBe('M8');
  });
  it('các màn còn lại dùng chung tab chính', () => {
    for (const s of ScreenId.options.filter((x) => x !== 'M3' && x !== 'M8')) expect(placementOf(s).panelKey).toBe('main');
  });
  it('tiêu đề tab có tiền tố AIPSO', () => {
    expect(placementOf('M1').title).toBe('AIPSO: Dự án mới');
    expect(placementOf('M11').title).toBe('AIPSO: Duyệt giao diện');
  });
});

describe('renderHtml', () => {
  const html = renderHtml({ cspSource: 'vscode-webview://abc', nonce: 'N0nce', scriptUri: 'vscode-webview://abc/webview.js', styleUri: 'vscode-webview://abc/webview.css', screen: 'M9' });
  it('CSP chặt, script chỉ chạy theo nonce', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-N0nce'");
    expect(html).toContain('<script nonce="N0nce" src="vscode-webview://abc/webview.js">');
  });
  it('logo AIPSO từ thư mục media của extension (thanh bên, đầu trang)', () => {
    const withMark = renderHtml({ cspSource: 'vscode-webview://abc', nonce: 'N', scriptUri: 's', styleUri: 'c', screen: 'sidebar', markUri: 'vscode-webview://abc/media/aipso-mark.png' });
    expect(withMark).toContain('data-mark="vscode-webview://abc/media/aipso-mark.png"');
    expect(html).not.toContain('data-mark');
  });
  it('thư mục media cho avatar Agent (data-media), không có thì không ghi', () => {
    const withMedia = renderHtml({ cspSource: 'vscode-webview://abc', nonce: 'N', scriptUri: 's', styleUri: 'c', screen: 'M3', mediaUri: 'vscode-webview://abc/media' });
    expect(withMedia).toContain('data-media="vscode-webview://abc/media"');
    expect(html).not.toContain('data-media');
  });
  it('không tải gì từ mạng', () => {
    expect(html).not.toMatch(/https?:\/\//);
  });
  it('ghi màn hiện tại vào body', () => {
    expect(html).toContain('data-screen="M9"');
  });
});

function deps(trusted = true) {
  const calls: string[] = [];
  const d: RouteDeps = {
    isTrusted: () => trusted,
    kb: (a, id) => { calls.push(`kb:${a}:${id ?? ''}`); },
    github: (a) => { calls.push(`gh:${a}`); },
    open: (s) => { calls.push(`open:${s}`); },
    openExternal: (u) => { calls.push(`ext:${u}`); },
    recheck: () => { calls.push('recheck'); },
    sendState: () => { calls.push('state'); },
    postError: (m) => { calls.push(`error:${m}`); },
    log: (m) => { calls.push(`log:${m}`); },
    runDemo: () => { calls.push('runDemo'); },
    pauseRun: () => { calls.push('pauseRun'); },
    resumeRun: () => { calls.push('resumeRun'); },
    cancelAutoResume: () => { calls.push('cancelAutoResume'); },
    testAi: () => { calls.push('testAi'); },
    setKey: () => { calls.push('setKey'); },
    screenData: (sc) => { calls.push(`data:${sc}`); },
    projectAction: (id, a) => { calls.push(`project:${a}:${id}`); },
    m1: (a) => { calls.push(`m1:${a}`); },
    createProject: () => { calls.push('create'); },
    searchSkills: (q: string) => { calls.push(`skills:${q}`); },
    saveLimits: (l) => { calls.push(`limits:${l.monthlyTokens}`); },
    confirmM2: (f, a) => { calls.push(`m2:${f.length}:${JSON.stringify(a)}`); },
    approveDesign: () => { calls.push('approve'); },
    choosePattern: (p) => { calls.push(`pattern:${p}`); },
    openResult: (t) => { calls.push(`result:${t}`); },
    dashboard: (id) => { calls.push(`dash:${id ?? 'all'}`); },
    ghOption: (k, v) => { calls.push(`ghopt:${k}:${v}`); },
    openFile: (f) => { calls.push(`file:${f}`); },
    saveOptions: (o) => { calls.push(`opts:${o.runMode}:${o.workers}:${o.buildAfterScaffold}`); },
    sidebarCommand: (c) => { calls.push(`side:${c}`); },
    ghConfig: (c) => { calls.push(`ghcfg:${c.repoName ?? '-'}:${c.topics.join(',')}:${c.branch ?? '-'}`); },
    settings: (p) => { calls.push(`set:${p.key}:${'value' in p ? String(p.value) : ''}`); },
    openSettingsJson: () => { calls.push('settingsJson'); },
    build: (a, mode) => { calls.push(`build:${a}${mode ? `:${mode}` : ''}`); },
    ui: (a, v) => { calls.push(`ui:${a}${v ? `:${v}` : ''}`); },
  };
  return { d, calls };
}

describe('routeMessage', () => {
  it('thông điệp sai kiểu thì ghi log và bỏ qua, không ném lỗi', async () => {
    const { d, calls } = deps();
    await expect(routeMessage({ type: 'navigate', screen: 'M99' }, d)).resolves.toBeUndefined();
    await routeMessage('rác', d);
    expect(calls.every((c) => c.startsWith('log:'))).toBe(true);
    expect(calls).toHaveLength(2);
  });
  it('navigate mở đúng màn rồi gửi dữ liệu của màn đó', async () => {
    const { d, calls } = deps();
    await routeMessage({ type: 'navigate', screen: 'M6' }, d);
    expect(calls).toEqual(['open:M6', 'data:M6']);
  });
  it('mở M9 thì chạy kiểm tra môi trường', async () => {
    const { d, calls } = deps();
    await routeMessage({ type: 'navigate', screen: 'M9' }, d);
    expect(calls).toEqual(['open:M9', 'data:M9', 'recheck']);
  });
  it('chỉ mở website localhost', async () => {
    const { d, calls } = deps();
    await routeMessage({ type: 'openExternal', url: 'http://localhost:3000' }, d);
    await routeMessage({ type: 'openExternal', url: 'https://evil.example' }, d);
    expect(calls[0]).toBe('ext:http://localhost:3000');
    expect(calls[1]).toMatch(/^log:/);
  });
  it('thư mục chưa tin cậy thì chặn chạy tiếp', async () => {
    const { d, calls } = deps(false);
    await routeMessage({ type: 'run.resume' }, d);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^error:.*Workspace Trust/);
  });
  it('run.demo khi chưa tin cậy → báo lỗi, không chạy', async () => {
    const { d, calls } = deps(false);
    await routeMessage({ type: 'run.demo' }, d);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^error:.*Workspace Trust/);
  });
  it('đã tin cậy: run.demo, run.pause, run.resume gọi bộ chạy', async () => {
    const { d, calls } = deps(true);
    await routeMessage({ type: 'run.demo' }, d);
    await routeMessage({ type: 'run.pause' }, d);
    await routeMessage({ type: 'run.resume' }, d);
    expect(calls).toEqual(['runDemo', 'pauseRun', 'resumeRun']);
  });
  it('ai.probe (nút Thử kết nối AI trên M9) gọi thử kết nối, không cần Workspace Trust', async () => {
    const { d, calls } = deps(false);
    await routeMessage({ type: 'ai.probe' }, d);
    expect(calls).toEqual(['testAi']);
  });
  const ID = '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61';
  it('M0: mở thư mục, gỡ, tìm lại không cần Workspace Trust; khôi phục, chạy tiếp cần', async () => {
    const { d, calls } = deps(false);
    for (const action of ['open', 'remove', 'relocate', 'restore', 'resume']) await routeMessage({ type: 'projects.action', id: ID, action }, d);
    expect(calls.slice(0, 3)).toEqual([`project:open:${ID}`, `project:remove:${ID}`, `project:relocate:${ID}`]);
    expect(calls.slice(3).every((c) => c.startsWith('error:'))).toBe(true);
  });
  it('M1: chọn thư mục, tài liệu; tạo dự án cần Workspace Trust; M7 lưu hạn mức; Đặt key', async () => {
    const trusted = deps(true);
    await routeMessage({ type: 'm1.pickDir' }, trusted.d);
    await routeMessage({ type: 'm1.pickDocs' }, trusted.d);
    await routeMessage({ type: 'm1.create', draft: { name: 'x' } }, trusted.d);
    await routeMessage({ type: 'limits.save', limits: { monthlyTokens: 5000000, monthlyUsd: 0, warnPercent: 80, onLimit: 'pause', perRunTokens: 0 } }, trusted.d);
    await routeMessage({ type: 'ai.setKey' }, trusted.d);
    expect(trusted.calls).toEqual(['m1:pickDir', 'm1:pickDocs', 'create', 'limits:5000000', 'setKey']);
    const untrusted = deps(false);
    await routeMessage({ type: 'm1.create', draft: {} }, untrusted.d);
    expect(untrusted.calls[0]).toMatch(/^error:.*Workspace Trust/);
  });
  it('M2 xác nhận và Duyệt thiết kế cần Workspace Trust; M4 mở kết quả thì không', async () => {
    const feature = { id: 'F01', name: 'Đặt món', description: '', module: 'orders', priority: 'Must' };
    const ok = deps(true);
    await routeMessage({ type: 'm2.confirm', features: [feature], answers: { Q1: 'Có' }, stackLocked: true }, ok.d);
    await routeMessage({ type: 'design.approve' }, ok.d);
    await routeMessage({ type: 'design.choosePattern', pattern: 'split-admin' }, ok.d);
    await routeMessage({ type: 'result.open', target: 'prompt' }, ok.d);
    expect(ok.calls).toEqual(['m2:1:{"Q1":"Có"}', 'approve', 'pattern:split-admin', 'result:prompt']);
    const no = deps(false);
    await routeMessage({ type: 'm2.confirm', features: [feature], answers: {}, stackLocked: true }, no.d);
    await routeMessage({ type: 'design.approve' }, no.d);
    await routeMessage({ type: 'result.open', target: 'folder' }, no.d);
    expect(no.calls[0]).toMatch(/^error:/);
    expect(no.calls[1]).toMatch(/^error:/);
    expect(no.calls[2]).toBe('result:folder');
    await routeMessage({ type: 'result.open', target: 'report' }, no.d);
    expect(no.calls[3]).toBe('result:report');
  });
  it('M2 chưa khóa stack hoặc không có chức năng nào: bỏ qua', async () => {
    const { d, calls } = deps(true);
    await routeMessage({ type: 'm2.confirm', features: [], answers: {}, stackLocked: true }, d);
    await routeMessage({ type: 'm2.confirm', features: [{ id: 'F01', name: 'x', description: '', module: 'a', priority: 'Must' }], answers: {}, stackLocked: false }, d);
    expect(calls.every((c) => c.startsWith('log:'))).toBe(true);
  });
  it('ready gửi trạng thái, env.recheck chạy kiểm tra lại', async () => {
    const { d, calls } = deps();
    await routeMessage({ type: 'ready' }, d);
    await routeMessage({ type: 'env.recheck' }, d);
    expect(calls).toEqual(['state', 'recheck']);
  });
  it('M11: chọn hướng, gõ yêu cầu sửa, duyệt giao diện, mở trình duyệt; thư mục chưa tin cậy thì chặn việc chạy tiếp', async () => {
    const { d, calls } = deps();
    await routeMessage({ type: 'ui.choose', direction: 'achromatic-ledger' }, d);
    await routeMessage({ type: 'ui.request', text: 'Nút đặt to hơn' }, d);
    await routeMessage({ type: 'ui.approve' }, d);
    await routeMessage({ type: 'ui.openBrowser' }, d);
    expect(calls).toEqual(['ui:choose:achromatic-ledger', 'ui:request:Nút đặt to hơn', 'ui:approve', 'ui:openBrowser']);
    const blocked = deps(false);
    await routeMessage({ type: 'ui.approve' }, blocked.d);
    await routeMessage({ type: 'ui.openBrowser' }, blocked.d);
    expect(blocked.calls).toEqual([expect.stringMatching(/^error:/), 'ui:openBrowser']);
  });
  it('M11: hướng có ký tự lạ hoặc yêu cầu rỗng bị chặn ở bước kiểm thông điệp', async () => {
    const { d, calls } = deps();
    await routeMessage({ type: 'ui.choose', direction: '../../etc' }, d);
    await routeMessage({ type: 'ui.request', text: '  ' }, d);
    expect(calls.every((c) => c.startsWith('log:'))).toBe(true);
  });
});

describe('M4: Build đủ chức năng', () => {
  it('bắt đầu build (lần lượt/song song) và dựng lại khung cần Workspace Trust; Mở website cũng vậy', async () => {
    const ok = deps(true);
    await routeMessage({ type: 'build.start', mode: 'parallel' }, ok.d);
    await routeMessage({ type: 'build.start', mode: 'sequential' }, ok.d);
    await routeMessage({ type: 'build.rescaffold' }, ok.d);
    await routeMessage({ type: 'build.openWebsite' }, ok.d);
    expect(ok.calls).toEqual(['build:start:parallel', 'build:start:sequential', 'build:rescaffold', 'build:openWebsite']);
    const no = deps(false);
    await routeMessage({ type: 'build.start', mode: 'parallel' }, no.d);
    expect(no.calls[0]).toMatch(/^error:.*Workspace Trust/);
    await routeMessage({ type: 'build.start', mode: 'nhanh' }, ok.d);
    expect(ok.calls.filter((c) => c.startsWith('build:'))).toHaveLength(4);
  });
});

describe('M8: Dashboard', () => {
  it('chọn dự án (hoặc tất cả) không cần Workspace Trust', async () => {
    const { d, calls } = deps(false);
    await routeMessage({ type: 'dashboard.select', id: 'abc' }, d);
    await routeMessage({ type: 'dashboard.select', id: null }, d);
    expect(calls).toEqual(['dash:abc', 'dash:all']);
  });
});

describe('tab dự án, công tắc GitHub, khung bên', () => {
  it('công tắc GitHub và lưu cấu hình ghi vào dự án: cần Workspace Trust; mở file, lệnh khung bên thì không', async () => {
    const ok = deps(true);
    await routeMessage({ type: 'gh.option', key: 'autoPush', value: true }, ok.d);
    await routeMessage({ type: 'project.options', runMode: 'review', workers: 4, buildAfterScaffold: true }, ok.d);
    await routeMessage({ type: 'file.open', path: 'docs/TASKS.md' }, ok.d);
    await routeMessage({ type: 'sidebar.command', cmd: 'settings' }, ok.d);
    expect(ok.calls).toEqual(['ghopt:autoPush:true', 'opts:review:4:true', 'file:docs/TASKS.md', 'side:settings']);
    const no = deps(false);
    await routeMessage({ type: 'gh.option', key: 'autoPush', value: true }, no.d);
    await routeMessage({ type: 'project.options', runMode: 'auto', workers: 2, buildAfterScaffold: false }, no.d);
    await routeMessage({ type: 'file.open', path: 'PROMPT.md' }, no.d);
    expect(no.calls[0]).toMatch(/^error:/);
    expect(no.calls[1]).toMatch(/^error:/);
    expect(no.calls[2]).toBe('file:PROMPT.md');
  });
  it('M12 Cài đặt ghi Settings không cần Workspace Trust; M5 Kho ghi vào dự án nên cần', async () => {
    const { d, calls } = deps(false);
    await routeMessage({ type: 'settings.set', patch: { key: 'model', agent: 'build', value: 'claude-opus-5-5' } }, d);
    await routeMessage({ type: 'settings.set', patch: { key: 'workers', value: 2 } }, d);
    await routeMessage({ type: 'settings.openJson' }, d);
    await routeMessage({ type: 'gh.config', repoName: 'a-aipso', topics: ['react'], branch: 'main' }, d);
    expect(calls.slice(0, 3)).toEqual(['set:model:claude-opus-5-5', 'set:workers:2', 'settingsJson']);
    expect(calls[3]).toMatch(/^error:.*Workspace Trust/);
    const t = deps(true);
    await routeMessage({ type: 'gh.config', repoName: 'a-aipso', topics: ['react'], branch: 'main' }, t.d);
    expect(t.calls).toEqual(['ghcfg:a-aipso:react:main']);
  });
});
