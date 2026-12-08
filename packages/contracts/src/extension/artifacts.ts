import { z } from 'zod';
import { Feature } from './store.js';

/**
 * Dữ liệu các Agent phân tích và thiết kế ghi vào .aipso/ (SRS mục 2.2, 6.3). Mỗi loại một Agent sở hữu,
 * tham chiếu nhau bằng mã chuẩn: F (chức năng), R (requirement), NFR, ROLE-, ENT-, BR-, ST-, AC-.
 */

const Text = z.string().trim().min(1);
const ReqId = z.string().regex(/^R\d{2,}$/, 'Mã requirement dạng R01');
const RoleCode = z.string().regex(/^ROLE-[A-Z][A-Z0-9_]*$/, 'Mã vai trò dạng ROLE-CUSTOMER');
const EntCode = z.string().regex(/^ENT-[A-Z][A-Z0-9_]*$/, 'Mã entity dạng ENT-ORDER');
const ModuleId = z.string().regex(/^[a-z][a-z-]*$/, 'Mã module kebab-case, chỉ chữ thường và dấu -');
export const Priority = z.enum(['Must', 'Should', 'Could']);

/* ------------------------------------------------------------ Agent Trích xuất (FR-44, FR-61, UC-20) */

export const EXTRACT_FLAGS = ['ambiguous', 'conflict', 'missing'] as const;
export const EXTRACT_FLAG_LABEL: Record<(typeof EXTRACT_FLAGS)[number], string> = { ambiguous: 'Mơ hồ', conflict: 'Mâu thuẫn', missing: 'Còn thiếu' };

/** Một yêu cầu Agent Trích xuất đọc được trong một phần tài liệu, kèm vị trí và câu trích nguyên văn. */
export const ExtractedDraft = z.object({
  role: Text,
  action: Text,
  data: z.array(Text).default([]),
  constraints: z.array(Text).default([]),
  /** Đúng một vị trí có trong phần tài liệu: "đoạn 12", "trang 3, dòng 4". */
  loc: Text,
  /** Câu trích nguyên văn từ tài liệu (để kiểm nguồn, không bịa). */
  quote: Text,
  flags: z.array(z.enum(EXTRACT_FLAGS)).default([]),
  note: z.string().default(''),
});
export type ExtractedDraft = z.infer<typeof ExtractedDraft>;

/** spec/extract/P01.json: kết quả trích của một phần tài liệu. */
export const ExtractedPart = z.object({ items: z.array(ExtractedDraft) });
export type ExtractedPart = z.infer<typeof ExtractedPart>;

export const ExtractedItem = ExtractedDraft.omit({ loc: true }).extend({
  id: z.string().regex(/^X\d{2,}$/, 'Mã yêu cầu trích dạng X01'),
  source: z.object({ file: Text, section: z.string().default(''), loc: Text }),
});
export type ExtractedItem = z.infer<typeof ExtractedItem>;

/** spec/extracted.json: yêu cầu trích từ mọi tài liệu, đã bỏ trùng, đánh dấu mâu thuẫn (UC-20 bước 3). */
export const Extracted = z.object({
  items: z.array(ExtractedItem),
  conflicts: z.array(z.object({ items: z.array(z.string()).min(1), note: Text })).default([]),
  sources: z.array(z.object({ file: Text, blocks: z.number().int().nonnegative(), parts: z.number().int().nonnegative(), problem: z.string().optional() })),
});
export type Extracted = z.infer<typeof Extracted>;

/* ------------------------------------------------------------ Spec Agent: đề xuất (FR-02, FR-04, FR-46, FR-49) */

/** 10 khía cạnh bao phủ của mức hỏi Nâng cao (S2-26): web hoàn chỉnh nào cũng phải trả lời được. */
export const ASPECTS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9', 'K10'] as const;
export type AspectId = (typeof ASPECTS)[number];
export const ASPECT_LABEL: Record<AspectId, string> = {
  K1: 'Vai trò và tài khoản', K2: 'Dữ liệu và ràng buộc', K3: 'Trạng thái và quy tắc', K4: 'Luồng màn hình và điều hướng', K5: 'Danh sách',
  K6: 'Thông báo và phản hồi', K7: 'Quản trị và cấu hình', K8: 'Giao diện và trải nghiệm', K9: 'Phi chức năng', K10: 'Vận hành và lộ trình',
};
/** Web hoàn chỉnh cần gì ở mỗi khía cạnh (đưa vào prompt chấm bao phủ, hiện ở M2). */
export const ASPECT_NEEDS: Record<AspectId, string> = {
  K1: 'ai đăng nhập, ai tạo tài khoản, đăng xuất, quên mật khẩu, hết phiên', K2: 'mọi trường có kiểu, giới hạn, bắt buộc; dữ liệu mẫu để dùng thử',
  K3: 'mọi chuyển trạng thái, hủy, quá hạn, quy tắc giới hạn', K4: 'trang chủ, menu, sau khi xong đi đâu, trang 404, trạng thái trống',
  K5: 'tìm, lọc, sắp xếp, phân trang', K6: 'câu thành công/thất bại nguyên văn, báo khi có việc mới', K7: 'ai sửa dữ liệu nền, cài đặt của hệ thống',
  K8: 'xem tốt trên điện thoại, định dạng tiền/giờ, dùng được bằng bàn phím', K9: 'hiệu năng, số người cùng lúc, bảo mật, giới hạn tần suất, nhật ký',
  K10: 'múi giờ, sao lưu, chức năng giai đoạn sau cần chừa chỗ',
};

