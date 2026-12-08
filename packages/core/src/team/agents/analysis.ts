import {
  Acceptance,
  ARTIFACT_PATHS,
  Confirmed,
  DomainModel,
  EXTRACT_FLAG_LABEL,
  Proposal,
  type Extracted,
  SpecDoc,
  type AgentChoice,
  type KnowledgeSystem,
  type Answers,
  type FeatureList,
  type TopicFile,
} from '@aipso/contracts';
import { sha256, stableJson } from '../../util';
import { AMBIGUOUS } from '../../validate';
import { llmTask } from '../llm-task';
import type { Source } from '../sources';
import { AwaitUserError, type TeamTask } from '../types';

/** Đầu vào người dùng của một lần chạy, extension đọc từ .aipso/input/ trước khi chạy. */
export interface TeamInput {
  projectId: string;
  topic: TopicFile;
  /** Tài liệu yêu cầu đã chuyển sang văn bản có vị trí (Word, PDF, Markdown); không đọc được thì có `problem`. */
  docs: Source[];
  /** Bộ chức năng người dùng sửa ở M2. */
  features: FeatureList | null;
  answers: Answers | null;
  runMode: 'auto' | 'review';
  /** Tên thư mục dự án (không gồm đường dẫn): trùng tên dự án thì khung ghi thẳng vào thư mục dự án. */
  dirName?: string;
  /** Hướng giao diện người dùng chọn ở M11 (input/ui-choice.json). */
  uiChoice?: string | null;
  /** Yêu cầu sửa giao diện bằng lời ở M11 (input/ui-requests.jsonl), là dữ liệu. */
  uiRequests?: string[];
  /** Agent tick thêm ở M1; không có thì bật cả ba. */
  agents?: AgentChoice;
  /** Bản chép loại hệ thống trong bộ tri thức lúc tạo dự án (.aipso/input/knowledge.json); dự án cũ không có. */
  knowledge?: KnowledgeSystem | null;
}

/** Phiên bản prompt các Agent phân tích (đổi prompt thì tăng). */
export const ANALYSIS_PROMPTS = {
  propose: 'spec-propose.v3',
  spec: 'spec-requirements.v3',
  domain: 'domain.v3',
  accept: 'acceptance.v3',
  /** Biến thể khi dự án có bộ tri thức đầy đủ (M10): thêm KB_RULES; dự án cũ giữ phiên bản cũ, không phải chạy lại. */
  proposeKb: 'spec-propose.v3+kb1',
  specKb: 'spec-requirements.v3+kb1',
} as const;

/** Bộ tri thức (M10): chức năng bắt buộc, vai trò, yêu cầu phi chức năng mặc định là nền để không bỏ sót. */
const KB_RULES = `KHI CÓ BỘ TRI THỨC (dữ liệu "boTriThuc" gồm chucNangBatBuoc, vaiTroThuongGap, phiChucNangMacDinh):
- features phải phủ MỌI chức năng trong chucNangBatBuoc hợp với đề tài (giữ tên gần nguyên văn); chức năng nào không hợp đề tài thì bỏ và hỏi lại trong questions.
- Vai trò lấy từ vaiTroThuongGap trước, chỉ thêm vai trò khác khi đề tài cần.
- nonFunctional bắt đầu từ phiChucNangMacDinh (giữ nguyên số đo), rồi mới bổ sung.`;

const COMMON = `Bạn là một Agent trong AIPSO, đội Agent phân tích yêu cầu phần mềm và dựng khung dự án web.
- Stack cố định: React, NestJS, Prisma, PostgreSQL, Docker. Không đề xuất hay hỏi về công nghệ.
- Viết tiếng Việt, ngắn gọn, cụ thể. Mã kỹ thuật (module, tên trường) bằng tiếng Anh.
- Không dùng từ mơ hồ (nhanh, dễ dùng, thân thiện, phù hợp, hợp lý, tối ưu, hiệu quả, linh hoạt, đẹp, đơn giản, một số, khoảng, v.v., nếu cần): thay bằng số đo hoặc hành vi kiểm chứng được.
- Tuyệt đối không viết các chữ "tùy chọn", "nếu cần", "TBD", "TODO", "v.v." ở bất kỳ đâu, kể cả câu hỏi và đáp án (Validator chặn): phần chọn thêm thì viết "lựa chọn thêm" hoặc nêu cụ thể.`;

