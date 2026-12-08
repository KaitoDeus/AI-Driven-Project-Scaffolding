import { z } from 'zod';
import { DashboardView, StoryView } from './dashboard.js';
import { SidebarState } from './sidebar.js';
import { KnowledgeSystem } from './knowledge.js';
import { GithubView } from './github.js';
import { EnvReport } from './env.js';
import { AiMode, AiStatus, LlmAgent, ModelPreset } from './models.js';
import { ProjectSummary } from './projects.js';
import { UsageLimits, UsageReport } from './usage.js';
import { Feature, ProjectFile } from './store.js';
import { ArchReview, ArchitectureDoc, UiDoc, Confirmed, CriticReview, Extracted, FollowUps, Coverage, Proposal, SkillCandidate, SkillCandidates, QualityReview, ScaffoldReport, G3Report, BuildPartResult, BuildRequest } from './artifacts.js';
import { TeamSnapshot } from './team.js';
import { SettingsPatch, SettingsView } from './settings.js';

export const ScreenId = z.enum(['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12']);
export type ScreenId = z.infer<typeof ScreenId>;

/** Màn mở tab riêng để đặt cạnh code; các màn còn lại dùng chung một tab chính. */
export const OWN_TAB_SCREENS: readonly ScreenId[] = ['M3', 'M8'];

export const SCREEN_TITLE: Record<ScreenId, string> = {
  M0: 'Dự án',
  M1: 'Dự án mới',
  M2: 'Chức năng & hỏi lại',
  M3: 'Đội Agent',
  M4: 'Kết quả',
  M5: 'GitHub',
  M6: 'Story',
  M7: 'Usage & hạn mức',
  M8: 'Dashboard',
  M9: 'Kiểm tra môi trường',
  M10: 'Bộ tri thức',
  M11: 'Duyệt giao diện',
  M12: 'Cài đặt',
};

/** Chỉ mở bằng trình duyệt các địa chỉ trên máy (website do AIPSO chạy). */
const LocalUrl = z.url({ protocol: /^https?$/, hostname: /^(localhost|127\.0\.0\.1)$/ });