/** Dạng trả lời: chọn một, chọn nhiều, nhập số, viết ngắn. */
export const QUESTION_KINDS = ['single', 'multi', 'number', 'text'] as const;
/** Mức ảnh hưởng: high đổi vai trò/thực thể/trạng thái/quy tắc; medium đổi luồng, kiểm tra dữ liệu; low chỉ hiển thị. */
export const IMPACTS = ['high', 'medium', 'low'] as const;
export const IMPACT_LABEL: Record<(typeof IMPACTS)[number], string> = { high: 'Cao', medium: 'Vừa', low: 'Thấp' };
/** Đáp án "Để Agent quyết": khi chốt thay bằng đáp án đề xuất. */
export const AGENT_DECIDES = 'Để Agent quyết';
/** Chọn nhiều: các lựa chọn nối bằng "; ". */
export const MULTI_SEP = '; ';

/**
 * Câu hỏi làm rõ của Spec Agent. Sinh từ chỗ tài liệu còn hở (sources = mã X của yêu cầu trích có cờ Mơ hồ/Mâu thuẫn/Còn thiếu),
 * không theo khuôn cố định; round 2 là câu hỏi nối tiếp sau câu trả lời của người dùng.
 */
export const Question = z
  .object({
    id: z.string().regex(/^Q\d{1,3}$/),
    question: Text,
    /** Vì sao đáng hỏi (thông tin còn thiếu, kèm nguồn trong tài liệu). */
    why: z.string().default(''),
    kind: z.enum(QUESTION_KINDS).default('single'),
    impact: z.enum(IMPACTS).default('medium'),
    /** Mã X của yêu cầu trích làm căn cứ (bắt buộc khi bắt đầu từ tài liệu). */
    sources: z.array(z.string().regex(/^X\d{2,}$/)).default([]),
    round: z.number().int().min(1).max(3).default(1),
    /** Khía cạnh K1–K10 (mức Nâng cao). */
    aspect: z.enum(ASPECTS).optional(),
    options: z.array(Text).max(6).default([]),
    /** Đơn vị cho câu hỏi dạng số: "ly", "phút". */
    unit: z.string().default(''),
    suggested: Text,
  })
  .superRefine((q, ctx) => {
    if ((q.kind === 'single' || q.kind === 'multi') && q.options.length < 2) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Câu chọn một/chọn nhiều cần 2–6 lựa chọn' });
    if (q.kind === 'single' && !q.options.includes(q.suggested)) ctx.addIssue({ code: 'custom', path: ['suggested'], message: 'Đáp án đề xuất phải là một trong các lựa chọn' });
    if (q.kind === 'multi' && !q.suggested.split(MULTI_SEP).every((x) => q.options.includes(x))) ctx.addIssue({ code: 'custom', path: ['suggested'], message: 'Chọn nhiều: đáp án đề xuất là các lựa chọn nối bằng "; "' });
    if (q.kind === 'number' && !/^-?\d+(\.\d+)?$/.test(q.suggested)) ctx.addIssue({ code: 'custom', path: ['suggested'], message: 'Câu hỏi dạng số: đáp án đề xuất là một số' });
  });
export type Question = z.infer<typeof Question>;

export const RoadmapItem = z.object({ name: Text, description: z.string().default(''), dependsOn: z.array(z.string()).default([]) });

