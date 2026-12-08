import { z } from 'zod';

/** Mã yêu cầu R01..R99 hoặc SEC cho test bảo mật chung. */
export const RequirementId = z.string().regex(/^R\d{2}$/, 'Mã yêu cầu dạng R01');
export const TestScope = z.union([RequirementId, z.literal('SEC')]);

export const Priority = z.enum(['Must', 'Should', 'Could']);
/**
 * Quyền gọi endpoint: public, auth (đã đăng nhập) hoặc mã vai trò trong `roles` (nhiều vai trò nối bằng dấu phẩy: "BARISTA,MANAGER").
 * Mẫu cũ: STAFF = ADMIN hoặc STAFF (nhân viên vận hành); ADMIN = chỉ quản trị viên.
 */
const ROLE_LIST = '[A-Z][A-Z0-9_]*(,[A-Z][A-Z0-9_]*)*';
export const AuthLevel = z.string().regex(new RegExp(`^(public|auth|${ROLE_LIST})$`), 'Quyền: public, auth hoặc mã vai trò');
/** Như AuthLevel, thêm guest (chỉ khách chưa đăng nhập: trang đăng nhập, đăng ký). */
export const PageAuth = z.string().regex(new RegExp(`^(public|guest|auth|${ROLE_LIST})$`), 'Quyền trang: public, guest, auth hoặc mã vai trò');
/** Loại vai trò (khớp Mô hình nghiệp vụ): quyết định khu giao diện và tài khoản dùng thử. */
export const RoleKind = z.enum(['guest', 'customer', 'staff', 'admin']);
export const ROLE_KIND_LABEL: Record<z.infer<typeof RoleKind>, string> = { guest: 'chưa đăng nhập', customer: 'người dùng cuối', staff: 'nhân viên', admin: 'quản trị' };

/* ---------------------------------------------------------------- stack */
/** Thu hẹp phạm vi (25/11/2026, theo v9): một stack duy nhất React + NestJS + PostgreSQL + Docker. */
export const FrontendId = z.enum(['react']);
export const BackendId = z.enum(['nestjs']);
export const StylePreset = z.enum(['clean-commerce', 'corporate', 'friendly', 'minimal-dark']);

export const StackSelection = z.object({
  frontend: FrontendId,
  backend: BackendId,
  packId: z.string(),
  packVersion: z.string(),
  locked: z.boolean(),
});

/* ---------------------------------------------------------------- yêu cầu */
export const Requirement = z.object({
  id: RequirementId,
  title: z.string().min(2),
  priority: Priority,
  roles: z.array(z.string()).min(1),
  description: z.string().min(5),
  flow: z.array(z.string()).min(1),
  constraints: z.array(z.string()).default([]),
  edgeCases: z.array(z.object({ case: z.string(), result: z.string() })).default([]),
  acceptance: z.array(z.string()).min(1),
});

export const Role = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  name: z.string(),
  description: z.string(),
  kind: RoleKind.optional(),
});

export const Clarification = z.object({
  id: z.string(),
  question: z.string(),
  options: z.array(z.string()).min(2),
  default: z.string(),
  answer: z.string().optional(),
});

/* ---------------------------------------------------------------- dữ liệu */
export const FieldType = z.enum(['id', 'string', 'text', 'int', 'money', 'bool', 'datetime', 'enum', 'ref']);

export const EntityField = z.object({
  name: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  type: FieldType,
  max: z.number().int().positive().optional(),
  min: z.number().int().optional(),
  nullable: z.boolean().default(false),
  unique: z.boolean().default(false),
  index: z.boolean().default(false),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  enum: z.string().optional(),
  /** key: trường duy nhất của entity đích làm khóa ngoại (mã như SRS: ma_don); không có thì theo id. */
  ref: z.object({ entity: z.string(), onDelete: z.enum(['cascade', 'restrict', 'setNull']), key: z.string().regex(/^[a-z][a-zA-Z0-9]*$/).optional() }).optional(),
  pattern: z.string().optional(),
  note: z.string().optional(),
  /** Tên cột trong CSDL khi khác tên trường (từ điển dữ liệu của đề: ma_mon, gia_S). */
  column: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).optional(),
});

export const Entity = z.object({
  name: z.string().regex(/^[A-Z][A-Za-z0-9]*$/),
  table: z.string().regex(/^[a-z_]+$/),
  description: z.string().optional(),
  timestamps: z.boolean().default(true),
  fields: z.array(EntityField).min(1),
  uniques: z.array(z.array(z.string())).default([]),
});

