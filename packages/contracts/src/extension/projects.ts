import { z } from 'zod';
import { ModelPreset } from './models.js';
import { StepStates } from './steps.js';

const IsoDate = z.iso.datetime();

/** Một dự án trong chỉ mục globalStorage/projects.json (FR-25). */
export const ProjectIndexEntry = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  dir: z.string().min(1),
  addedAt: IsoDate,
  lastOpenedAt: IsoDate,
});
export type ProjectIndexEntry = z.infer<typeof ProjectIndexEntry>;

export const ProjectIndex = z.object({ projects: z.array(ProjectIndexEntry) });
export type ProjectIndex = z.infer<typeof ProjectIndex>;

/** Trạng thái hiện trên M0. missing: thư mục hoặc .aipso/ không còn. */
export const AIPSO_PROJECT_STATUSES = ['new', 'running', 'paused', 'done', 'failed', 'missing'] as const;
export const AipsoProjectStatus = z.enum(AIPSO_PROJECT_STATUSES);
export type AipsoProjectStatus = z.infer<typeof AipsoProjectStatus>;

/** Một dòng M0. */
export const ProjectSummary = z.object({
  id: z.uuid(),
  name: z.string(),
  dir: z.string(),
  status: AipsoProjectStatus,
  steps: StepStates.nullable(),
  lastRun: z
    .object({ id: z.string(), status: z.enum(['running', 'done', 'paused', 'failed']), at: IsoDate, tokens: z.number().int().nonnegative() })
    .nullable(),
  /** Việc người dùng cần làm tiếp (UC-03 bước 3), null nếu không có. */
  next: z.string().nullable(),
  updatedAt: IsoDate,
  /** Còn bản sao trong globalStorage (dùng khi thư mục mất .aipso/). */
  hasBackup: z.boolean(),
  /** Dòng phụ dưới tên (M0): quy mô đã biết, vd. "6 module · 18 requirement" hoặc "12 chức năng đã chốt". */
  detail: z.string().nullable().optional(),
  /** Lý do tạm dừng và màn cần mở của lần chạy gần nhất (M0: "Chờ bạn duyệt kiến trúc"…). */
  pauseReason: z.enum(['user', 'budget', 'tickets', 'ai', 'review']).nullable().optional(),
  pauseScreen: z.string().nullable().optional(),
  /** Số liệu tổng của dự án cho M0 (thẻ dự án); dự án mất thư mục thì null. */
  stats: z
    .object({
      createdAt: IsoDate,
      runs: z.number().int().nonnegative(),
      tokens: z.number().int().nonnegative(),
      tasksDone: z.number().int().nonnegative(),
      tasksTotal: z.number().int().nonnegative(),
      g4Passed: z.number().int().nonnegative(),
      g4Total: z.number().int().nonnegative(),
      /** Nguồn đầu vào: tài liệu yêu cầu (số file) hoặc loại hệ thống của bộ tri thức. */
      source: z.object({ kind: z.enum(['docs', 'knowledge']), label: z.string() }).nullable(),
      runMode: z.enum(['auto', 'review']).nullable(),
      /** Repo GitHub đã đẩy (owner/name), chưa đẩy thì null. */
      github: z.string().nullable(),
    })
    .nullable()
    .optional(),
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;

/** .aipso/input/topic.json (UC-04). */
export const TopicFile = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(4000),
  source: z.discriminatedUnion('kind', [
    /** Tài liệu yêu cầu đã chép vào .aipso/input/docs/ */
    z.object({ kind: z.literal('docs'), files: z.array(z.string().min(1)).min(1) }),
    z.object({ kind: z.literal('knowledge'), system: z.string().trim().min(1).max(80) }),
  ]),
  uiStyle: z.enum(['ban-hang', 'doanh-nghiep', 'am-cung', 'toi-gian']),
  /** "Tự dùng giao diện đề xuất": không dừng ở M11. */
  autoUi: z.boolean(),
  /** Skill người dùng muốn thêm cho khung (M1, mỗi dòng một ý); AIPSO tìm trên skills.sh. */
  skillWishes: z.array(z.string().trim().min(2).max(120)).max(10).optional(),
});
export type TopicFile = z.infer<typeof TopicFile>;

/**
 * Agent tick thêm ở M1. Bắt buộc (luôn chạy): Trích xuất (khi có tài liệu), Spec, Mô hình nghiệp vụ, Kiến trúc;
 * Agent tổng, Scaffold, Validator chạy bằng code. Mặc định bật cả ba để giữ chất lượng như trước.
 */
export const AgentChoice = z.object({
  /** Tiêu chí chấp nhận: kịch bản Given/When/Then, luồng màn hình. */
  accept: z.boolean().default(true),
  /** Phản biện (AI): chỉ bắt lỗi nặng, 1 vòng sửa; kèm kiểm sức chịu kiến trúc với lộ trình. */
  critic: z.boolean().default(true),
  /** UX/UI: mockup, duyệt giao diện ở M11. */
  ux: z.boolean().default(true),
});
export type AgentChoice = z.infer<typeof AgentChoice>;
export const ALL_AGENTS: AgentChoice = { accept: true, critic: true, ux: true };

/** .aipso/input/run-options.json: cách chạy và ngân sách người dùng đặt (để trống = không giới hạn). */
export const RunOptions = z.object({
  runMode: z.enum(['auto', 'review']),
  budgetTokens: z.number().int().positive().nullable(),
  budgetMinutes: z.number().int().positive().nullable(),
  workers: z.number().int().min(1).max(6),
  buildAfterScaffold: z.boolean(),
  /** Dự án cũ không có: bật cả ba. */
  agents: AgentChoice.default(ALL_AGENTS),
  /** Mức hỏi của Spec (S2-26): basic = ít câu, đúng phạm vi SRS; advanced = 10 khía cạnh để ra web hoàn chỉnh. */
  askLevel: z.enum(['basic', 'advanced']).default('basic'),
});
export type RunOptions = z.infer<typeof RunOptions>;

/** Luật tên dự án ở đầu vào: tên đi vào giao diện, tên repo, tiêu đề mockup nên chặn ký tự đặc biệt từ đây. */
export const PROJECT_NAME_RULE = "Tên đề tài chỉ gồm chữ (có dấu), số, khoảng trắng và các dấu - . , ( ) ', dài 2–80 ký tự.";
const ProjectName = z.string().trim().min(2, PROJECT_NAME_RULE).max(80, PROJECT_NAME_RULE).regex(/^[\p{L}\p{M}\p{N} .,()'-]+$/u, PROJECT_NAME_RULE);

/** Form M1 gửi lên extension; extension kiểm lại bằng schema này. */
export const NewProjectForm = z.object({
  topic: TopicFile.omit({ source: true }).extend({ name: ProjectName }),
  source: z.discriminatedUnion('kind', [
    /** Đường dẫn tuyệt đối người dùng chọn qua hộp thoại của editor. */
    z.object({ kind: z.literal('docs'), paths: z.array(z.string().min(1)).min(1, 'Chọn ít nhất một tài liệu yêu cầu') }),
    z.object({ kind: z.literal('knowledge'), system: z.string().trim().min(1).max(80) }),
  ]),
  dir: z.string().min(1, 'Chọn thư mục dự án'),
  run: RunOptions,
  preset: ModelPreset,
  /** Model người dùng đổi so với gói nhanh. */
  models: z.record(z.string(), z.string().min(1)),
});
export type NewProjectForm = z.infer<typeof NewProjectForm>;