/** spec/proposal.json */
export const Proposal = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/, 'slug kebab-case không dấu'),
  systemType: Text,
  summary: Text,
  goal: Text,
  features: z.array(Feature).min(1),
  /** Chức năng giai đoạn sau (FR-49), để Thiết kế chừa chỗ. */
  roadmap: z.array(RoadmapItem).default([]),
  questions: z.array(Question).max(40),
  /** Mức Cơ bản: chỗ còn hở Agent tự chọn mặc định thay vì hỏi (hiện ở M2, sửa được). */
  assumptions: z.array(Text).max(30).default([]),
});
export type Proposal = z.infer<typeof Proposal>;

/** spec/coverage.json (mức Nâng cao): SRS đã quyết khía cạnh nào, kèm mã X làm chứng. */
export const Coverage = z.object({
  aspects: z.array(z.object({ id: z.enum(ASPECTS), status: z.enum(['decided', 'partial', 'open']), evidence: z.array(z.string().regex(/^X\d{2,}$/)).default([]), note: z.string().default('') })).max(10),
});
export type Coverage = z.infer<typeof Coverage>;

/** spec/followups.json: câu hỏi nối tiếp (vòng 2) sau câu trả lời của người dùng; rỗng khi không còn chỗ hở mức Cao. */
export const FollowUps = z.object({ questions: z.array(Question).max(8) });
export type FollowUps = z.infer<typeof FollowUps>;

/** spec/confirmed.json: bộ chức năng và câu trả lời đã chốt (người dùng ở M2, hoặc đáp án đề xuất khi "Agent tự quyết"). */
export const Confirmed = z.object({
  features: z.array(Feature).min(1),
  answers: z.array(z.object({ id: z.string(), question: z.string(), options: z.array(z.string()), suggested: z.string(), answer: z.string(), decidedBy: z.enum(['user', 'agent']).default('agent') })),
  stackLocked: z.literal(true),
  by: z.enum(['user', 'auto']),
});
export type Confirmed = z.infer<typeof Confirmed>;

/* ------------------------------------------------------------ Spec Agent: requirements (FR-03, FR-48) */

export const SpecRequirement = z.object({
  id: ReqId,
  featureId: z.string().regex(/^F\d{2,}$/),
  title: Text,
  priority: Priority,
  roles: z.array(RoleCode).min(1),
  story: Text,
  description: Text,
  preconditions: z.array(Text).default([]),
  flow: z.array(Text).min(1),
  result: Text,
  /** Thông báo lỗi nguyên văn. */
  errors: z.array(z.object({ case: Text, message: Text })).default([]),
  constraints: z.array(Text).default([]),
  fe: z.string().default(''),
  be: z.string().default(''),
  db: z.string().default(''),
});
export type SpecRequirement = z.infer<typeof SpecRequirement>;

export const Nfr = z.object({
  id: z.string().regex(/^NFR-\d{2,}$/),
  category: z.enum(['security', 'performance', 'scale', 'availability', 'usability']),
  statement: Text,
  /** Số đo cụ thể (FR-48). */
  metric: Text,
});

/** spec/spec.json */
export const SpecDoc = z.object({ requirements: z.array(SpecRequirement).min(1), nonFunctional: z.array(Nfr).default([]) });
export type SpecDoc = z.infer<typeof SpecDoc>;

/* ------------------------------------------------------------ Agent Mô hình nghiệp vụ (FR-47) */

/** Bộ khung S1 hiện hỗ trợ 4 loại vai trò; vai trò nghiệp vụ nào cũng xếp vào một loại. */
export const ROLE_KINDS = ['guest', 'customer', 'staff', 'admin'] as const;

export const DomainField = z.object({
  name: z.string().regex(/^[a-z][a-zA-Z0-9]*$/, 'Tên trường camelCase'),
  label: Text,
  type: z.enum(['text', 'longtext', 'int', 'money', 'bool', 'datetime', 'enum', 'ref']),
  required: z.boolean().default(true),
  unique: z.boolean().default(false),
  /** Ràng buộc nghiệp vụ: độ dài, định dạng, giá trị enum, entity tham chiếu. */
  rule: z.string().default(''),
});

export const DomainModel = z.object({
  roles: z.array(z.object({ code: RoleCode, name: Text, kind: z.enum(ROLE_KINDS), description: z.string().default('') })).min(1),
  entities: z
    .array(z.object({ code: EntCode, name: Text, module: ModuleId, description: z.string().default(''), fields: z.array(DomainField).min(1) }))
    .min(1),
  /** Ma trận vai trò–quyền theo requirement. */
  permissions: z.array(z.object({ role: RoleCode, requirement: ReqId })).default([]),
  rules: z.array(z.object({ code: z.string().regex(/^BR-\d{2,}$/), statement: Text, requirements: z.array(ReqId).default([]) })).default([]),
  states: z
    .array(
      z.object({
        code: z.string().regex(/^ST-[A-Z][A-Z0-9_]*$/),
        entity: EntCode,
        states: z.array(Text).min(2),
        transitions: z.array(z.object({ from: Text, to: Text, by: RoleCode, requirement: ReqId })).default([]),
      }),
    )
    .default([]),
});
export type DomainModel = z.infer<typeof DomainModel>;

