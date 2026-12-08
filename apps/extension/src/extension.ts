import { fork, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { confirmRescaffold, homeRoute, requestBuild, waitHealthy } from './projects/build-actions.js';
import { readDashboard } from './projects/dashboard.js';
import { resolveInside } from './projects/files.js';
import { readStory } from './projects/story.js';
import { freemem, homedir, tmpdir, totalmem } from 'node:os';
import * as vscode from 'vscode';
import { cliSkillSource, findBrowser, parseFind, queryOf, rankFor } from '@aipso/core/team';
import { addSkillsToKhung, splitWishes } from './projects/add-skill.js';
import { hasAgyOAuthToken } from '@aipso/llm';
import { BUILTIN_KNOWLEDGE, businessChangeHint, findKnowledge, GITHUB_OPTIONS_PATH, GithubOptions, GithubRecord, LLM_AGENTS, LLM_MODELS, ModelPreset, presetsForMode, type AiMode, type SettingsPatch, type SettingsView, ProjectFile, RunOptions, type KnowledgeSystem, STORE_PATHS, type AiProbe, type EnvReport, type NewProjectState, type ScreenId, type SkillCandidate, type ToWebview, type UsageLimits, type UsageReport } from '@aipso/contracts';
import { backupAipso, latestBackup, restoreAipso } from './projects/backup.js';
import { createProject, ProjectExistsError } from './projects/create.js';
import { formFromDraft } from './projects/draft.js';
import { ProjectRegistry, sameDir } from './projects/registry.js';
import { approveDesign, approveUi, chooseArch, chooseUi, readProjectView, requestUi, saveM2 } from './projects/view.js';
import { AipsoStore } from './store/aipso-store.js';
import { KnowledgeError, KnowledgeStore } from './knowledge/store.js';
import { initRepo } from './github/git.js';
import { PushError, pushToGithub, type GithubApi } from './github/push.js';
import { scanSecrets } from './github/secret-scan.js';
import { buildGithubView, khungOf, readGithubOptions, type GithubMemo } from './github/view.js';
import { aggregateUsage, blocksNewRun, readCalls } from './usage/usage.js';
import { defaultExec, runDoctor, type SysInfo } from './env/doctor.js';
import { PanelManager } from './panels/panel-manager.js';
import { routeMessage } from './panels/router.js';
import { SidebarProvider } from './panels/sidebar.js';
import { AutoResume } from './runner/auto-resume.js';
import { RunnerHost } from './runner/host.js';
import { handleVscodeLmRequest, type LmHostApi } from './runner/vscode-lm.js';
import { readAiConfig } from './ai-config.js';
import { registerUpdater } from './update/vscode-updater.js';

const GB = 1024 ** 3;
const round1 = (n: number) => Math.round(n * 10) / 10;

function vscodeLmApi(): LmHostApi | undefined {
  const lm = (vscode as unknown as { lm?: { selectChatModels?: () => Thenable<never[]> } }).lm;
  if (!lm?.selectChatModels) return undefined;
  return {
    selectChatModels: () => lm.selectChatModels!(),
    createTextPart: (text) => new vscode.LanguageModelTextPart(text),
    createImagePart: vscode.LanguageModelDataPart?.image ? (data, mime) => vscode.LanguageModelDataPart.image(data, mime) : undefined,
    createUserMessage: (parts) => vscode.LanguageModelChatMessage.User(parts as vscode.LanguageModelTextPart[]),
  };
}

async function sysInfo(secrets: vscode.SecretStorage): Promise<SysInfo> {
  const dir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
  const freeDiskGB = await statfs(dir).then((s) => round1((s.bavail * s.bsize) / GB), () => 0);
  const githubSignedIn = await Promise.resolve(vscode.authentication.getSession('github', ['repo'], { silent: true })).then((s) => !!s, () => false);
  const rawMode = vscode.workspace.getConfiguration('aipso').get<string>('ai.mode');
  const aiMode: AiMode = rawMode === 'apiKey' ? 'apiKey' : rawMode === 'gemini' ? 'gemini' : rawMode === 'antigravity' ? 'antigravity' : 'subscription';
  const apiKeySet = !!(await secrets.get('aipso.anthropicApiKey'));
  const geminiKeySet = !!(await secrets.get('aipso.geminiApiKey'));
  const vscodeLmCount = aiMode === 'antigravity'
    ? await Promise.resolve(vscodeLmApi()?.selectChatModels?.()).then((xs) => xs?.length ?? 0, () => 0)
    : undefined;
  return { totalMemGB: round1(totalmem() / GB), freeMemGB: round1(freemem() / GB), freeDiskGB, editorVersion: vscode.version, editorName: vscode.env.appName, githubSignedIn, aiMode, apiKeySet, geminiKeySet, agyOAuthSet: hasAgyOAuthToken(), vscodeLmCount, browserPath: findBrowser() };
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('AIPSO');
  let env: EnvReport | null = null;
  let current: ScreenId = 'M0';

  const stateFor = (screen: ScreenId): ToWebview => ({ type: 'state', screen, project: null, env });
  const handle = (raw: unknown, screen: ScreenId, reply: (msg: ToWebview) => void) =>
    routeMessage(raw, {
      isTrusted: () => vscode.workspace.isTrusted,
      open: (s) => open(s),
      openExternal: (url) => void vscode.env.openExternal(vscode.Uri.parse(url)),
      recheck: () => checkEnv(),
      sendState: () => {
        reply(stateFor(screen));
        reply({ type: 'run.snapshot', snapshot: runner.snapshot });
        // Lỗi khi chuẩn bị dữ liệu màn không được nuốt: ghi kênh AIPSO và báo lên màn (trước đây M1 kẹt ở "Đang chuẩn bị form…").
        screenData(screen, reply).catch((e: unknown) => {
          const msg = e instanceof Error ? e.message : String(e);
          log.appendLine(`[${screen}] Lỗi chuẩn bị dữ liệu: ${e instanceof Error ? (e.stack ?? msg) : msg}`);
          reply({ type: 'error', message: `Không mở được màn ${screen}: ${msg}` });
        });
      },
      postError: (message) => reply({ type: 'error', message }),
      log: (m) => log.appendLine(m),
      runDemo: () => runDemo(),
      pauseRun: () => runner.pause(),
      resumeRun: () => (activeDir ? runProject(activeDir) : runDemo()),
      cancelAutoResume: async () => {
        autoResume.cancel();
        await postView();
      },
      testAi: () => testAi(),
      setKey: async (provider) => {
        const curMode = vscode.workspace.getConfiguration('aipso').get<string>('ai.mode');
        const target = provider ?? (curMode === 'gemini' ? 'gemini' : 'anthropic');
        await vscode.commands.executeCommand(target === 'gemini' ? 'aipso.setGeminiApiKey' : 'aipso.setApiKey');
        await screenData('M7');
        await screenData('M12');
      },
      screenData: (sc) => screenData(sc, reply),
      projectAction: (id, action, sc) => projectAction(id, action, sc),
      m1: (action) => m1Pick(action, reply),
      createProject: (draft) => createFromDraft(draft, reply),
      searchSkills: async (query) => reply({ type: 'skills.results', query, ...(await searchSkills(query)) }),
      saveLimits: (l) => saveLimits(l),
      confirmM2: (features, answers, skills) => withActive(async (dir) => {
        await saveM2(dir, features, answers, new Date(), skills);
        await runProject(dir);
      }),
      approveDesign: () => withActive(async (dir) => {
        await approveDesign(dir, new Date());
        await runProject(dir);
      }),
      choosePattern: (pattern) => withActive(async (dir) => {
        await chooseArch(dir, pattern);
        await runProject(dir);
      }),
      ui: (action, value, scope) => withActive(async (dir) => {
        if (action === 'openBrowser') {
          const index = join(dir, '.aipso', 'design', 'ui', 'index.html');
          if (!existsSync(index)) {
            void vscode.window.showWarningMessage('Agent UX/UI chưa ghi trang tổng giao diện. Chờ vẽ xong rồi mở lại.');
            return;
          }
          // openExternal(file:) trên Windows bị mã hóa "d%3A" nên báo không tìm thấy file (0x2): mở thẳng bằng trình duyệt.
          const browser = findBrowser();
          if (browser) spawn(browser, [index], { detached: true, stdio: 'ignore' }).unref();
          else await vscode.env.openExternal(vscode.Uri.parse(`file:///${index.replace(/\\/g, '/')}`));
          return;
        }
        // Yêu cầu giống đổi nghiệp vụ (vd. "thêm size XL"): hỏi lại trước, xác nhận thì mở phiếu cho Spec (SRS mục 2.2).
        if (action === 'request' && !scope) {
          const term = businessChangeHint(value!, (await readProjectView(dir))?.businessTerms ?? []);
          if (term) {
            reply({ type: 'ui.confirmBusiness', text: value!, term });
            return;
          }
        }
        if (action === 'choose') await chooseUi(dir, value!);
        else if (action === 'request') await requestUi(dir, value!, new Date(), scope);
        else await approveUi(dir, new Date());
        // Ở lại M11 (không nhảy sang Đội Agent). Đội Agent đang chạy (vd. đang vẽ theo hướng cũ): tạm dừng rồi tự chạy lại
        // với lựa chọn mới, thay vì báo "đang chạy" và bỏ mất lựa chọn (L-02).
        if (runner.running) {
          restartAfter = dir;
          runner.pause();
          await postView();
        } else await runProject(dir, { stay: true });
      }),
      kb: (action, id, system) => kbAction(action, id, system),
      github: (action) => githubAction(action),
      openResult: (target) => withActive(async (dir) => {
        // Khung nằm trong thư mục con mang tên dự án (design/scaffold.json: outDir).
        const out = (await readProjectView(dir))?.scaffold?.outDir ?? '.';
        const khung = join(dir, out);
        if (target === 'prompt') await vscode.window.showTextDocument(vscode.Uri.file(join(khung, 'PROMPT.md')));
        // Báo cáo khung dễ đọc: mở dạng xem trước Markdown (bảng số liệu).
        else if (target === 'report') await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(join(khung, 'BAO-CAO-KHUNG.md')));
        // Mở khung ở cửa sổ mới để build bằng Claude Code ngay trong thư mục đó.
        else await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(khung), { forceNewWindow: true });
      }),
      ghOption: async (key, value) => {
        if (!activeDir) return;
        const store = new AipsoStore(activeDir);
        await store.writeJson(GITHUB_OPTIONS_PATH, { ...(await readGithubOptions(activeDir)), [key]: value });
        await ghState();
      },
      openFile: (rel) => withActive(async (dir) => {
        const khung = join(dir, (await readProjectView(dir))?.scaffold?.outDir ?? '.');
        const abs = resolveInside(khung, rel);
        if (!abs) return void vscode.window.showWarningMessage('AIPSO: chỉ mở được file nằm trong thư mục khung.');
        if (abs.endsWith('.md')) await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(abs));
        else await vscode.window.showTextDocument(vscode.Uri.file(abs));
      }),
      saveOptions: (o) => withActive(async (dir) => {
        const store = new AipsoStore(dir);
        const cur = await store.readJson(STORE_PATHS.runOptions, RunOptions).catch(() => null);
        if (!cur) return void vscode.window.showWarningMessage('AIPSO: dự án chưa có cấu hình chạy (.aipso/input/run-options.json).');
        await store.writeJson(STORE_PATHS.runOptions, { ...cur, runMode: o.runMode, workers: o.workers, buildAfterScaffold: o.buildAfterScaffold });
        void vscode.window.showInformationMessage('AIPSO: đã lưu cấu hình chạy, áp dụng cho lần chạy sau.');
        await postView();
      }),
      ghConfig: (c) => withActive(async (dir) => {
        Object.assign(ghMemo, { error: null, notice: null });
        const store = new AipsoStore(dir);
        const cur = await readGithubOptions(dir);
        const pushed = await store.readJson(STORE_PATHS.github, GithubRecord).catch(() => null);
        const repoName = c.repoName?.trim().toLowerCase() || null;
        if (pushed && repoName && repoName !== pushed.name) {
          ghMemo.error = `Repo đã tạo là ${pushed.owner}/${pushed.name}; đổi tên trên GitHub rồi bấm Đọc lại, AIPSO không đổi tên repo đã đẩy.`;
          return ghState();
        }
        const next = GithubOptions.safeParse({ ...cur, repoName: pushed ? cur.repoName : repoName, topics: [...new Set(c.topics.map((t) => t.trim().toLowerCase()).filter(Boolean))], branch: c.branch || null });
        if (!next.success) {
          ghMemo.error = 'Tên repo chỉ gồm chữ thường, số, "-" và kết thúc bằng "-aipso" (tối đa 50 ký tự); topics chỉ gồm chữ thường, số, "-".';
          return ghState();
        }
        await store.writeJson(GITHUB_OPTIONS_PATH, next.data);
        ghMemo.notice = 'Đã lưu cấu hình kho, áp dụng ở lần đẩy sau.';
        await ghState();
      }),
      settings: (p) => saveSetting(p),
      openSettingsJson: async () => {
        await vscode.commands.executeCommand('workbench.action.openSettingsJson');
      },
      sidebarCommand: async (cmd) => {
        if (cmd === 'settings') {
          open('M12');
          await screenData('M12');
        }
        else await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.joinPath(context.extensionUri, 'README.md'));
      },
      dashboard: async (id) => {
        dashSelected = id;
        await screenData('M8');
      },
      build: (action, mode) => withActive(async (dir) => {
        if (action === 'start') {
          await requestBuild(dir, mode ?? 'sequential', new Date());
          if (runner.running) return void vscode.window.showInformationMessage('AIPSO: đội Agent đang chạy. Bấm Tạm dừng rồi Chạy tiếp để build theo lựa chọn mới.');
          await runProject(dir);
        } else if (action === 'rescaffold') {
          const pick = await vscode.window.showWarningMessage('Dựng lại khung sẽ ghi đè code Build Agent đã viết (vẫn còn trong lịch sử git). Tiếp tục?', { modal: true }, 'Dựng lại khung');
          if (pick !== 'Dựng lại khung') return;
          await confirmRescaffold(dir, new Date());
          await runProject(dir);
        } else {
          // Mở website: bật DB và chạy web trong terminal của editor, chờ backend báo health rồi mở trình duyệt.
          const khung = join(dir, (await readProjectView(dir))?.scaffold?.outDir ?? '.');
          const term = vscode.window.createTerminal({ name: 'AIPSO: website', cwd: khung });
          term.show();
          // Hai dòng riêng (không nối bằng ;): chạy được ở PowerShell lẫn cmd.exe; dòng sau chờ dòng trước xong.
          term.sendText('npm run db:up');
          term.sendText('npm run dev:all');
          const ok = await waitHealthy(async () => (await fetch('http://localhost:4000/api/health', { signal: AbortSignal.timeout(3000) }).catch(() => null))?.status ?? null, 180_000);
          const pages = await readFile(join(khung, 'blueprint.json'), 'utf8').then((t) => (JSON.parse(t) as { pages?: { route: string; auth: string }[] }).pages ?? []).catch(() => []);
          if (ok) await vscode.env.openExternal(vscode.Uri.parse(`http://localhost:3000${homeRoute(pages)}`));
          else void vscode.window.showWarningMessage('AIPSO: backend chưa báo health sau 3 phút. Xem terminal "AIPSO: website".');
        }
      }),
    }).catch((e: unknown) => log.appendLine(`Lỗi xử lý thông điệp: ${(e as Error).message}`));

  /** Lỗi trong router không được nuốt im lặng: ghi kênh AIPSO và báo lên màn đang mở. */
  const safeHandle = (raw: unknown, screen: ScreenId, reply: (msg: ToWebview) => void) =>
    handle(raw, screen, reply).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      log.appendLine(`[${screen}] Lỗi xử lý thông điệp: ${e instanceof Error ? (e.stack ?? msg) : msg}`);
      reply({ type: 'error', message: msg });
    });
  const panels = new PanelManager(context, safeHandle, stateFor, (sc, reply) => {
    reply({ type: 'run.snapshot', snapshot: runner.snapshot });
    screenData(sc, reply).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      log.appendLine(`[${sc}] Lỗi chuẩn bị dữ liệu: ${e instanceof Error ? (e.stack ?? msg) : msg}`);
      reply({ type: 'error', message: msg });
    });
  });
  // Đội Agent chạy ở tiến trình con (dist/runner.cjs) để editor không bị đơ.
  const runner = new RunnerHost({
    fork: (script) => fork(script, [], { silent: true }),
    script: context.asAbsolutePath(join('dist', 'runner.cjs')),
    onLmRequest: (req) => handleVscodeLmRequest(vscodeLmApi(), req),
    post: (snapshot) => {
      panels.post({ type: 'run.snapshot', snapshot });
      void refreshSidebar(false);
    },
    log: (m) => log.appendLine(m),
    notify: (m) => void vscode.window.showWarningMessage(m),
    // Sau mỗi lần chạy: sao lưu .aipso/ của dự án thật (mục 6.2), cập nhật hạn mức và M0.
    onDone: (status, cmd) => {
      void (async () => {
        if (!sameDir(cmd.projectDir, demoDir)) await backup(cmd.projectDir).catch((e: unknown) => log.appendLine(`Sao lưu lỗi: ${(e as Error).message}`));
        await usage();
        await screenData('M0');
        void refreshSidebar();
        if (cmd.demo) return;
        // Người dùng đổi lựa chọn ở M11 khi đang chạy: chạy lại ngay với lựa chọn mới.
        if (restartAfter && sameDir(restartAfter, cmd.projectDir)) {
          const d = restartAfter;
          restartAfter = null;
          await runProject(d, { stay: true });
          return;
        }
        // Đội Agent thật: chờ bạn ở M2 / M11 (duyệt giao diện) / M3 (duyệt thiết kế) thì mở đúng màn đó; xong khung thì mở M4 Kết quả.
        await postView();
        const snap = runner.snapshot;
        // Hết hạn mức gói Claude có giờ mở lại: hẹn tự chạy tiếp (chỉ khi cửa sổ còn mở, đúng dự án, không có lần chạy khác).
        if (status === 'paused' && snap.pauseReason === 'ai' && snap.pauseResumeAt) {
          autoResume.schedule(cmd.projectDir, new Date(snap.pauseResumeAt));
          await postView();
        }
        // Công tắc "Tự đẩy sau khi build xong" (M5): lần chạy này build xong phần tích hợp thì tự đẩy lên GitHub.
        if (status === 'done' && snap.tasks['build-integration']?.state === 'done' && (await readGithubOptions(cmd.projectDir)).autoPush) {
          activeDir = cmd.projectDir;
          void githubAction('push');
        }
        const wait = status === 'paused' && snap.pauseReason === 'review' ? snap.pauseScreen : null;
        if (wait === 'M2' || wait === 'M11' || wait === 'M3') open(wait);
        else if (status === 'done') open('M4');
      })();
    },
  });
  const autoResume = new AutoResume({
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    now: () => Date.now(),
    resume: (dir) => {
      log.appendLine(`Tự chạy tiếp ${dir} sau khi gói Claude mở lại.`);
      void runProject(dir);
    },
    activeDir: () => activeDir,
    busy: () => runner.running,
  });
  context.subscriptions.push({ dispose: () => autoResume.cancel() });
  const globalDir = context.globalStorageUri.fsPath;
  const demoDir = join(globalDir, 'demo-project');
  const registry = new ProjectRegistry(globalDir);
  const knowledge = new KnowledgeStore(globalDir);
  /** M5 GitHub: trạng thái tạm trong phiên; token chỉ lấy từ đăng nhập GitHub của VS Code khi bấm Đẩy, không lưu. */
  const ghMemo: GithubMemo = { busy: null, error: null, notice: null, scan: null };
  const ghState = async () => panels.post({ type: 'gh.state', view: await buildGithubView(activeDir, ghMemo) });
  const githubApi = (token: string): GithubApi => async (method, path, body) => {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'AIPSO', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
  };
  const githubAction = async (action: 'refresh' | 'init' | 'push' | 'open' | 'copyClone') => {
    const dir = activeDir;
    Object.assign(ghMemo, { error: null, notice: null });
    const view = await buildGithubView(dir, ghMemo);
    const khung = view.project?.khungDir;
    if (action === 'open') {
      if (view.record) await vscode.env.openExternal(vscode.Uri.parse(view.record.url));
      return;
    }
    if (action === 'copyClone') {
      if (view.record) await vscode.env.clipboard.writeText(`gh repo clone ${view.record.owner}/${view.record.name}`);
      ghMemo.notice = 'Đã chép lệnh clone.';
      return ghState();
    }
    if (!dir || !khung) return ghState();
    try {
      if (action === 'refresh') {
        const f = await scanSecrets(khung);
        ghMemo.scan = { ok: !f.length, findings: f };
      } else if (action === 'init') {
        await initRepo(khung);
        ghMemo.notice = 'Đã khởi tạo git cho thư mục khung (nhánh main, commit đầu).';
      } else {
        let token = '';
        ghMemo.busy = 'Đang chuẩn bị';
        await ghState();
        const k = await khungOf(dir);
        const rec = await pushToGithub({
          khungDir: khung,
          store: new AipsoStore(dir),
          slug: k.slug ?? 'du-an',
          projectName: k.name,
          features: k.features,
          session: async () => {
            const s = await vscode.authentication.getSession('github', ['repo'], { createIfNone: true });
            token = s.accessToken;
            return { token, login: s.account.label };
          },
          api: (m, pth, b) => githubApi(token)(m, pth, b),
          confirm: async (message, detail) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, 'Tạo repo và đẩy')) === 'Tạo repo và đẩy',
          now: () => new Date(),
          ...(({ pushModuleBranches, repoName, topics, branch }) => ({ pushModuleBranches, repoName, topics, branch }))(await readGithubOptions(dir)),
          progress: (t) => { ghMemo.busy = t; void ghState(); },
        });
        ghMemo.scan = { ok: true, findings: [] };
        ghMemo.notice = `Đã đẩy lên ${rec.url} (commit ${rec.commit}).`;
      }
    } catch (e) {
      if (e instanceof PushError) {
        ghMemo.error = e.message;
        if (e.findings.length) ghMemo.scan = { ok: false, findings: e.findings };
      } else {
        log.appendLine(`[M5] ${(e as Error).message}`);
        ghMemo.error = 'Thao tác GitHub lỗi. Xem kênh AIPSO trong Output để biết chi tiết.';
      }
    } finally {
      ghMemo.busy = null;
    }
    await ghState();
  };
  /** M10: gửi bộ tri thức (có sẵn + của tôi) cho mọi màn đang mở; select = loại cần chọn, error = lỗi kiểm cấu trúc. */
  const kbState = async (select: string | null = null, error: string | null = null) =>
    panels.post({ type: 'kb.state', builtIn: [...BUILTIN_KNOWLEDGE], mine: await knowledge.mine(), select, error });
  const kbAction = async (action: 'add' | 'copy' | 'save' | 'remove' | 'import' | 'export', id?: string, system?: KnowledgeSystem) => {
    try {
      let select: string | null = null;
      if (action === 'add') select = (await knowledge.add()).id;
      else if (action === 'copy') select = (await knowledge.copy(id!)).id;
      else if (action === 'save') select = (await knowledge.save(id!, system!)).id;
      else if (action === 'remove') await knowledge.remove(id!);
      else if (action === 'import') {
        const f = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectMany: false, filters: { 'Bộ tri thức AIPSO': ['json'] }, openLabel: 'Nhập bộ tri thức' });
        if (!f?.[0]) return;
        const n = await knowledge.importFrom(f[0].fsPath);
        void vscode.window.showInformationMessage(`AIPSO: đã nhập ${n} loại hệ thống vào Bộ tri thức.`);
      } else {
        const f = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(join(homedir(), 'bo-tri-thuc-aipso.json')), filters: { 'Bộ tri thức AIPSO': ['json'] }, saveLabel: 'Xuất bộ tri thức' });
        if (!f) return;
        const n = await knowledge.exportTo(f.fsPath);
        void vscode.window.showInformationMessage(`AIPSO: đã xuất ${n} loại hệ thống của bạn.`);
      }
      await kbState(select);
    } catch (e) {
      if (e instanceof KnowledgeError) await kbState(id ?? null, e.message);
      else throw e;
    }
  };
  /** Dự án thật đang làm việc (M2, M3, M4, Chạy tiếp). */
  let activeDir: string | null = null;
  /** Dự án đang xem trên Dashboard (M8); null = tất cả. */
  let dashSelected: string | null = null;
  /** Dự án cần chạy lại ngay khi lần chạy hiện tại dừng (đổi hướng / yêu cầu sửa ở M11 trong lúc đang chạy). */
  let restartAfter: string | null = null;
  const postView = async (send: (m: ToWebview) => void = (m) => panels.post(m)) => {
    const view = activeDir ? await readProjectView(activeDir) : null;
    const hen = autoResume.pending;
    send({ type: 'project.view', view: view && hen && sameDir(hen.dir, view.dir) ? { ...view, autoResumeAt: hen.at.toISOString() } : view });
  };
  const withActive = async (f: (dir: string) => Promise<void>) => {
    if (!activeDir) return void vscode.window.showWarningMessage('AIPSO: chưa chọn dự án. Mở "Dự án" và bấm việc cần làm tiếp của dự án.');
    try {
      await f(activeDir);
    } catch (e) {
      void vscode.window.showErrorMessage(`AIPSO: ${(e as Error).message}`);
    }
  };
  const aipsoVersion = String((context.extension.packageJSON as { version?: string }).version ?? '0.0.0');

  /* ---------- M7 Usage và hạn mức (UC-11) ---------- */
  const limits = (): UsageLimits => {
    const cfg = vscode.workspace.getConfiguration('aipso');
    const n = (k: string, d: number) => Math.max(0, Number(cfg.get<number>(k) ?? d) || 0);
    return {
      monthlyTokens: Math.floor(n('limit.monthlyTokens', 0)),
      monthlyUsd: n('limit.monthlyUsd', 0),
      warnPercent: Math.min(100, Math.floor(n('limit.warnPercent', 80))),
      onLimit: cfg.get<string>('limit.onLimit') === 'warn' ? 'warn' : 'pause',
      perRunTokens: Math.floor(n('limit.perRunTokens', 0)),
    };
  };
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  status.command = 'aipso.openUsage';
  const usage = async (): Promise<UsageReport> => {
    const projects = (await registry.list()).map((p) => ({ name: p.name, dir: p.dir }));
    const report = aggregateUsage(await readCalls([...projects, { name: 'Chạy thử (Agent giả)', dir: demoDir }]), new Date(), limits());
    const l = report.limit;
    if (l.percent === null) status.hide();
    else {
      status.text = `$(pulse) Hạn mức tháng ${Math.round(l.percent)}%`;
      status.tooltip = 'AIPSO: token đã dùng trong tháng so với hạn mức bạn đặt';
      status.backgroundColor = l.level === 'over' ? new vscode.ThemeColor('statusBarItem.errorBackground') : l.level === 'warn' ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
      status.show();
    }
    return report;
  };
  /** Hết hạn mức và chọn tạm dừng: không cho chạy mới (UC-11 3a). */
  const limitBlocks = async () => {
    if (!blocksNewRun(await usage())) return false;
    void vscode.window.showWarningMessage('AIPSO: đã hết hạn mức tháng. Nâng hạn mức ở Usage & hạn mức hoặc chọn "Chỉ cảnh báo".');
    return true;
  };
  const saveLimits = async (l: UsageLimits) => {
    const cfg = vscode.workspace.getConfiguration('aipso');
    const g = vscode.ConfigurationTarget.Global;
    await cfg.update('limit.monthlyTokens', l.monthlyTokens, g);
    await cfg.update('limit.monthlyUsd', l.monthlyUsd, g);
    await cfg.update('limit.warnPercent', l.warnPercent, g);
    await cfg.update('limit.onLimit', l.onLimit, g);
    await cfg.update('limit.perRunTokens', l.perRunTokens, g);
    await screenData('M7');
    void vscode.window.showInformationMessage('AIPSO: đã lưu hạn mức.');
  };

  /* ---------- M12 Cài đặt: Settings aipso.* phạm vi người dùng ---------- */
  const settingsView = async (): Promise<SettingsView> => {
    const cfg = vscode.workspace.getConfiguration('aipso');
    const int = (k: string, d: number) => Math.floor(Number(cfg.get<number>(k) ?? d) || d);
    const githubSignedIn = await Promise.resolve(vscode.authentication.getSession('github', ['repo'], { silent: true })).then((x) => !!x, () => false);
    const aiMode = (await readAi()).status.mode;
    return {
      models: LLM_MODELS.map(({ id, label, provider, tier, usdInPerM, usdOutPerM }) => ({ id, label, provider, tier, usdInPerM, usdOutPerM })),
      presets: presetsForMode(aiMode),
      presetsByMode: {
        subscription: presetsForMode('subscription'),
        apiKey: presetsForMode('apiKey'),
        gemini: presetsForMode('gemini'),
        antigravity: presetsForMode('antigravity'),
      },
      workers: Math.min(6, Math.max(1, int('workers', 3))),
      backup: { maxRuns: int('backup.maxRuns', 20), maxMB: int('backup.maxMB', 500) },
      limits: limits(),
      updateCheck: cfg.get<boolean>('update.check') !== false,
      githubSignedIn,
    };
  };
  /** Ghi một Settings người dùng chọn ở M12 (phạm vi người dùng). Chọn đúng model của gói thì bỏ "tự đặt" để Agent đi theo gói. */
  const saveSetting = async (p: SettingsPatch) => {
    const cfg = vscode.workspace.getConfiguration('aipso');
    const g = vscode.ConfigurationTarget.Global;
    const curMode = (await readAi()).status.mode;
    if (p.key === 'model') {
      const preset = ModelPreset.catch('balanced').parse(cfg.get('models.preset'));
      await cfg.update(`models.${p.agent}`, p.value === null || p.value === presetsForMode(curMode)[preset][p.agent] ? undefined : p.value, g);
    } else if (p.key === 'models.reset') {
      for (const a of LLM_AGENTS) await cfg.update(`models.${a}`, undefined, g);
    } else await cfg.update(p.key, p.value, g);
    if (p.key === 'model' || p.key === 'models.reset') {
      const left = LLM_AGENTS.filter((a) => { const i = cfg.inspect(`models.${a}`); return i?.workspaceValue !== undefined || i?.workspaceFolderValue !== undefined; });
      if (left.length) void vscode.window.showWarningMessage(`AIPSO: thư mục này đặt model riêng cho ${left.join(', ')} trong .vscode/settings.json, giá trị đó vẫn được dùng.`);
    }
    if (p.key === 'ai.mode') {
      aiProbe = null;
      void checkEnv();
      await screenData('M1');
      await screenData('M7');
    }
    await screenData('M12');
    void refreshSidebar();
  };

  /* ---------- M1 Dự án mới (UC-04) ---------- */
  let m1Dir: string | null = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
  let m1Docs: string[] = [];
  let m1Errors: Record<string, string> = {};
  const hasProject = (dir: string) => new AipsoStore(dir).readJson(STORE_PATHS.project, ProjectFile).then(() => true, () => false);
  const m1State = async (): Promise<NewProjectState> => {
    const ai = await readAi();
    return {
      dir: m1Dir,
      dirHasProject: m1Dir ? await hasProject(m1Dir) : false,
      docs: m1Docs,
      envMissing: (env?.checks ?? []).filter((c) => c.status === 'missing').map((c) => c.label),
      limitOver: blocksNewRun(await usage()),
      presets: presetsForMode(ai.status.mode),
      modelIds: LLM_MODELS.map((m) => m.id),
      preset: ai.status.preset,
      aiMode: ai.status.mode,
      models: Object.fromEntries(ai.status.agents.map((a) => [a.agent, a.model])) as NewProjectState['models'],
      errors: m1Errors,
      systems: [...BUILTIN_KNOWLEDGE.map((k) => ({ name: k.name, features: k.features.length, mine: false })), ...(await knowledge.mine()).map((k) => ({ name: k.name, features: k.features.length, mine: true }))],
    };
  };
  const m1Pick = async (action: 'pickDir' | 'pickDocs' | 'clearDocs', send: (m: ToWebview) => void) => {
    if (action === 'pickDir') {
      const r = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Chọn thư mục dự án' });
      if (r?.[0]) m1Dir = r[0].fsPath;
    } else if (action === 'pickDocs') {
      const r = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Chọn tài liệu yêu cầu', filters: { 'Tài liệu yêu cầu': ['md', 'txt', 'docx', 'pdf'] } });
      if (r?.length) m1Docs = r.map((u) => u.fsPath);
    } else m1Docs = [];
    send({ type: 'm1.state', state: await m1State() });
  };
  const writeModelSettings = async (dir: string, preset: string, models: Record<string, string>) => {
    // Settings của workspace chỉ ghi được khi thư mục dự án là thư mục đang mở.
    const ws = vscode.workspace.workspaceFolders?.find((f) => sameDir(f.uri.fsPath, dir));
    if (!ws) return false;
    const cfg = vscode.workspace.getConfiguration('aipso', ws.uri);
    await cfg.update('models.preset', preset, vscode.ConfigurationTarget.Workspace);
    for (const [agent, model] of Object.entries(models)) await cfg.update(`models.${agent}`, model, vscode.ConfigurationTarget.Workspace);
    return true;
  };
  const createFromDraft = async (draft: Record<string, unknown>, send: (m: ToWebview) => void) => {
    const aiMode = (await readAi()).status.mode;
    const r = formFromDraft(draft, m1Dir, m1Docs, aiMode);
    if (!r.ok) {
      m1Errors = r.errors;
      send({ type: 'm1.state', state: await m1State() });
      return;
    }
    m1Errors = {};
    try {
      const created = await createProject(r.form, { registry, now: () => new Date(), aipsoVersion, knowledge: async (n) => findKnowledge(n, await knowledge.mine()) });
      m1Docs = [];
      const wrote = await writeModelSettings(created.dir, r.form.preset, r.form.models);
      if (!wrote) log.appendLine(`Dự án ${created.dir} không phải thư mục đang mở: model chọn ở M1 chưa ghi vào Settings của workspace.`);
      await screenData('M0');
      // "Đề xuất chức năng": tạo xong thì đội Agent bắt đầu, Spec Agent đề xuất trước (UC-04 bước 7).
      await runProject(created.dir);
    } catch (e) {
      if (e instanceof ProjectExistsError) {
        const p = await new AipsoStore(e.dir).readJson(STORE_PATHS.project, ProjectFile);
        await registry.upsert({ id: p.id, name: p.name, dir: e.dir });
        open('M0');
        await screenData('M0');
        void vscode.window.showInformationMessage(`AIPSO: thư mục đã có dự án "${p.name}", đã mở dự án đó thay vì tạo mới.`);
        return;
      }
      void vscode.window.showErrorMessage(`AIPSO: chưa tạo được dự án. ${(e as Error).message}`);
    }
  };

  /* ---------- M0 Tất cả dự án, sao lưu (UC-03, UC-13) ---------- */
  const backupLimits = () => {
    const cfg = vscode.workspace.getConfiguration('aipso');
    return { maxRuns: Math.max(1, Math.floor(cfg.get<number>('backup.maxRuns') ?? 20)), maxMB: Math.max(1, cfg.get<number>('backup.maxMB') ?? 500) };
  };
  const backup = async (dir: string) => {
    const store = new AipsoStore(dir);
    const p = await store.readJson(STORE_PATHS.project, ProjectFile);
    const runs = (await readdir(join(store.root, 'runs')).catch(() => [] as string[])).sort();
    const runId = runs.at(-1) ?? new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    await backupAipso(dir, registry.backupRoot, p.id, runId, backupLimits());
  };
  const restore = async (id: string, dir: string) => {
    const b = await latestBackup(registry.backupRoot, id);
    if (!b) return void vscode.window.showWarningMessage('AIPSO: không còn bản sao của dự án này.');
    try {
      await restoreAipso(b, dir);
      void vscode.window.showInformationMessage('AIPSO: đã khôi phục .aipso/ từ bản sao gần nhất.');
    } catch (e) {
      void vscode.window.showErrorMessage(`AIPSO: ${(e as Error).message}`);
    }
  };
  /**
   * M1: tìm skill trên skills.sh theo chữ người dùng gõ (lọc stack, nguồn tin cậy trước, tối đa 8).
   * Nhớ kết quả theo từ khóa trong phiên để gõ lại không gọi mạng lần nữa.
   */
  const skillCache = new Map<string, { results: SkillCandidate[]; error: string | null }>();
  const searchSkills = async (query: string) => {
    const key = query.trim().toLowerCase();
    const hit = skillCache.get(key);
    if (hit) return hit;
    try {
      const out = await cliSkillSource(join(tmpdir(), 'aipso-skills')).find(queryOf(query));
      const r = { results: rankFor(query, parseFind(out), new Set(), 8), error: null };
      skillCache.set(key, r);
      return r;
    } catch (e) {
      return { results: [], error: `Không tìm được trên skills.sh (${(e as Error).message.slice(0, 120)}).` };
    }
  };
  /** Menu … ở M0 "Thêm skill cho khung": tìm trên skills.sh, chọn, cài vào .claude/skills/ của khung đã dựng (S2-24). */
  const addSkillFromMenu = async (dir: string) => {
    const source = cliSkillSource(join(dir, '.aipso', 'tmp', 'skills'));
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'AIPSO: thêm skill cho khung' }, (bar) =>
      addSkillsToKhung(dir, {
        askWishes: async () => {
          const s = await vscode.window.showInputBox({ title: 'Skill muốn thêm cho khung', prompt: 'Mỗi ý cách nhau bằng dấu phẩy. Ví dụ: tối ưu truy vấn Postgres, kiểm thử e2e', ignoreFocusOut: true });
          return s ? splitWishes(s) : undefined;
        },
        pick: async (cands) => {
          const items = cands.map((c) => ({ label: c.skill, description: `${c.repo} · ${c.installs.toLocaleString('vi-VN')} lượt cài${c.trusted ? '' : ' · nguồn khác, xem kỹ'}`, detail: `Cho ý: ${c.wish}${c.recommended ? ' · AIPSO đề xuất' : ''}`, picked: c.recommended, c }));
          const chosen = await vscode.window.showQuickPick(items, { canPickMany: true, title: 'Chọn skill cài vào khung', ignoreFocusOut: true });
          return chosen?.map((x) => x.c);
        },
        progress: (note) => bar.report({ message: note }),
      }, source, new Date()),
    );
    if (result.kind === 'no-khung') void vscode.window.showWarningMessage('AIPSO: dự án chưa có khung. Dựng khung trước rồi mới thêm skill.');
    else if (result.kind === 'not-found') void vscode.window.showWarningMessage(result.error ? `AIPSO: không tìm được skill (${result.error}).` : 'AIPSO: không tìm thấy skill hợp stack React · NestJS · Prisma · PostgreSQL.');
    else if (result.kind === 'done') {
      const ok = result.installs.filter((x) => x.ok);
      const bad = result.installs.filter((x) => !x.ok).map((x) => `${x.id}: ${x.problem}`);
      void vscode.window.showInformationMessage(`AIPSO: đã cài ${ok.length} skill vào .claude/skills/ và ghi vào CLAUDE.md của khung.${bad.length ? ` Không cài: ${bad.join('; ')}` : ''}`);
    }
  };
  const projectAction = async (id: string, action: string, sc?: 'M2' | 'M3' | 'M11') => {
    const entry = await registry.get(id);
    if (!entry) return;
    // Mở màn duyệt của dự án (M0 "Duyệt chức năng", "Duyệt kiến trúc"…): chọn dự án, không chạy đội Agent.
    if (action === 'review') {
      activeDir = entry.dir;
      open(sc ?? 'M3');
      await postView();
      return;
    }
    if (action === 'open') await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(entry.dir), { forceNewWindow: true });
    else if (action === 'remove') await registry.remove(id);
    else if (action === 'relocate') {
      const r = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Chọn thư mục mới của dự án' });
      if (r?.[0]) {
        const p = await new AipsoStore(r[0].fsPath).readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
        if (p?.id === id) await registry.upsert({ id, name: p.name, dir: r[0].fsPath });
        else void vscode.window.showWarningMessage('AIPSO: thư mục này không chứa dự án đó (khác id trong .aipso/project.json).');
      }
    } else if (action === 'restore') await restore(id, entry.dir);
    else if (action === 'github') {
      // M0: nút GitHub của thẻ dự án mở màn GitHub của đúng dự án đó.
      activeDir = entry.dir;
      open('M5');
      await screenData('M5');
      return;
    } else if (action === 'addSkill') {
      await addSkillFromMenu(entry.dir);
      return;
    } else if (action === 'build') {
      // M0 "Build đủ chức năng": mở M4 để chọn Lần lượt/Song song rồi bấm build.
      activeDir = entry.dir;
      open('M4');
      await postView();
      return;
    }
    else await runProject(entry.dir);
    await screenData('M0');
  };
  /** Mở thư mục đã có .aipso/ thì thêm vào chỉ mục; mất .aipso/ mà còn bản sao thì hỏi khôi phục (UC-13). */
  const registerWorkspace = async () => {
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      const dir = f.uri.fsPath;
      const p = await new AipsoStore(dir).readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
      if (p) {
        await registry.upsert({ id: p.id, name: p.name, dir });
        activeDir ??= dir;
        continue;
      }
      const known = await registry.findByDir(dir);
      if (known && (await latestBackup(registry.backupRoot, known.id))) {
        const pick = await vscode.window.showWarningMessage('Phát hiện dữ liệu AIPSO của dự án này bị xóa. Khôi phục?', 'Khôi phục');
        if (pick === 'Khôi phục' && vscode.workspace.isTrusted) await restore(known.id, dir);
      }
    }
  };

  /** Dữ liệu của màn vừa mở. */
  const screenData = async (screen: ScreenId, send: (m: ToWebview) => void = (m) => panels.post(m)) => {
    if (screen === 'M0') send({ type: 'projects.list', projects: await registry.summaries() });
    else if (screen === 'M1') send({ type: 'm1.state', state: await m1State() });
    else if (screen === 'M10') send({ type: 'kb.state', builtIn: [...BUILTIN_KNOWLEDGE], mine: await knowledge.mine(), select: null, error: null });
    else if (screen === 'M5') send({ type: 'gh.state', view: await buildGithubView(activeDir, ghMemo) });
    else if (screen === 'M7') {
      const ai = (await readAi()).status;
      send({ type: 'usage.report', report: await usage(), ai: { mode: ai.mode, apiKeySet: ai.apiKeySet, geminiKeySet: ai.geminiKeySet } });
    } else if (screen === 'M6') send({ type: 'story.state', view: activeDir ? await readStory(activeDir) : null });
    else if (screen === 'M8') {
      const view = await readDashboard(await registry.list(), dashSelected);
      // Môi trường và hạn mức tháng: thêm vào việc cần xử lý (nặng trước) để Dashboard bao quát mọi vấn đề.
      const lim = (await usage()).limit;
      const missing = env ? env.checks.filter((c) => c.status === 'missing').map((c) => c.label) : [];
      view.health = { envOk: env ? !missing.length : null, envMissing: missing, quotaPercent: lim.percent, quotaLevel: lim.level };
      const extra: typeof view.issues = [];
      if (missing.length) extra.push({ tone: 'neg', title: `Thiếu ${missing.length} thành phần môi trường`, detail: missing.join(', '), projectId: null, project: null, action: 'env' });
      if (lim.level === 'over' || lim.level === 'warn') extra.push({ tone: lim.level === 'over' ? 'neg' : 'warn', title: lim.level === 'over' ? 'Đã hết hạn mức tháng' : `Đã dùng ${Math.round(lim.percent ?? 0)}% hạn mức tháng`, detail: lim.onLimit === 'pause' && lim.level === 'over' ? 'Không chạy lần mới cho tới khi nâng hạn mức' : 'Xem Usage & hạn mức', projectId: null, project: null, action: 'usage' });
      view.issues = [...extra, ...view.issues].sort((x, y) => ({ neg: 0, warn: 1, blue: 2 })[x.tone] - ({ neg: 0, warn: 1, blue: 2 })[y.tone]);
      send({ type: 'dashboard.state', view });
    }
    else if (screen === 'M9') await postAi(send);
    else if (screen === 'M12') {
      await postAi(send);
      send({ type: 'settings.state', view: await settingsView() });
    }
    else if (screen === 'M2' || screen === 'M3' || screen === 'M4' || screen === 'M11') await postView(send);
  };

  // Chạy thử bằng Agent giả: dự án nằm trong globalStorage, không ghi vào workspace. Chạy tiếp cũng là lệnh này (checkpoint bỏ qua phần đã đạt).
  const runDemo = async () => {
    activeDir = null;
    await postView();
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage('AIPSO: cần tin cậy thư mục (Workspace Trust) để chạy đội Agent.');
      return;
    }
    if (await limitBlocks()) return;
    open('M3');
    const keepRuns = vscode.workspace.getConfiguration('aipso').get<number>('backup.maxRuns') ?? 20;
    runner.start({ type: 'start', projectDir: demoDir, untilStep: 'scaffold', demo: true, keepRuns: Math.max(1, Math.floor(keepRuns)) });
  };
  /** Chạy đội Agent thật trên thư mục dự án (bản POC theo SRS); chạy tiếp cũng là lệnh này (checkpoint). */
  const runProject = async (dir: string, o: { stay?: boolean } = {}) => {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage('AIPSO: cần tin cậy thư mục (Workspace Trust) để chạy đội Agent.');
      return;
    }
    if (await limitBlocks()) return;
    const ai = await aiConfig();
    if (!ai) return;
    // Bấm Chạy tiếp tay (hoặc tới giờ tự chạy) thì bỏ hẹn cũ.
    autoResume.cancel();
    activeDir = dir;
    if (!o.stay) open('M3');
    await postView();
    runner.start({ type: 'start', projectDir: dir, untilStep: 'scaffold', demo: false, ai, packsDir: context.asAbsolutePath(join('dist', 'stack-packs')), skillsDir: context.asAbsolutePath('skills') });
  };
  /** Lần thử kết nối AI gần nhất, hiện trên M9. */
  let aiProbe: AiProbe | null = null;
  const readAi = async () => {
    const cfg = vscode.workspace.getConfiguration('aipso');
    const reader = {
      get: <T>(key: string) => cfg.get<T>(key),
      isSet: (key: string) => {
        const i = cfg.inspect(key);
        return i?.globalValue !== undefined || i?.workspaceValue !== undefined || i?.workspaceFolderValue !== undefined;
      },
    };
    // Key chỉ đi vào cấu hình chạy khi chế độ/model cần (readAiConfig lo việc này); ở đây đọc để M9 báo đã lưu hay chưa.
    const [anthropic, gemini] = await Promise.all([
      context.secrets.get('aipso.anthropicApiKey'),
      context.secrets.get('aipso.geminiApiKey'),
    ]);
    return readAiConfig(reader, { anthropic, gemini }, join(context.globalStorageUri.fsPath, 'llm-cache'));
  };
  /** Gửi khối "AI và model" cho M9 (UC-02 bước 5). */
  const postAi = async (send: (m: ToWebview) => void = (m) => panels.post(m)) => {
    const r = await readAi();
    send({ type: 'ai.status', status: { ...r.status, probe: aiProbe } });
    return r;
  };
  /** Cấu hình AI để chạy; còn lỗi thì báo và trả undefined (không cho chạy, FR-26). */
  const aiConfig = async () => {
    const r = await postAi();
    for (const w of r.warnings) log.appendLine(`Cảnh báo model: ${w}`);
    if (r.errors.length) {
      void vscode.window.showErrorMessage(`AIPSO: ${r.errors.join(' ')}`);
      return undefined;
    }
    return r.ai;
  };
  const testAi = async () => {
    const ai = await aiConfig();
    if (!ai) return;
    aiProbe = { state: 'running', model: ai.models.extract };
    await postAi();
    const res = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `AIPSO: đang thử kết nối AI bằng ${ai.models.extract}…` },
      () => runner.probe({ type: 'probe', ai }),
    );
    const at = new Date().toISOString();
    if (res.type === 'error') {
      aiProbe = { state: 'error', message: res.message, at };
      await postAi();
      void refreshSidebar();
      void vscode.window.showErrorMessage(`AIPSO: chưa kết nối được AI. ${res.message}`);
      return;
    }
    const { type: _t, ...ok } = res;
    aiProbe = { state: 'ok', ...ok, at };
    await postAi();
    void refreshSidebar();
    const src = res.provider === 'antigravity'
      ? 'Antigravity CLI'
      : res.provider === 'vscode-lm'
        ? 'Editor LM (vscode.lm)'
        : res.provider === 'gemini'
          ? 'Google Gemini'
          : res.provider === 'anthropic'
            ? 'API key Anthropic'
            : 'gói Claude trên máy';
    void vscode.window.showInformationMessage(
      `AIPSO: kết nối AI được (${src}, ${res.model}). Trả lời "${res.reply}" sau ${(res.durationMs / 1000).toFixed(1)} giây, ${res.tokensIn} token vào, ${res.tokensOut} token ra.`,
    );
  };
  registerUpdater(context, log);
  void registerWorkspace().then(() => usage()).catch((e: unknown) => log.appendLine(`Lỗi đọc dự án: ${(e as Error).message}`));
  const open = (screen: ScreenId) => {
    current = screen;
    panels.open(screen);
  };
  const sidebar = new SidebarProvider(context.extensionUri, (raw, reply) => {
    if ((raw as { type?: string } | null)?.type === 'ready') void refreshSidebar();
    safeHandle(raw, current, reply);
  });
  /** Khung bên theo mockup: số đếm, dự án gần đây, đội Agent, môi trường, hạn mức tháng, kết nối AI. */
  let sidebarAt = 0;
  const refreshSidebar = async (force = true) => {
    // Sự kiện đội Agent dồn dập: tối đa một lần mỗi 2 giây (trừ khi cần ngay).
    if (!force && Date.now() - sidebarAt < 2000) return;
    sidebarAt = Date.now();
    const list = await registry.summaries();
    const snap = runner.snapshot;
    const runningTasks = Object.values(snap.tasks).filter((t) => t.state === 'running' || t.state === 'retrying');
    const report = await usage();
    const ai = (await readAi()).status;
    const opts = activeDir ? await new AipsoStore(activeDir).readJson(STORE_PATHS.runOptions, RunOptions).catch(() => null) : null;
    sidebar.post({
      type: 'sidebar.state',
      state: {
        projects: list.length,
        running: list.filter((p) => p.status === 'running').length,
        waiting: list.filter((p) => p.status === 'paused' && (p.pauseReason === 'review' || p.pauseReason === 'tickets')).length,
        recent: [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3),
        team: { status: snap.status, agents: [...new Set(runningTasks.map((t) => t.agent))], active: runningTasks.length, workers: opts?.workers ?? 3 },
        env: env ? { ok: env.checks.every((c) => c.status !== 'missing'), missing: env.checks.filter((c) => c.status === 'missing').length } : null,
        usage: { tokens: report.month.tokens, limit: report.limit.monthlyTokens },
        ai: {
          label: ai.mode === 'subscription'
            ? 'Gói Claude (Claude Code)'
            : ai.mode === 'antigravity'
              ? 'Antigravity trên máy'
              : ai.mode === 'gemini'
                ? 'Google Gemini (API key)'
                : 'API key Anthropic',
          connected: aiProbe ? aiProbe.state === 'ok' : null,
        },
      },
    });
  };
  const checkEnv = async () => {
    env = await runDoctor(defaultExec, await sysInfo(context.secrets));
    panels.post({ type: 'env.report', report: env });
    await postAi();
    void refreshSidebar();
  };

  context.subscriptions.push(
    log,
    panels,
    status,
    vscode.commands.registerCommand('aipso.openUsage', () => open('M7')),
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebar),
    vscode.commands.registerCommand('aipso.newProject', () => open('M1')),
    vscode.commands.registerCommand('aipso.openProjects', () => open('M0')),
    vscode.commands.registerCommand('aipso.openAgents', () => open('M3')),
    vscode.commands.registerCommand('aipso.openDashboard', () => open('M8')),
    vscode.commands.registerCommand('aipso.runDemo', () => runDemo()),
    vscode.commands.registerCommand('aipso.testAi', () => testAi()),
    vscode.commands.registerCommand('aipso.checkEnv', async () => {
      open('M9');
      await checkEnv();
    }),
    vscode.commands.registerCommand('aipso.setApiKey', async () => {
      const key = await vscode.window.showInputBox({
        title: 'AIPSO: Đặt API key Anthropic',
        prompt: 'Dán API key Anthropic. Key được lưu trong SecretStorage của editor, không ghi vào dự án.',
        password: true,
        ignoreFocusOut: true,
      });
      if (!key) return;
      await context.secrets.store('aipso.anthropicApiKey', key.trim());
      vscode.window.showInformationMessage('AIPSO: đã lưu API key Anthropic.');
      void checkEnv();
    }),
    vscode.commands.registerCommand('aipso.setGeminiApiKey', async () => {
      const key = await vscode.window.showInputBox({
        title: 'AIPSO: Đặt Gemini API key',
        prompt: 'Dán API key Google Gemini (Google AI Studio). Key được lưu trong SecretStorage của editor, không ghi vào dự án.',
        password: true,
        ignoreFocusOut: true,
      });
      if (!key) return;
      await context.secrets.store('aipso.geminiApiKey', key.trim());
      vscode.window.showInformationMessage('AIPSO: đã lưu Gemini API key.');
      void checkEnv();
    }),
  );
}

export function deactivate(): void {}