export const EnumDef = z.object({
  name: z.string().regex(/^[A-Z][A-Za-z]*$/),
  values: z.array(z.string().regex(/^[A-Z_]+$/)).min(1),
  labels: z.record(z.string(), z.string()).default({}),
});

export const SeedAccount = z.object({
  email: z.string().email(),
  password: z.string(),
  fullName: z.string(),
  role: z.string(),
});

export const Seed = z.object({
  accounts: z.array(SeedAccount).min(1),
  records: z.array(z.object({ entity: z.string(), rows: z.array(z.record(z.string(), z.unknown())) })).default([]),
  rules: z.array(z.string()).default([]),
});

/* ---------------------------------------------------------------- module & API */
export const Module = z.object({
  id: z.string().regex(/^[a-z][a-z-]*$/),
  name: z.string(),
  responsibility: z.string(),
  requirements: z.array(TestScope).default([]),
  entities: z.array(z.string()).default([]),
  dependsOn: z.array(z.string()).default([]),
  /** Có endpoint công khai/HTTP hay chỉ dùng nội bộ */
  internal: z.boolean().default(false),
  transactions: z.array(z.string()).default([]),
});

export const ApiField = z.object({
  name: z.string(),
  type: z.string(),
  required: z.boolean().default(true),
  rule: z.string().optional(),
});

export const ApiError = z.object({
  status: z.number().int(),
  message: z.string(),
  field: z.string().optional(),
  when: z.string(),
});

export const Endpoint = z.object({
  id: z.string().regex(/^[a-z][a-zA-Z0-9-]*\.[a-zA-Z0-9-]+$/, 'id dạng module.action'),
  module: z.string(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().startsWith('/'),
  auth: AuthLevel,
  requirements: z.array(TestScope).min(1),
  summary: z.string(),
  query: z.array(ApiField).default([]),
  body: z.array(ApiField).default([]),
  status: z.number().int(),
  response: z.string(),
  paged: z.boolean().default(false),
  errors: z.array(ApiError).default([]),
  notes: z.array(z.string()).default([]),
});

export const ApiConventions = z.object({
  baseUrl: z.string(),
  errorFormat: z.string(),
  pagination: z.string(),
  objects: z.array(z.object({ name: z.string(), shape: z.string() })).default([]),
});

/* ---------------------------------------------------------------- giao diện */
export const TestIdDef = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  element: z.string(),
  note: z.string().optional(),
});

export const Page = z.object({
  route: z.string().startsWith('/').or(z.literal('*')),
  name: z.string(),
  auth: PageAuth,
  group: z.string(),
  requirements: z.array(TestScope).default([]),
  layout: z.enum(['shop', 'admin', 'auth', 'none']),
  description: z.string(),
  apis: z.array(z.string()).default([]),
  testids: z.array(TestIdDef).default([]),
  messages: z.array(z.object({ text: z.string(), when: z.string() })).default([]),
  behaviors: z.array(z.string()).default([]),
});

export const UiCommon = z.object({
  testids: z.array(TestIdDef),
  rules: z.array(z.string()).default([]),
  formats: z.array(z.string()).default([]),
});

/* ---------------------------------------------------------------- test DSL */
export const Actor = z.enum(['none', 'admin', 'staff', 'customer', 'customer2', 'new', 'invalid']);

const Json = z.unknown();

export const ApiExpect = z.object({
  status: z.number().int(),
  message: z.string().optional(),
  fieldError: z.object({ field: z.string(), message: z.string() }).optional(),
  /** đường dẫn dạng a.b.0.c → giá trị mong đợi */
  equals: z.record(z.string(), Json).default({}),
  truthy: z.array(z.string()).default([]),
  absentKeys: z.array(z.string()).default([]),
  length: z.record(z.string(), z.number().int()).default({}),
  sorted: z.object({ path: z.string(), field: z.string(), order: z.enum(['asc', 'desc']) }).optional(),
  every: z.object({ path: z.string(), field: z.string(), contains: z.string() }).optional(),
  /** CORS phải từ chối origin này (không echo lại, không dùng *). */
  corsRejected: z.string().optional(),
});

export const ApiStep = z.object({
  do: z.literal('request'),
  as: Actor.default('none'),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string(),
  body: Json.optional(),
  headers: z.record(z.string(), z.string()).default({}),
  save: z.record(z.string(), z.string()).default({}),
  expect: ApiExpect.optional(),
});