/* ------------------------------------------------------------ Agent Tiêu chí chấp nhận (FR-50) */

export const Acceptance = z.object({
  scenarios: z
    .array(
      z.object({
        id: z.string().regex(/^AC-R\d{2,}-\d+$/),
        requirement: ReqId,
        kind: z.enum(['happy', 'error', 'edge']),
        given: Text,
        when: Text,
        then: Text,
      }),
    )
    .min(1),
  /** Luồng màn hình theo vai trò (khung chữ). */
  flows: z.array(z.object({ role: RoleCode, steps: z.array(Text).min(1) })).default([]),
});
export type Acceptance = z.infer<typeof Acceptance>;

/* ------------------------------------------------------------ Agent Phản biện (FR-51, FR-52) */

export const QUALITY_CRITERIA = ['unambiguous', 'singular', 'verifiable', 'traceable', 'complete'] as const;
export const QUALITY_LABEL: Record<(typeof QUALITY_CRITERIA)[number], string> = {
  unambiguous: 'Đơn nghĩa',
  singular: 'Đơn nhất',
  verifiable: 'Kiểm chứng được',
  traceable: 'Truy vết được',
  complete: 'Đầy đủ',
};
/** Ngưỡng điểm qua cổng G1. */
export const G1_THRESHOLD = 85;

/** Bảng tiêu chí Agent Phản biện đọc bằng AI (FR-52). */
export const CRITIC_KINDS = ['contradiction', 'missing', 'infeasible', 'unclear'] as const;
export const CRITIC_KIND_LABEL: Record<(typeof CRITIC_KINDS)[number], string> = {
  contradiction: 'Mâu thuẫn',
  missing: 'Thiếu',
  infeasible: 'Khó khả thi',
  unclear: 'Khó hiểu',
};
export const REVIEW_OWNERS = ['spec', 'domain', 'acceptance'] as const;

/** Một lỗ hổng Agent Phản biện tìm ra khi đọc requirement (FR-52). */
export const CriticIssue = z.object({
  /** Mã chuẩn của chỗ có lỗ hổng: R01, F01, ROLE-…, ENT-…, BR-…, ST-…, AC-R01-1. */
  target: z.string().min(1),
  kind: z.enum(CRITIC_KINDS),
  severity: z.enum(['critical', 'major', 'minor']),
  owner: z.enum(REVIEW_OWNERS),
  message: Text,
  suggestion: z.string().default(''),
});
export type CriticIssue = z.infer<typeof CriticIssue>;

/** Đầu ra một lượt AI đọc requirement theo bảng tiêu chí. */
export const CriticAiReview = z.object({ issues: z.array(CriticIssue).max(30) });
export type CriticAiReview = z.infer<typeof CriticAiReview>;

export const QualityReview = z.object({
  score: z.number().min(0).max(100),
  /** Tiêu chí không áp dụng thì không có khóa (không bật Tiêu chí chấp nhận: không có "kiểm chứng được"). */
  byCriterion: z.partialRecord(z.enum(QUALITY_CRITERIA), z.number().min(0).max(100)),
  findings: z.array(z.object({ target: z.string(), criterion: z.enum(QUALITY_CRITERIA), message: Text, owner: z.enum(REVIEW_OWNERS) })),
  /** Lỗ hổng AI tìm ra theo bảng tiêu chí (FR-52); điểm vẫn chỉ do code chấm. Mặc định rỗng để đọc được dữ liệu cũ. */
  issues: z.array(CriticIssue).default([]),
  ticketsOpened: z.number().int().nonnegative(),
});
export type QualityReview = z.infer<typeof QualityReview>;

/** spec/critic.json: lỗ hổng Agent Phản biện (AI, tick thêm) tìm theo bảng tiêu chí; chỉ critical mới gửi phiếu. */
export const CriticReview = z.object({ issues: z.array(CriticIssue), ticketsOpened: z.number().int().nonnegative() });
export type CriticReview = z.infer<typeof CriticReview>;

/* ------------------------------------------------------------ Agent Kiến trúc (FR-63, ADR) */