/** Webview → extension. Mọi thông điệp đều qua parseToExtension. */
export const ToExtension = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('navigate'), screen: ScreenId }),
  z.object({ type: z.literal('openExternal'), url: LocalUrl }),
  z.object({ type: z.literal('env.recheck') }),
  z.object({ type: z.literal('run.demo') }),
  z.object({ type: z.literal('run.pause') }),
  z.object({ type: z.literal('run.resume') }),
  /** Hủy hẹn tự chạy tiếp khi gói Claude mở lại. */
  z.object({ type: z.literal('run.cancelAutoResume') }),
  z.object({ type: z.literal('ai.probe') }),
  z.object({ type: z.literal('ai.setKey'), provider: z.enum(['anthropic', 'gemini']).optional() }),
  // review: mở màn duyệt (M2/M3/M11) của dự án mà không chạy đội Agent.
  z.object({ type: z.literal('projects.action'), id: z.uuid(), action: z.enum(['open', 'remove', 'relocate', 'restore', 'resume', 'propose', 'build', 'review', 'github', 'addSkill']), screen: z.enum(['M2', 'M3', 'M11']).optional() }),
  z.object({ type: z.literal('m1.pickDir') }),
  z.object({ type: z.literal('m1.pickDocs') }),
  z.object({ type: z.literal('m1.clearDocs') }),
  /** Bản nháp form M1; extension kiểm lại bằng NewProjectForm. */
  z.object({ type: z.literal('m1.create'), draft: z.record(z.string(), z.unknown()) }),
  /** M1: tìm skill trên skills.sh theo chữ người dùng gõ ở ô skill. */
  z.object({ type: z.literal('skills.search'), query: z.string().trim().min(2).max(80) }),
  z.object({ type: z.literal('limits.save'), limits: UsageLimits }),
  /** M2: chốt bộ chức năng, câu trả lời và khóa stack (FR-04, FR-06) rồi chạy tiếp. */
  z.object({ type: z.literal('m2.confirm'), features: z.array(Feature).min(1), answers: z.record(z.string(), z.string()), stackLocked: z.literal(true), skills: z.array(z.string().max(200)).max(30).optional() }),
  /** Điểm duyệt sau Thiết kế ở chế độ "Có điểm duyệt" (FR-42). */
  z.object({ type: z.literal('design.approve') }),
  /** M3: chọn mẫu kiến trúc khác mẫu code chấm cao nhất; Agent Kiến trúc và Thiết kế làm lại theo mẫu đó. */
  z.object({ type: z.literal('design.choosePattern'), pattern: z.string().regex(/^[a-z][a-z-]{1,40}$/) }),
  /** M8: chọn dự án xem trên Dashboard (null = tất cả). */
  z.object({ type: z.literal('dashboard.select'), id: z.string().nullable() }),
  /** M5: bật/tắt công tắc Cấu hình GitHub. */
  z.object({ type: z.literal('gh.option'), key: z.enum(['autoPush', 'pushModuleBranches']), value: z.boolean() }),
  /** Tab File: mở một file trong thư mục khung (đường dẫn tương đối, extension kiểm nằm trong khung). */
  z.object({ type: z.literal('file.open'), path: z.string().min(1).max(260) }),
  /** Tab Cấu hình: đổi cách chạy của dự án đang mở. */
  z.object({ type: z.literal('project.options'), runMode: z.enum(['auto', 'review']), workers: z.number().int().min(1).max(6), buildAfterScaffold: z.boolean() }),
  /** Khung bên: mở Cài đặt AIPSO hoặc trợ giúp. */
  z.object({ type: z.literal('sidebar.command'), cmd: z.enum(['settings', 'help']) }),
  /** M4: Build đủ chức năng (UC-19), lần lượt (mặc định) hoặc song song bằng git worktree. */
  z.object({ type: z.literal('build.start'), mode: z.enum(['sequential', 'parallel']) }),
  /** M4: xác nhận dựng lại khung dù đã build (ghi đè code đã build, spec mục 7.2). */
  z.object({ type: z.literal('build.rescaffold') }),
  /** M4: bật DB, chạy web, chờ health rồi mở trình duyệt. */
  z.object({ type: z.literal('build.openWebsite') }),
  /** M4: mở thư mục dự án hoặc PROMPT.md của khung. */
  z.object({ type: z.literal('result.open'), target: z.enum(['folder', 'prompt', 'report']) }),
  /** M11 (FR-69): chọn hướng giao diện, gõ yêu cầu sửa, duyệt giao diện, mở trang tổng bằng trình duyệt. */
  z.object({ type: z.literal('ui.choose'), direction: z.string().regex(/^[a-z][a-z-]*$/) }),
  /**
   * Không có scope: extension kiểm, giống đổi nghiệp vụ thì hỏi lại (ui.confirmBusiness) thay vì ghi.
   * 'business': người dùng xác nhận đổi nghiệp vụ → mở phiếu cho Spec và Mô hình nghiệp vụ; 'ui': chỉ sửa giao diện.
   */
  z.object({ type: z.literal('ui.request'), text: z.string().trim().min(3).max(2000), scope: z.enum(['ui', 'business']).optional() }),
  z.object({ type: z.literal('ui.approve') }),
  z.object({ type: z.literal('ui.openBrowser') }),
  /** M10 Bộ tri thức: thêm, sao chép, lưu, xóa loại của tôi; nhập, xuất file JSON. */
  z.object({ type: z.literal('kb.add') }),
  z.object({ type: z.literal('kb.copy'), id: z.string().max(60) }),
  z.object({ type: z.literal('kb.save'), id: z.string().max(60), system: KnowledgeSystem }),
  z.object({ type: z.literal('kb.remove'), id: z.string().max(60) }),
  z.object({ type: z.literal('kb.import') }),
  z.object({ type: z.literal('kb.export') }),
  /** M5 GitHub: đọc lại, khởi tạo git cho khung, đẩy lên repo private, mở repo, chép lệnh clone. */
  z.object({ type: z.literal('gh.refresh') }),
  z.object({ type: z.literal('gh.init') }),
  z.object({ type: z.literal('gh.push') }),
  z.object({ type: z.literal('gh.open') }),
  z.object({ type: z.literal('gh.copyClone') }),
  /** M5 Kho: tên repo (chỉ trước lần đẩy đầu), topics, nhánh chính. null = theo mặc định của AIPSO. */
  z.object({ type: z.literal('gh.config'), repoName: z.string().max(60).nullable(), topics: z.array(z.string().max(50)).max(20), branch: z.string().max(100).nullable() }),
  /** M12 Cài đặt: đổi một Settings aipso.*; mở settings.json của người dùng. */
  z.object({ type: z.literal('settings.set'), patch: SettingsPatch }),
  z.object({ type: z.literal('settings.openJson') }),
]);
export type ToExtension = z.infer<typeof ToExtension>;