/**
 * Tài liệu yêu cầu (SRS) là nguồn chuẩn: các Agent chỉ được bổ sung theo hướng lấp chỗ trống, không trái tài liệu.
 * Chạy thật 05/12 (SRS Cà Phê Mộc): câu hỏi đưa ra "size ngừng bán", Mô hình nghiệp vụ thêm "khách có tài khoản"
 * trái tài liệu, Phản biện bắt mâu thuẫn mãi, đội Agent sửa 6 vòng.
 */
const DOC_RULES = `KHI CÓ TÀI LIỆU YÊU CẦU (dữ liệu "taiLieu", mỗi mục có nguồn): tài liệu là nguồn chuẩn, thứ tự ưu tiên: tài liệu > câu trả lời định hướng > mặc định tự chọn.
- Giữ nguyên mọi con số, giới hạn, thông báo nguyên văn, vai trò, đường dẫn, trạng thái, quy tắc, trường dữ liệu và phạm vi của tài liệu.
- Không thêm vai trò, thực thể, trường, trạng thái, chức năng, trường hợp lỗi hay ràng buộc mà tài liệu không nói, trừ khi thiếu thì không code được; khi đó thêm mặc định nhỏ nhất, ghi "Mặc định: …", không trái câu nào của tài liệu.
- Phần tài liệu ghi là không bao gồm hoặc giai đoạn sau thì không đưa vào phạm vi.
- Câu trả lời định hướng chỉ lấp chỗ tài liệu bỏ trống; câu trả lời nào trái tài liệu thì theo tài liệu.`;

/**
 * Chuỗi nào chứa chữ Validator bộ khung cấm (tùy chọn, nếu cần, TBD, TODO, v.v.), kèm đường dẫn trong dữ liệu.
 * Dùng làm cổng ngay sau Agent viết ra, để sửa tại nguồn thay vì trượt ở G3.
 */
export function bannedIn(data: unknown, path = ''): string[] {
  if (typeof data === 'string') return AMBIGUOUS.test(data) ? [`${path}: "${data.slice(0, 80)}"`] : [];
  if (Array.isArray(data)) return data.flatMap((v, i) => bannedIn(v, path ? `${path}.${i}` : String(i)));
  if (data && typeof data === 'object') return Object.entries(data).flatMap(([k, v]) => bannedIn(v, path ? `${path}.${k}` : k));
  return [];
}
const bannedGate = (d: unknown) => bannedIn(d).slice(0, 20).map((x) => `Chữ bị cấm (tùy chọn, nếu cần, TBD, TODO, v.v.) ở ${x}: viết lại cụ thể`);

/** Đầu vào "Từ tài liệu yêu cầu": Spec Agent đọc yêu cầu Agent Trích xuất đã trích (có dẫn nguồn), không đọc toàn văn. */
export const fromDocs = (input: TeamInput) => input.topic.source.kind === 'docs';

/** Yêu cầu đã trích, dạng gọn để đưa vào prompt (mã X, nguồn "file vị trí", cờ mơ hồ/mâu thuẫn). */
export function extractedData(x: Extracted) {
  return {
    yeuCau: x.items.map((i) => ({
      ma: i.id,
      vaiTro: i.role,
      viec: i.action,
      ...(i.data.length ? { duLieu: i.data } : {}),
      ...(i.constraints.length ? { rangBuoc: i.constraints } : {}),
      nguon: `${i.source.file} ${i.source.loc}`,
      ...(i.flags.length ? { danhDau: i.flags.map((f) => EXTRACT_FLAG_LABEL[f]), ghiChu: i.note } : {}),
    })),
    ...(x.conflicts.length ? { mauThuan: x.conflicts } : {}),
  };
}

/** Phần đề tài mà Agent đọc (L-01: khai userInput để sửa đề tài thì chạy lại). */
export const topicKey = (t: TeamInput['topic']) => ({ name: t.name, description: t.description, source: t.source });

/** Bộ tri thức đầy đủ của dự án (chỉ khi bắt đầu từ bộ tri thức và có bản chép). */
const kbOf = (input: TeamInput) => (input.topic.source.kind === 'knowledge' ? (input.knowledge ?? null) : null);
const kbData = (k: KnowledgeSystem) => ({ ten: k.name, chucNangBatBuoc: k.features, vaiTroThuongGap: k.roles.map((r) => `${r.name}: ${r.does}`), phiChucNangMacDinh: k.nfr.map((n) => `${n.label}: ${n.value}`) });
/** userInput của Agent đọc đề tài: thêm bộ tri thức khi có (sửa bộ tri thức đã chép thì chạy lại). */
const topicInput = (input: TeamInput) => {
  const k = kbOf(input);
  return k ? { ...topicKey(input.topic), boTriThuc: k } : topicKey(input.topic);
};