export const ARCH_PATTERNS = ['mvc-layered', 'modular-monolith', 'modular-monolith-scale', 'split-admin', 'event-driven', 'state-machine'] as const;
export const ARCH_LABEL: Record<(typeof ARCH_PATTERNS)[number], string> = {
  'mvc-layered': 'MVC phân lớp',
  'modular-monolith': 'Modular monolith',
  'modular-monolith-scale': 'Modular monolith sẵn sàng mở rộng ngang',
  'split-admin': 'Tách khu khách và khu quản trị',
  'event-driven': 'Hướng sự kiện trong ứng dụng',
  'state-machine': 'Máy trạng thái',
};

export const ArchitectureDoc = z.object({
  pattern: z.enum(ARCH_PATTERNS),
  /** Điểm từng mẫu (code chấm), cao nhất là mẫu được chọn. */
  scores: z.array(z.object({ pattern: z.enum(ARCH_PATTERNS), score: z.number(), reasons: z.array(z.string()) })),
  modules: z
    .array(z.object({ id: ModuleId, name: Text, requirements: z.array(ReqId), entities: z.array(EntCode), dependsOn: z.array(ModuleId) }))
    .min(1),
  contractHash: z.string().min(8),
  adr: Text,
  /** Chừa chỗ cho chức năng lộ trình (FR-49): module sẽ chứa nó. Mặc định rỗng để đọc được dữ liệu cũ. */
  roadmap: z.array(z.object({ name: Text, modules: z.array(ModuleId), plan: Text })).default([]),
});
export type ArchitectureDoc = z.infer<typeof ArchitectureDoc>;

/* ------------------------------------------------------------ Agent Phản biện: sức chịu kiến trúc (FR-55) */

/** fits: vừa module có sẵn; extend: thêm module/bảng mới, không đụng phần có sẵn; core-change: phải sửa phần lõi. */
export const STRESS_VERDICTS = ['fits', 'extend', 'core-change'] as const;
export const STRESS_LABEL: Record<(typeof STRESS_VERDICTS)[number], string> = {
  fits: 'Vừa kiến trúc',
  extend: 'Mở rộng, không sửa lõi',
  'core-change': 'Phải sửa phần lõi',
};

export const StressItem = z.object({
  /** Tên chức năng lộ trình, đúng như trong đề xuất. */
  name: Text,
  verdict: z.enum(STRESS_VERDICTS),
  modules: z.array(ModuleId).default([]),
  /** Chỗ lõi phải sửa (khi core-change): ai sở hữu và sửa gì. */
  coreChanges: z.array(z.object({ owner: z.enum(['domain', 'architecture']), target: z.string().min(1), change: Text })).default([]),
  note: z.string().default(''),
});

/** Đầu ra lượt AI thử xếp lộ trình vào kiến trúc. */
export const ArchStressAi = z.object({ items: z.array(StressItem) });
export type ArchStressAi = z.infer<typeof ArchStressAi>;

/** design/arch-review.json: kết quả kiểm sức chịu kiến trúc trước G2. */
export const ArchReview = z.object({
  items: z.array(StressItem),
  ticketsOpened: z.number().int().nonnegative(),
});
export type ArchReview = z.infer<typeof ArchReview>;

/* ------------------------------------------------------------ Dựng khung (G3) */

/** design/scaffold.json: kết quả sinh khung vào thư mục dự án. */
/** Kết quả cài skill vào khung (trong báo cáo dựng khung). */
export const SkillInstall = z.object({ id: z.string(), ok: z.boolean(), files: z.number().int().nonnegative(), hash: z.string(), problem: z.string().nullable().default(null) });
export type SkillInstall = z.infer<typeof SkillInstall>;

export const ScaffoldReport = z.object({
  slug: z.string(),
  files: z.number().int().nonnegative(),
  counts: z.object({ requirements: z.number().int(), entities: z.number().int(), endpoints: z.number().int(), pages: z.number().int(), modules: z.number().int() }),
  validator: z.object({ errors: z.number().int().nonnegative(), warnings: z.number().int().nonnegative(), issues: z.array(z.string()) }),
  /** Thư mục con của dự án chứa khung (tương đối). */
  outDir: z.string(),
  /** sha256 nội dung mọi file khung sinh ra (tất định): khung đổi thì G3 chạy lại, bản vá G3 khóa theo nó. Dự án cũ không có. */
  contentHash: z.string().optional(),
  /** Skill tìm trên skills.sh đã cài (hoặc bị bỏ, kèm lý do) vào `.claude/skills/` của khung. */
  skills: z.array(SkillInstall).optional(),
});
export type ScaffoldReport = z.infer<typeof ScaffoldReport>;

/* ------------------------------------------------------------ G3 chạy thật (UC-18) và Agent sửa khung (UC-24, FR-57) */