export const UiStep = z.discriminatedUnion('do', [
  z.object({ do: z.literal('login'), as: Actor }),
  z.object({ do: z.literal('goto'), path: z.string() }),
  z.object({ do: z.literal('fill'), testid: z.string(), value: z.string() }),
  z.object({ do: z.literal('click'), testid: z.string(), nth: z.number().int().optional() }),
  z.object({ do: z.literal('select'), testid: z.string(), value: z.string() }),
  z.object({ do: z.literal('press'), testid: z.string(), key: z.string() }),
  z.object({ do: z.literal('expectText'), testid: z.string(), text: z.string(), nth: z.number().int().optional() }),
  z.object({ do: z.literal('expectContains'), testid: z.string(), text: z.string() }),
  z.object({ do: z.literal('expectEveryContains'), testid: z.string(), text: z.string() }),
  z.object({ do: z.literal('expectCount'), testid: z.string(), count: z.number().int() }),
  z.object({ do: z.literal('expectVisible'), testid: z.string() }),
  z.object({ do: z.literal('expectHidden'), testid: z.string() }),
  z.object({ do: z.literal('expectDisabled'), testid: z.string() }),
  z.object({ do: z.literal('expectUrl'), path: z.string() }),
]);

export const TestStep = z.union([ApiStep, UiStep]);

export const AcceptanceTest = z.object({
  id: z.string().regex(/^AT-(R\d{2}|SEC)-\d{2}$/),
  scope: TestScope,
  level: z.enum(['api', 'e2e', 'security']),
  polarity: z.enum(['happy', 'negative']),
  title: z.string(),
  when: z.string(),
  then: z.string(),
  steps: z.array(TestStep).min(1),
});