const topicData = (input: TeamInput, inputs: Record<string, unknown> = {}) => {
  const k = kbOf(input);
  return {
    deTai: { ten: input.topic.name, moTa: input.topic.description },
    nguon: input.topic.source.kind === 'knowledge' ? { boTriThuc: k ? kbData(k) : input.topic.source.system } : { taiLieu: extractedData(inputs.extracted as Extracted) },
  };
};

/** Spec Agent, lượt 1: đề xuất bộ chức năng, lộ trình và câu hỏi định hướng (FR-02, FR-04, FR-46, FR-49). */
export function proposeTask(input: TeamInput): TeamTask<Proposal> {
  return llmTask({
    id: 'propose',
    agent: 'spec',
    step: 'analyze',
    userInput: topicInput(input),
    inputs: fromDocs(input) ? ['extracted'] : [],
    output: { kind: 'proposal', path: ARTIFACT_PATHS.proposal, schema: Proposal },
    gate: bannedGate,
    promptVersion: kbOf(input) ? ANALYSIS_PROMPTS.proposeKb : ANALYSIS_PROMPTS.propose,
    maxTokens: 16_000,
    pick: (i) => topicData(input, i),
    system: `${COMMON}

VAI TRÒ: Spec Agent, lượt đề xuất.
NHIỆM VỤ: từ đề tài và nguồn (tài liệu yêu cầu hoặc loại hệ thống trong bộ tri thức), đề xuất:
- slug (kebab-case không dấu), systemType (loại hệ thống), summary (1 câu), goal (mục tiêu đo được).
- features: bộ chức năng chính, mã F01, F02… liên tục. Mỗi chức năng: name (động từ + đối tượng), description 1 câu, module (kebab-case theo nhóm nghiệp vụ: auth, catalog, orders…), priority Must/Should/Could. Không giới hạn số chức năng nhưng không thêm chức năng ngoài phạm vi đề tài.
  - Có tài liệu: mỗi yêu cầu chức năng của tài liệu (FR-01, FR-02…) là ĐÚNG MỘT chức năng, name theo tên trong tài liệu, description bắt đầu bằng mã trong tài liệu, ví dụ "(FR-01) Khách …". Không tách các bước của một yêu cầu thành nhiều chức năng (các bước thành requirement ở lượt sau). Đăng nhập chỉ có khi tài liệu nói; tài khoản do quán cấp thì không có đăng ký.
  - Không có tài liệu: web có tài khoản thì luôn có chức năng đăng ký và đăng nhập ở module auth.
- roadmap: 3–8 chức năng giai đoạn sau, dependsOn là mã F liên quan. Có tài liệu thì lấy đúng phần giai đoạn sau của tài liệu (có thể ít hơn 3).
- questions: tối đa 6 câu hỏi định hướng mà không hỏi thì người làm phải đoán. Mã Q1, Q2…; mỗi câu 2–4 options; suggested là một trong options; why nêu thông tin còn thiếu.
  - Có tài liệu: chỉ hỏi chỗ tài liệu thật sự bỏ trống; không hỏi điều tài liệu đã quyết. why trích nguồn tài liệu (file, vị trí) và nói phần còn thiếu. MỌI option phải đúng với mọi câu của tài liệu: giữ con số, vai trò, trường dữ liệu, phạm vi; các option chỉ khác nhau ở chi tiết còn bỏ trống. Không có option nào thêm vai trò, thực thể, trạng thái, chức năng hay hành vi ngoài tài liệu (ví dụ tài liệu chỉ có món đang bán thì không hỏi về size ngừng bán). Tài liệu đủ rõ thì hỏi ít câu hoặc không hỏi.
  - Không có tài liệu: hỏi vai trò, quy mô, điểm khác biệt, ràng buộc, dữ liệu chính, thanh toán; đề tài đã đủ rõ thì hỏi ít câu hơn.

${DOC_RULES}${kbOf(input) ? `

${KB_RULES}` : ''}`,
  });
}

/**
 * Chốt bộ chức năng và câu trả lời (M2, khóa stack FR-06). "Agent tự quyết": dùng đề xuất và đáp án đề xuất.
 * "Có điểm duyệt": chờ người dùng xác nhận ở M2; đề xuất đổi thì phải xác nhận lại.
 */