/** Sáu bước G3 chạy trên khung, theo thứ tự. */
export const G3_STEPS = ['install', 'lint', 'typecheck', 'build', 'test', 'health'] as const;
export type G3StepId = (typeof G3_STEPS)[number];
export const G3_STEP_LABEL: Record<G3StepId, string> = { install: 'Cài thư viện', lint: 'Lint', typecheck: 'Kiểm kiểu', build: 'Build', test: 'Unit test', health: 'Health (backend + PostgreSQL)' };
export const G3Step = z.object({ id: z.enum(G3_STEPS), ok: z.boolean(), ms: z.number().int().nonnegative(), tail: z.string() });
export type G3Step = z.infer<typeof G3Step>;
/** Một vòng sửa của Agent sửa khung: file đã sửa kèm nguồn (mẫu stack pack hay sinh từ thiết kế); bị hoàn tác thì có lý do. */
export const G3Fix = z.object({
  round: z.number().int().positive(),
  files: z.array(z.object({ path: z.string(), origin: z.enum(['template', 'design']) })),
  summary: z.string(),
  reverted: z.string().nullable(),
});
export type G3Fix = z.infer<typeof G3Fix>;
export const G3Report = z.object({
  status: z.enum(['passed', 'failed']),
  rounds: z.number().int().nonnegative(),
  steps: z.array(G3Step),
  fixes: z.array(G3Fix),
  /** Bản vá đã lưu từ lần trước được áp lại trước khi gọi AI. */
  patchesApplied: z.array(z.string()),
  designIssue: z.string().nullable(),
});
export type G3Report = z.infer<typeof G3Report>;

/* ------------------------------------------------------------ Build Agent (UC-19, FR-13, FR-20) */

/** input/build.json: người dùng bấm "Build đủ chức năng" (M4) hoặc bật "Xong khung thì build luôn" (M1). */
export const BuildRequest = z.object({
  mode: z.enum(['sequential', 'parallel']),
  workers: z.number().int().min(1).max(6),
  requestedAt: z.iso.datetime(),
  /** Người dùng xác nhận dựng lại khung khi đã build (ghi đè code đã build). */
  rescaffoldOk: z.boolean().default(false),
});
export type BuildRequest = z.infer<typeof BuildRequest>;

/** Cổng G4 sau mỗi phần build: lint, typecheck, build, test; tích hợp thêm health + docs/HDSD.md đủ mục. */
export const G4Report = z.object({ passed: z.boolean(), steps: z.array(G3Step), hdsdMissing: z.array(z.string()) });
export type G4Report = z.infer<typeof G4Report>;

/** Kết quả một phần build (nền tảng, một module, tích hợp): modules/<phần>/module.json. */
export const BuildPartResult = z.object({
  part: z.string().min(1),
  tasks: z.array(z.string()),
  commit: z.string().min(1),
  rounds: z.number().int().nonnegative(),
  g4: G4Report,
  mode: z.enum(['sequential', 'parallel']),
  branch: z.string().nullable(),
  /** File Agent sửa ngoài vùng sở hữu hoặc bị cấm, đã hoàn tác. */
  reverted: z.array(z.string()),
  assumptions: z.array(z.string()),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
  /** Phần token vào đọc từ cache (đã gồm trong tokensIn, giá khoảng 1/10). Mặc định 0 để đọc được dữ liệu cũ. */
  cacheReadTokens: z.number().int().nonnegative().default(0),
  /** Số phiên mới Agent tổng mở khi chuyển sang task kế trong phần nhiều task (nền tảng: T01 → T02 → T03). */
  freshSessions: z.number().int().nonnegative().default(0),
});
export type BuildPartResult = z.infer<typeof BuildPartResult>;

/** design/build-preflight.json: điều kiện trước khi build (FR-41). */
export const BuildPreflight = z.object({ ok: z.literal(true), gitInitialized: z.boolean(), freeDiskGb: z.number(), freeRamGb: z.number() });
export type BuildPreflight = z.infer<typeof BuildPreflight>;

/** modules/<phần>/progress.json: phần đang dở để chạy tiếp đúng phiên Claude Code. */
export const BuildProgress = z.object({
  sessionId: z.string().nullable(),
  base: z.string().min(1),
  round: z.number().int().nonnegative(),
  worktree: z.string().nullable(),
  branch: z.string().nullable(),
  stash: z.string().nullable(),
  /** Giả định worker báo (song song: ghi vào DECISIONS.md sau khi ghép, kể cả khi chạy tiếp thẳng vào bước ghép). */
  assumptions: z.array(z.string()).default([]),
  /** Task đang làm trong phần nhiều task (nền tảng T01–T03): mỗi task một phiên Claude Code, chạy tiếp đúng task. */
  step: z.number().int().nonnegative().default(0),
});
export type BuildProgress = z.infer<typeof BuildProgress>;