/** Extension → webview. */
export const ToWebview = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state'), screen: ScreenId, project: ProjectFile.nullable(), env: EnvReport.nullable() }),
  z.object({ type: z.literal('env.report'), report: EnvReport }),
  z.object({ type: z.literal('run.snapshot'), snapshot: TeamSnapshot }),
  z.object({ type: z.literal('ai.status'), status: AiStatus }),
  z.object({ type: z.literal('projects.list'), projects: z.array(ProjectSummary) }),
  z.object({ type: z.literal('usage.report'), report: UsageReport, ai: AiStatus.pick({ mode: true, apiKeySet: true, geminiKeySet: true }) }),
  /** M8 Dashboard: chỉ số thật của các dự án trên máy. */
  z.object({ type: z.literal('dashboard.state'), view: DashboardView }),
  /** Khung bên: số đếm, dự án gần đây, đội Agent, môi trường, hạn mức, kết nối AI. */
  z.object({ type: z.literal('sidebar.state'), state: SidebarState }),
  /** M6 Story: dòng thời gian của dự án đang mở (null = chưa chọn dự án). */
  z.object({ type: z.literal('story.state'), view: StoryView.nullable() }),
  z.object({ type: z.literal('m1.state'), state: z.lazy(() => NewProjectState) }),
  /** Kết quả tìm skill cho ô skill ở M1 (đã lọc stack, xếp nguồn tin cậy trước); error khi mất mạng. */
  z.object({ type: z.literal('skills.results'), query: z.string(), results: z.array(SkillCandidate), error: z.string().nullable() }),
  z.object({ type: z.literal('error'), message: z.string() }),
  /** M10: loại có sẵn, loại của tôi, loại vừa thêm/lưu để chọn, lỗi kiểm cấu trúc. */
  z.object({ type: z.literal('gh.state'), view: GithubView }),
  /** M11: yêu cầu vừa gửi giống đổi nghiệp vụ (term: từ khóa của đề khớp được), hỏi người dùng có mở phiếu không. */
  z.object({ type: z.literal('ui.confirmBusiness'), text: z.string(), term: z.string() }),
  z.object({ type: z.literal('kb.state'), builtIn: z.array(KnowledgeSystem), mine: z.array(KnowledgeSystem), select: z.string().nullable(), error: z.string().nullable() }),
  /** M12 Cài đặt: bảng model, gói nhanh, Settings hiện tại (AiStatus đi riêng qua ai.status). */
  z.object({ type: z.literal('settings.state'), view: SettingsView }),
  /** Dự án đang làm việc (M2, M3, M4); null khi chưa chọn dự án. */
  z.object({ type: z.literal('project.view'), view: z.lazy(() => ProjectView).nullable() }),
]);
export type ToWebview = z.infer<typeof ToWebview>;

/** Trả null khi thông điệp sai kiểu; không ném lỗi. */
export function parseToExtension(raw: unknown): ToExtension | null {
  const r = ToExtension.safeParse(raw);
  return r.success ? r.data : null;
}

/** Trạng thái M1 extension gửi xuống: thư mục, tài liệu đã chọn, cảnh báo, bảng model, lỗi kiểm form. */
export const NewProjectState = z.object({
  dir: z.string().nullable(),
  /** Thư mục đã có .aipso/ (UC-04 1a). */
  dirHasProject: z.boolean(),
  docs: z.array(z.string()),
  /** Thành phần môi trường còn thiếu (UC-04 1b). */
  envMissing: z.array(z.string()),
  /** Đã hết hạn mức tháng và chọn tạm dừng (UC-04 6a). */
  limitOver: z.boolean(),
  presets: z.record(ModelPreset, z.record(LlmAgent, z.string())),
  modelIds: z.array(z.string()),
  preset: ModelPreset,
  aiMode: AiMode.optional(),
  models: z.record(LlmAgent, z.string()),
  errors: z.record(z.string(), z.string()),
  /** Loại hệ thống chọn được ở "Bộ tri thức" (có sẵn + của tôi). */
  systems: z.array(z.object({ name: z.string(), features: z.number().int(), mine: z.boolean() })).default([]),
});
export type NewProjectState = z.infer<typeof NewProjectState>;