export function confirmTask(input: TeamInput): TeamTask<Confirmed> {
  return {
    id: 'confirm',
    agent: 'orchestrator',
    step: 'analyze',
    // M2: câu trả lời, bộ chức năng, cách chạy (L-01).
    userInput: { runMode: input.runMode, answers: input.answers, features: input.features },
    inputs: ['proposal'],
    output: { kind: 'confirmed', path: ARTIFACT_PATHS.confirmed, schema: Confirmed },
    run: async (ctx) => {
      const p = ctx.inputs.proposal as Proposal;
      const hash = sha256(stableJson(p));
      const mine = input.answers && input.answers.proposalHash === hash && input.answers.stackLocked ? input.answers : null;
      if (!mine && input.runMode === 'review') {
        throw new AwaitUserError('M2', 'Spec Agent đã đề xuất bộ chức năng. Xem lại, trả lời câu hỏi và khóa stack ở màn "Chức năng & hỏi lại" để chạy tiếp.');
      }
      return {
        features: mine && input.features?.features.length ? input.features.features : p.features,
        answers: p.questions.map((q) => ({ id: q.id, question: q.question, options: q.options, suggested: q.suggested, answer: mine?.answers[q.id] ?? q.suggested })),
        stackLocked: true,
        by: mine ? 'user' : 'auto',
      };
    },
  };
}

/** Spec Agent, lượt 2: requirements và yêu cầu phi chức năng (FR-03, FR-48). */
export function specTask(input: TeamInput): TeamTask<SpecDoc> {
  return llmTask({
    id: 'spec',
    agent: 'spec',
    step: 'analyze',
    userInput: topicInput(input),
    inputs: ['proposal', 'confirmed', ...(fromDocs(input) ? ['extracted'] : [])],
    output: { kind: 'spec', path: ARTIFACT_PATHS.spec, schema: SpecDoc },
    gate: bannedGate,
    promptVersion: kbOf(input) ? ANALYSIS_PROMPTS.specKb : ANALYSIS_PROMPTS.spec,
    maxTokens: 48_000,
    pick: (i) => {
      const p = i.proposal as Proposal;
      const c = i.confirmed as Confirmed;
      return { ...topicData(input, i), loaiHeThong: p.systemType, mucTieu: p.goal, chucNang: c.features, traLoi: c.answers.map((a) => ({ hoi: a.question, dap: a.answer })), loTrinh: p.roadmap };
    },
    system: `${COMMON}

VAI TRÒ: Spec Agent, lượt viết requirements (theo ISO/IEC/IEEE 29148).
NHIỆM VỤ: viết requirements cho MỌI chức năng đã chốt, dùng câu trả lời làm rõ.
- id R01, R02… liên tục; featureId là mã F của chức năng; chức năng nào cũng có ít nhất một requirement.
- Mỗi requirement chỉ một hành vi (tên không chứa "và", "hoặc", dấu phẩy).
- roles: mã vai trò ROLE-… viết HOA (ROLE-GUEST cho người chưa đăng nhập, ROLE-CUSTOMER, ROLE-STAFF, ROLE-ADMIN hoặc vai trò nghiệp vụ khác). Dùng thống nhất một mã cho một vai trò.
- story: "Là <vai trò>, tôi muốn <việc> để <lợi ích>".
- preconditions, flow (các bước người dùng làm), result (kết quả quan sát được), errors (mọi trường hợp lỗi kèm thông báo NGUYÊN VĂN tiếng Việt), constraints (độ dài, định dạng, giới hạn bằng số).
- fe, be, db: phần việc giao diện, API, dữ liệu, mỗi phần một câu.
- Chỗ mơ hồ tự chọn mặc định hợp lý và ghi vào constraints dạng "Mặc định: …".
- nonFunctional: 4–8 yêu cầu có số đo (security, performance, scale, availability, usability), mã NFR-01…; có tài liệu thì giữ nguyên NFR của tài liệu (số đo, mã) rồi mới bổ sung.
- Có tài liệu: requirement bám luồng chính, trường hợp lỗi, ràng buộc của tài liệu; errors dùng đúng thông báo nguyên văn của tài liệu; không viết requirement cho hành vi tài liệu không có. Khách không cần tài khoản thì dùng ROLE-GUEST, không tạo vai trò khách có tài khoản.

${DOC_RULES}${kbOf(input) ? `

${KB_RULES}` : ''}`,
  });
}