/** Kết quả phần build trong .aipso/: '_foundation', '_integration' hoặc mã module. */
export const buildPartPath = (part: string) => `modules/${part}/module.json`;

/** input/approvals.json: điểm duyệt ở chế độ "Có điểm duyệt" (FR-42). */
export const Approvals = z.object({
  design: z.object({ hash: z.string(), approvedAt: z.iso.datetime() }).optional(),
  /** Duyệt giao diện ở M11 (FR-69): mã băm của design/ui/ui.json. */
  ui: z.object({ hash: z.string(), approvedAt: z.iso.datetime() }).optional(),
});
export type Approvals = z.infer<typeof Approvals>;

/** Đường dẫn artifact trong .aipso/ (theo SRS mục 6.3). */
export const ARTIFACT_PATHS = {
  extracted: 'spec/extracted.json',
  proposal: 'spec/proposal.json',
  followups: 'spec/followups.json',
  followups3: 'spec/followups-3.json',
  coverage: 'spec/coverage.json',
  skills: 'spec/skills.json',
  spec: 'spec/spec.json',
  domain: 'spec/domain.json',
  acceptance: 'spec/acceptance.json',
  review: 'spec/review.json',
  criticReview: 'spec/critic.json',
  confirmed: 'spec/confirmed.json',
  architecture: 'design/architecture.json',
  archReview: 'design/arch-review.json',
  uiBrief: 'design/ui/brief.json',
  uiDirection: 'design/ui/directions.json',
  uiApproval: 'design/ui/approval.json',
  ui: 'design/ui/ui.json',
  uiFinal: 'design/ui/final.json',
  design: 'design/modules.json',
  designApproval: 'design/approval.json',
  scaffold: 'design/scaffold.json',
  g3: 'design/g3.json',
  buildPreflight: 'design/build-preflight.json',
  approvals: 'input/approvals.json',
} as const;

/* ------------------------------------------------------------ Tìm skill cho khung (find-skills, skills.sh) */

/** Một skill tìm được trên skills.sh: id dạng owner/repo@skill. */
export const SkillCandidate = z.object({
  id: z.string().regex(/^[\w.-]+\/[\w.-]+@[\w.-]+$/),
  repo: z.string(),
  skill: z.string(),
  installs: z.number().int().nonnegative(),
  url: z.string(),
  /** Ý người dùng nhập ở M1 mà skill này trả lời. */
  wish: z.string(),
  /** Nguồn trong danh sách tin cậy của Stack Pack. */
  trusted: z.boolean(),
  /** AIPSO đề xuất (tick sẵn ở M2, "Agent tự quyết" chỉ lấy skill này). */
  recommended: z.boolean(),
});
export type SkillCandidate = z.infer<typeof SkillCandidate>;

/** spec/skills.json: kết quả tìm skill theo ý người dùng; error khi không tìm được (mất mạng, chưa có Node). */
export const SkillCandidates = z.object({
  queries: z.array(z.object({ wish: z.string(), query: z.string() })),
  candidates: z.array(SkillCandidate),
  error: z.string().nullable().default(null),
});
export type SkillCandidates = z.infer<typeof SkillCandidates>;

/** Kết quả trích của một phần tài liệu: spec/extract/P01.json. */
export const extractPartPath = (partId: string) => `spec/extract/${partId}.json`;
/** Bản văn bản có vị trí của tài liệu gốc (UC-20 hậu điều kiện): input/sources/SRS.docx.md. */
export const sourceTextPath = (file: string) => `input/sources/${file}.md`;

/* ------------------------------------------------------------ Agent UX/UI: kết quả đo một trang mockup (FR-68) */

export const SHOT_WIDTHS = [390, 768, 1440] as const;

/** Kết quả chụp và đo một trang bằng trình duyệt có sẵn (inspect.mjs của taste + đo thêm của AIPSO). */
export const PageCheck = z.object({
  shots: z.array(z.object({ w: z.union([z.literal(390), z.literal(768), z.literal(1440)]), path: z.string().min(1) })),
  /** Mã phát hiện mức FAIL của inspect.mjs/lint.mjs, kèm mô tả ngắn: "button-fx: Buttons with shadow/glow." */
  fails: z.array(z.string()),
  warns: z.array(z.string()),
  /** Nút có data-primary nằm trong 900 px đầu ở 1440 px; null khi trang không gắn data-primary. */
  primaryAboveFold: z.boolean().nullable(),
  /** Lỗi console và console.assert sai khi mở trang. */
  consoleErrors: z.array(z.string()),
});
export type PageCheck = z.infer<typeof PageCheck>;