/** Dữ liệu dự án đang làm việc cho M2 (đề xuất, câu hỏi), M3 (điểm duyệt thiết kế) và M4 (kết quả). */
export const ProjectView = z.object({
  dir: z.string(),
  name: z.string(),
  runMode: z.enum(['auto', 'review']),
  /** Đề xuất của Spec Agent và mã băm (M2 gửi lại để biết đã xem đúng bản). */
  proposal: z.object({ hash: z.string(), data: Proposal }).nullable(),
  /** Câu hỏi nối tiếp (vòng 2) của Spec sau câu trả lời của người dùng. */
  followups: FollowUps.nullable().optional(),
  /** Mức Nâng cao: tài liệu đã quyết khía cạnh nào trong K1–K10 (S2-26). */
  coverage: Coverage.nullable().optional(),
  /** Skill tìm được trên skills.sh theo ý người dùng ở M1 (S2-24) và skill đã chọn ở M2 (null: chưa chọn). */
  skillCandidates: SkillCandidates.nullable().optional(),
  skillsPicked: z.array(z.string()).nullable().optional(),
  confirmed: Confirmed.nullable(),
  /** Câu trả lời đã lưu ở input/answers.json (khớp đề xuất hiện tại). */
  answers: z.record(z.string(), z.string()).nullable(),
  review: QualityReview.nullable(),
  /** Lỗ hổng của Agent Phản biện (tick thêm); không bật hoặc dữ liệu cũ thì không có. */
  criticReview: CriticReview.nullable().optional(),
  /** Giờ (ISO) extension hẹn tự chạy tiếp sau khi hết hạn mức gói Claude; không hẹn thì không có. */
  autoResumeAt: z.string().nullable().optional(),
  architecture: ArchitectureDoc.nullable(),
  /** Kiểm sức chịu kiến trúc với lộ trình (FR-55). */
  archReview: ArchReview.nullable().optional(),
  /** Kết quả Agent UX/UI (M11, M4). */
  ui: UiDoc.nullable().optional(),
  /** Ảnh chụp: đường dẫn trong .aipso/design/ui → URI webview (extension điền). */
  uiShots: z.record(z.string(), z.string()).optional(),
  /** Hướng người dùng vừa chọn ở M11 (input/ui-choice.json); khác ui.chosen nghĩa là Agent UX/UI đang/sẽ vẽ lại. */
  uiChoice: z.string().nullable().optional(),
  /** Người dùng đã bấm "Duyệt giao diện" cho bản ui.json hiện tại. */
  uiApproved: z.boolean().optional(),
  designHash: z.string().nullable(),
  designApproved: z.boolean(),
  scaffold: ScaffoldReport.nullable(),
  /** G3 chạy thật trên khung (design/g3.json); chưa chạy thì không có. */
  g3: G3Report.nullable().optional(),
  /** Token cả dự án (mọi lần chạy): lời gọi AI (runs/<id>/calls.jsonl) và Build (token mới, không tính đọc cache). */
  usage: z
    .object({
      tokensIn: z.number().int().nonnegative(),
      tokensOut: z.number().int().nonnegative(),
      byAgent: z.array(z.object({ agent: z.string(), tokensIn: z.number().int().nonnegative(), tokensOut: z.number().int().nonnegative(), calls: z.number().int().nonnegative() })),
    })
    .optional(),
  /** Build Agent: yêu cầu build (input/build.json), kết quả từng phần (modules/<phần>/module.json), số worker của M1. */
  build: z.object({ request: BuildRequest.nullable(), parts: z.array(BuildPartResult), workers: z.number().int().min(1) }).optional(),
  /** Tab File: tài liệu chính có trong thư mục khung (đường dẫn tương đối). */
  files: z.array(z.string()).optional(),
  /** Tab Cấu hình: cách chạy hiện tại của dự án (input/run-options.json). */
  options: z.object({ runMode: z.enum(['auto', 'review']), workers: z.number().int(), buildAfterScaffold: z.boolean() }).nullable().optional(),
  /** Yêu cầu Agent Trích xuất đọc từ tài liệu (đầu vào "Từ tài liệu yêu cầu"). */
  extracted: Extracted.nullable().optional(),
  /** Từ khóa nghiệp vụ của đề (Mô hình nghiệp vụ): M11 nhận ra yêu cầu đổi nghiệp vụ để hỏi mở phiếu. */
  businessTerms: z.array(z.string()).optional(),
});
export type ProjectView = z.infer<typeof ProjectView>;