/** Agent Mô hình nghiệp vụ (FR-47). */
export function domainTask(input?: TeamInput): TeamTask<DomainModel> {
  const docs = !!input && fromDocs(input);
  return llmTask({
    id: 'domain',
    agent: 'domain',
    step: 'analyze',
    ...(input ? { userInput: topicKey(input.topic) } : {}),
    inputs: ['confirmed', 'spec', ...(docs ? ['extracted'] : [])],
    output: { kind: 'domain', path: ARTIFACT_PATHS.domain, schema: DomainModel },
    gate: bannedGate,
    promptVersion: ANALYSIS_PROMPTS.domain,
    maxTokens: 32_000,
    pick: (i) => ({
      chucNang: (i.confirmed as Confirmed).features,
      requirements: (i.spec as SpecDoc).requirements,
      ...(docs ? { taiLieu: extractedData(i.extracted as Extracted) } : {}),
    }),
    system: `${COMMON}

VAI TRÒ: Agent Mô hình nghiệp vụ.
NHIỆM VỤ: từ requirements, lập mô hình nghiệp vụ có mã chuẩn.
- roles: MỌI mã ROLE- xuất hiện trong requirements; kind: guest (chưa đăng nhập), customer (người dùng cuối có tài khoản), staff (nhân viên vận hành), admin (quản trị hệ thống).
- entities: mã ENT-… viết HOA (ENT-ORDER, ENT-ORDER_ITEM); module là module của chức năng sở hữu dữ liệu; fields camelCase, không liệt kê id và thời điểm tạo/sửa; type ∈ text|longtext|int|money|bool|datetime|enum|ref; rule ghi độ dài, định dạng, các giá trị enum, hoặc mã ENT- được tham chiếu (với ref).
- permissions: với MỖI requirement, liệt kê các vai trò được phép (role, requirement).
- rules: quy tắc nghiệp vụ mã BR-01… có số cụ thể, gắn requirement liên quan.
- states: vòng đời trạng thái (mã ST-…) cho entity có trạng thái; trạng thái đầu tiên là trạng thái khởi tạo, mọi trạng thái khác phải có ít nhất một chuyển vào; transitions ghi vai trò (by) và requirement.
- Có tài liệu: entity và trường theo đúng bảng dữ liệu của tài liệu (tên trường camelCase tiếng Anh, giữ kiểu, độ dài, ràng buộc); vai trò đúng các vai trò tài liệu nêu; quy tắc giữ số và ý của quy tắc trong tài liệu; trạng thái đúng danh sách của tài liệu. Không thêm trường, trạng thái, vai trò tài liệu không có trừ khi requirement cần để code được.

${DOC_RULES}`,
  });
}

/** Agent Tiêu chí chấp nhận (FR-50). */
export function acceptTask(): TeamTask<Acceptance> {
  return llmTask({
    id: 'accept',
    agent: 'accept',
    step: 'analyze',
    inputs: ['spec', 'domain'],
    output: { kind: 'acceptance', path: ARTIFACT_PATHS.acceptance, schema: Acceptance },
    gate: bannedGate,
    promptVersion: ANALYSIS_PROMPTS.accept,
    maxTokens: 48_000,
    pick: (i) => ({ requirements: (i.spec as SpecDoc).requirements, vaiTro: (i.domain as DomainModel).roles, quyTac: (i.domain as DomainModel).rules }),
    system: `${COMMON}

VAI TRÒ: Agent Tiêu chí chấp nhận.
NHIỆM VỤ: viết kịch bản Given/When/Then đủ trường hợp.
- MỖI requirement có ít nhất: 1 kịch bản happy (luồng thuận), 1 kịch bản error cho mỗi lỗi trong errors (Then chứa đúng thông báo nguyên văn), 1 kịch bản edge (giá trị biên theo constraints).
- id dạng AC-R01-1, AC-R01-2…; given/when/then cụ thể, có dữ liệu mẫu (email, số lượng, giá).
- Dữ liệu mẫu (mã, số điện thoại, giờ, số tiền) đúng định dạng ghi trong constraints của requirement và rule của entity; không tự đặt định dạng khác.
- Không viết kịch bản cho hành vi requirement không có.
- flows: mỗi vai trò một luồng màn hình dạng khung chữ (trang → thao tác → trang).`,
  });
}