/* ------------------------------------------------------------ Agent UX/UI (FR-68, FR-69) */

const UI_STYLES = ['ban-hang', 'doanh-nghiep', 'am-cung', 'toi-gian'] as const;

/** design/ui/brief.json: phần giao diện cần, rút bằng code; đổi câu chữ requirement không đổi bản này (không vẽ lại). */
export const UiBrief = z.object({
  projectName: Text,
  systemType: Text,
  uiStyle: z.enum(UI_STYLES),
  roles: z.array(z.object({ code: RoleCode, name: Text, kind: z.enum(ROLE_KINDS) })).min(1),
  pages: z
    .array(
      z.object({
        id: ModuleId,
        name: Text,
        role: RoleCode,
        purpose: Text,
        requirements: z.array(ReqId).min(1),
        fields: z.array(z.string()).default([]),
        /** Route của trang trong thiết kế (FRONTEND.md); rỗng ở dữ liệu cũ. */
        route: z.string().default(''),
        /** Đặc tả trang rút từ thiết kế: khối, testid, thông báo, hành vi. Mockup vẽ đúng phần này (không thêm chức năng). */
        spec: z.string().default(''),
      }),
    )
    .min(1)
    .max(6),
  /** Mọi route của web (điều hướng trong mockup chỉ được trỏ tới các route này). */
  routes: z.array(z.object({ route: z.string(), name: z.string(), auth: z.string() })).default([]),
  /** Dữ liệu mẫu theo entity → trường → giá trị (từ mô hình nghiệp vụ, không AI). */
  sample: z.record(z.string(), z.record(z.string(), z.string())).default({}),
});
export type UiBrief = z.infer<typeof UiBrief>;

export const UiDirection = z.object({
  id: ModuleId,
  name: Text,
  /** Ý tưởng lấy từ chính sản phẩm (AI viết, một câu). */
  idea: Text,
  seed: z.number().int(),
  kind: z.enum(['app', 'page']),
  tokens: z.object({ colors: z.record(z.string(), z.string()), font: z.string(), radius: z.number(), gap: z.number() }),
});
export type UiDirection = z.infer<typeof UiDirection>;

export const UiPage = z.object({
  id: ModuleId,
  /** Tên trang hiện ở tab M11 (từ ui-brief). Mặc định rỗng để đọc được dữ liệu cũ. */
  name: z.string().default(''),
  direction: ModuleId,
  /** Đường dẫn trong .aipso/design/ui/. */
  html: z.string().min(1),
  check: PageCheck,
  rounds: z.number().int().nonnegative(),
  notes: z.string().default(''),
});
export type UiPage = z.infer<typeof UiPage>;

const directionsShape = {
  directions: z.array(UiDirection).min(1).max(3),
  recommended: ModuleId,
  /** Một câu lý do như khung trò chuyện ở M11. */
  reason: Text,
  pages: z.array(UiPage),
};
const recommendedIn = (d: { directions: { id: string }[]; recommended: string }) => d.directions.some((x) => x.id === d.recommended);

/** design/ui/directions.json: 3 hướng và trang đại diện mỗi hướng (việc ux-direction). */
export const UiDirections = z.object(directionsShape).refine(recommendedIn, { message: 'Hướng đề xuất phải là một trong các hướng', path: ['recommended'] });
export type UiDirections = z.infer<typeof UiDirections>;

/** design/ui/approval.json: hướng người dùng chọn (hoặc đề xuất khi "Tự dùng giao diện đề xuất"). */
export const UiApproval = z.object({ direction: ModuleId, by: z.enum(['user', 'auto']), requests: z.number().int().nonnegative() });
export type UiApproval = z.infer<typeof UiApproval>;

/** design/ui/ui.json: kết quả cuối của Agent UX/UI (việc ux-pages). */
export const UiDoc = z
  .object({ ...directionsShape, chosen: ModuleId.nullable() })
  .refine(recommendedIn, { message: 'Hướng đề xuất phải là một trong các hướng', path: ['recommended'] })
  .refine((d) => d.chosen === null || d.directions.some((x) => x.id === d.chosen), { message: 'Hướng đã chọn phải là một trong các hướng', path: ['chosen'] });
export type UiDoc = z.infer<typeof UiDoc>;