/* ---------------------------------------------------------------- thiết kế */
/** Giao diện người dùng duyệt ở M11 (Agent UX/UI): thay token của preset trong DESIGN.md và index.css. */
export const DesignTheme = z.object({
  name: z.string().min(1),
  idea: z.string().default(''),
  /** Màu theo vai trò của Agent UX/UI: ground, surface, border, text, muted, accent, positive, negative, warning… */
  colors: z.record(z.string(), z.string().regex(/^#[0-9a-fA-F]{6}$/)),
  font: z.string().min(1),
  radius: z.number().int().min(0).max(32),
});

export const DesignSpec = z.object({
  preset: StylePreset,
  notes: z.array(z.string()).default([]),
  theme: DesignTheme.optional(),
});

/** Quy tắc nghiệp vụ của Mô hình nghiệp vụ (mã BR-xx), gắn requirement; không có ở gói CLI. */
export const BusinessRule = z.object({
  code: z.string().regex(/^BR-\d{2,}$/),
  statement: z.string().min(1),
  requirements: z.array(z.string()).default([]),
});

/* ---------------------------------------------------------------- auth contract cho test */
export const AuthContract = z.object({
  loginEndpoint: z.string(),
  registerEndpoint: z.string(),
  tokenField: z.string(),
  loginRoute: z.string(),
  loginTestids: z.object({ email: z.string(), password: z.string(), submit: z.string() }),
  registerBody: z.record(z.string(), z.string()),
  actors: z.object({
    admin: z.object({ email: z.string(), password: z.string() }),
    customer: z.object({ email: z.string(), password: z.string() }),
    customer2: z.object({ email: z.string(), password: z.string() }),
    /** Nhân viên (role STAFF) – chỉ khi dự án có vai trò nhân viên */
    staff: z.object({ email: z.string(), password: z.string() }).optional(),
  }),
});

/* ---------------------------------------------------------------- kiến trúc, cấu hình NFR, vòng đời (đội Agent extension) */
/** Mẫu kiến trúc Agent Kiến trúc chọn (FR-63) và ADR, để khung thể hiện đúng quyết định. */
export const ArchitectureChoice = z.object({
  pattern: z.string(),
  label: z.string(),
  reasons: z.array(z.string()).default([]),
  alternatives: z.array(z.object({ label: z.string(), score: z.number(), reasons: z.array(z.string()).default([]) })).default([]),
  adr: z.string(),
});

/** Giới hạn tần suất: path rỗng = mọi API; path dạng "/auth/register" (không gồm /api). */
export const RateLimitRule = z.object({ path: z.string().default(''), max: z.number().int().positive(), windowSec: z.number().int().positive(), nfr: z.string().optional() });

/** Cấu hình chạy của khung, ánh xạ từ yêu cầu phi chức năng có số đo (FR-48, SRS mục 2.4). */
export const RuntimeConfig = z.object({
  rateLimits: z.array(RateLimitRule).default([]),
  jwtAccessTtl: z.string().regex(/^\d+[smhd]$/).default('15m'),
  jwtRefreshTtl: z.string().regex(/^\d+[smhd]$/).default('7d'),
  pageSize: z.number().int().positive().default(20),
  pageSizeMax: z.number().int().positive().default(100),
  bcryptRounds: z.number().int().min(10).max(15).default(10),
  corsOrigins: z.array(z.string()).default([]),
  logLevel: z.enum(['error', 'warn', 'log', 'debug']).default('log'),
});

/** Dấu vết NFR → cấu hình: setting rỗng nghĩa là NFR không phải cấu hình khung (đo khi build, hạ tầng…), reason nói rõ. */
export const NfrTrace = z.object({ id: z.string(), statement: z.string(), metric: z.string(), setting: z.string().default(''), value: z.string().default(''), reason: z.string().default('') });

/** Vòng đời trạng thái (ST-) → enum + hàm kiểm tra chuyển hợp lệ trong khung. */
export const Lifecycle = z.object({
  code: z.string(),
  entity: z.string(),
  field: z.string(),
  enum: z.string(),
  module: z.string(),
  transitions: z.array(z.object({ from: z.string(), to: z.string(), by: z.string(), requirement: z.string() })).default([]),
});

/** Chức năng lộ trình (FR-49): chưa làm ở bản này, kiến trúc chừa chỗ (module sẽ chứa nó). */
export const RoadmapPlan = z.object({ name: z.string(), description: z.string().default(''), modules: z.array(z.string()).default([]), plan: z.string() });

/* ---------------------------------------------------------------- Blueprint */
export const Blueprint = z.object({
  schemaVersion: z.literal(1),
  project: z.object({
    name: z.string().min(2),
    slug: z.string().regex(/^[a-z0-9-]+$/),
    type: z.string(),
    language: z.literal('vi'),
    summary: z.string(),
    goal: z.string(),
    outOfScope: z.array(z.string()).default([]),
  }),
  stack: StackSelection,
  design: DesignSpec,
  clarifications: z.array(Clarification).default([]),
  roles: z.array(Role).min(1),
  requirements: z.array(Requirement).min(1),
  nonFunctional: z.array(z.string()).default([]),
  defaults: z.record(z.string(), z.string()).default({}),
  enums: z.array(EnumDef).default([]),
  entities: z.array(Entity).min(1),
  seed: Seed,
  modules: z.array(Module).min(1),
  api: ApiConventions,
  endpoints: z.array(Endpoint).min(1),
  ui: UiCommon,
  pages: z.array(Page).min(1),
  auth: AuthContract,
  /** Rỗng khi Test Agent đang tắt (TEST_AGENT_ENABLED=false) – gói không có test nghiệm thu. */
  tests: z.array(AcceptanceTest),
  /** Đội Agent extension: mẫu kiến trúc + ADR; không có thì khung dùng Modular Monolith mặc định của S1. */
  architecture: ArchitectureChoice.optional(),
  runtimeConfig: RuntimeConfig.default(RuntimeConfig.parse({})),
  nfrTrace: z.array(NfrTrace).default([]),
  lifecycles: z.array(Lifecycle).default([]),
  roadmap: z.array(RoadmapPlan).default([]),
  /** Đội Agent extension: quy tắc nghiệp vụ BR-xx (vắng ở gói CLI, giữ golden không đổi). */
  businessRules: z.array(BusinessRule).optional(),
});

export type Blueprint = z.infer<typeof Blueprint>;
export type BlueprintInput = z.input<typeof Blueprint>;
export type Requirement = z.infer<typeof Requirement>;
export type Entity = z.infer<typeof Entity>;
export type EntityField = z.infer<typeof EntityField>;
export type Endpoint = z.infer<typeof Endpoint>;
export type Page = z.infer<typeof Page>;
export type Module = z.infer<typeof Module>;
export type AcceptanceTest = z.infer<typeof AcceptanceTest>;
export type TestStep = z.infer<typeof TestStep>;
export type ApiStep = z.infer<typeof ApiStep>;
export type UiStep = z.infer<typeof UiStep>;
export type Clarification = z.infer<typeof Clarification>;
export type StackSelection = z.infer<typeof StackSelection>;
export type FrontendId = z.infer<typeof FrontendId>;
export type BackendId = z.infer<typeof BackendId>;
export type StylePreset = z.infer<typeof StylePreset>;
export type Role = z.infer<typeof Role>;
export type ArchitectureChoice = z.infer<typeof ArchitectureChoice>;
export type RuntimeConfig = z.infer<typeof RuntimeConfig>;
export type NfrTrace = z.infer<typeof NfrTrace>;
export type Lifecycle = z.infer<typeof Lifecycle>;
export type RoadmapPlan = z.input<typeof RoadmapPlan>;
export type DesignTheme = z.infer<typeof DesignTheme>;
export type BusinessRule = z.infer<typeof BusinessRule>;
