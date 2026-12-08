import {
  ARCH_LABEL,
  ARTIFACT_PATHS,
  ScaffoldReport,
  type Acceptance,
  type Approvals,
  type ArchReview,
  type CriticReview,
  type ArchitectureDoc,
  type Confirmed,
  type DomainModel,
  type Proposal,
  type QualityReview,
  type SpecDoc,
  type SkillCandidates,
} from '@aipso/contracts';
import { assembleBlueprint, findCombo, DataDesign, InterfaceDesign, RequirementAnalysis, type ArchitectureChoice, type Blueprint } from '@aipso/blueprint';
import type { LlmProvider, StructuredDeps } from '@aipso/llm';
import { z } from 'zod';
import { interfaceAgent, PROMPT_VERSIONS } from '../../agents';
import { generatePackage } from '../../generate';
import { loadComposedPack } from '../../packs';
import { sha256, stableJson } from '../../util';
import { validateBlueprint } from '../../validate';
import { AwaitUserError, type AgentContext, type TeamTask } from '../types';
import { bannedIn, topicKey, type TeamInput } from './analysis';
import { chosenSkills, fetchSkills, mergeSkillSection } from './skills';
import type { SkillSource } from '../runtime/skills';
import { answerMap, folderName, projectInput, toAnalysis } from './convert';
import { actorsFrom, dataMatchesDomain, domainToData } from './data';
import { mapNfr } from './nfr';
import { renderScaffoldReport } from './report';

/** Thiết kế module: phần dữ liệu và giao diện của bộ khung, kèm kết quả phân tích đã chuyển dạng. */
export const DesignBundle = z.object({ analysis: RequirementAnalysis, data: DataDesign, iface: InterfaceDesign });
export type DesignBundle = z.infer<typeof DesignBundle>;

export const DesignApproval = z.object({ by: z.enum(['auto', 'user']), designHash: z.string() });

/** Ghi khung vào thư mục dự án; extension cài đặt (không ghi đè file người dùng). */
export interface ScaffoldWriter {
  write(files: Map<string, string>): Promise<{ written: number; skipped: string[] }>;
}

/** Bộ khung S1 (stack cố định). */
const PACK_ID = findCombo('react', 'nestjs').packId;

const WEB_PROMPT: Record<string, string> = { 'interface-api': PROMPT_VERSIONS.interfaceApi, 'interface-ui': PROMPT_VERSIONS.interfaceUi };

/** Cho Agent thiết kế của bộ khung gọi AI qua cầu nối của Agent tổng (cache, model theo Settings, đếm token). */
function viaTeam(ctx: AgentContext): StructuredDeps {
  const provider: LlmProvider = {
    name: 'claude-code',
    model: 'aipso-team',
    complete: async (req) => {
      const key = req.mockKey ?? 'design';
      const res = await ctx.call({ promptVersion: `team-${WEB_PROMPT[key] ?? key}`, system: req.system, user: req.user, maxTokens: req.maxTokens });
      return { text: res.text, inputTokens: res.tokensIn, outputTokens: res.tokensOut };
    },
  };
  return { provider };
}

type DesignInputs = { proposal: Proposal; confirmed: Confirmed; spec: SpecDoc; domain: DomainModel; acceptance: Acceptance; architecture: ArchitectureDoc };

/** Không bật Agent Tiêu chí chấp nhận: không có kịch bản, không có luồng màn hình. */
export const NO_ACCEPTANCE: Acceptance = { scenarios: [], flows: [] };
/** Đầu vào thiết kế với phần của Agent tick thêm có thể vắng. */
const designInputs = (raw: Record<string, unknown>): DesignInputs => ({ ...(raw as DesignInputs), acceptance: (raw.acceptance as Acceptance | undefined) ?? NO_ACCEPTANCE });

/** Quyết định của Agent Kiến trúc dạng bộ sinh khung dùng: mẫu, lý do, các phương án đã xét, ADR. */
export function architectureChoice(a: ArchitectureDoc): ArchitectureChoice {
  const ranked = [...a.scores].sort((x, y) => y.score - x.score);
  const chosen = a.scores.find((s) => s.pattern === a.pattern)!;
  return {
    pattern: a.pattern,
    label: ARCH_LABEL[a.pattern],
    reasons: chosen.reasons,
    alternatives: ranked.filter((s) => s.pattern !== a.pattern && s.score > 0).slice(0, 2).map((s) => ({ label: ARCH_LABEL[s.pattern], score: s.score, reasons: s.reasons })),
    adr: a.adr,
  };
}

function blueprintOf(input: TeamInput, i: DesignInputs, d: DesignBundle, packVersion: string): Blueprint {
  const { config, trace } = mapNfr(i.spec.nonFunctional);
  const { lifecycles } = domainToData(i.domain);
  return assembleBlueprint({
    input: projectInput(input.topic, i.confirmed),
    analysis: d.analysis,
    answers: answerMap(i.confirmed),
    data: d.data,
    iface: d.iface,
    tests: { tests: [] },
    packVersion,
    extra: {
      architecture: architectureChoice(i.architecture),
      runtimeConfig: config,
      nfrTrace: trace,
      lifecycles,
      // Lộ trình (FR-49): Agent Kiến trúc đã chừa chỗ; mô tả lấy từ đề xuất của Spec Agent.
      roadmap: i.architecture.roadmap.map((r) => ({ ...r, description: i.proposal.roadmap.find((x) => x.name === r.name)?.description ?? '' })),
      // Quy tắc nghiệp vụ BR-xx vào REQUIREMENTS.md: Build Agent đọc đúng quy tắc của requirement mình làm.
      ...(i.domain.rules.length ? { businessRules: i.domain.rules } : {}),
    },
  });
}

/**
 * Agent thiết kế module (Design Module): API, trang theo kiến trúc đã chọn. Dữ liệu lấy đúng Mô hình nghiệp vụ
 * (spec/domain.json), không thiết kế lại. Cổng G2: Validator Blueprint 0 lỗi + dữ liệu khớp Mô hình nghiệp vụ.
 */
export function designTask(input: TeamInput, packsDir?: string): TeamTask<DesignBundle> {
  return {
    id: 'design',
    agent: 'design',
    step: 'design',
    userInput: { ...topicKey(input.topic), uiStyle: input.topic.uiStyle },
    version: [PROMPT_VERSIONS.interfaceApi, PROMPT_VERSIONS.interfaceUi].join('+'),
    inputs: ['proposal', 'confirmed', 'spec', 'domain', 'architecture'],
    optionalInputs: ['acceptance', 'archReview'],
    output: { kind: 'design', path: ARTIFACT_PATHS.design, schema: DesignBundle },
    gateId: 'G2',
    // Chặn cache design cũ nếu có bảng bị trùng tên trường hoặc cột (vd. lỗi passwordHash trùng trước đây).
    stillValid: async (d) => !d.data.entities.some((e) => new Set(e.fields.map((f) => f.name)).size !== e.fields.length || new Set(e.fields.map((f) => f.column ?? f.name)).size !== e.fields.length),
    gate: (d, inputs) => {
      const i = designInputs(inputs);
      const pack = loadComposedPack(PACK_ID, packsDir);
      const issues = validateBlueprint(blueprintOf(input, i, d, pack.version));
      const mismatch = dataMatchesDomain(i.domain, d.data).map((x) => `[khớp-mô-hình] ${x}`);
      // Chữ Validator gói cấm (vào FRONTEND.md, API.md, DATABASE.md): bắt ngay ở G2 để Thiết kế viết lại.
      const banned = bannedIn({ data: d.data, iface: d.iface }).slice(0, 20).map((x) => `Chữ bị cấm (tùy chọn, nếu cần, TBD, TODO, v.v.) ở ${x}: viết lại cụ thể`);
      return [...mismatch, ...issues.filter((x) => x.severity === 'error').slice(0, 30).map((x) => `[${x.check}] ${x.message}`), ...banned];
    },
    run: async (ctx) => {
      const i = designInputs(ctx.inputs);
      const pack = loadComposedPack(PACK_ID, packsDir);
      const analysis = toAnalysis(i.proposal, i.confirmed, i.spec, i.domain, i.acceptance, i.architecture);
      const { data } = domainToData(i.domain);
      // Entity User thêm cho đăng nhập (Mô hình nghiệp vụ chưa có) thuộc module auth. Đề đã có entity tài khoản
      // (vd. "Tài khoản quản trị") thì dùng entity đó, không có bảng User.
      const owner = analysis.modules.find((m) => m.id === 'auth') ?? analysis.modules[0]!;
      const userAdded = data.entities.some((e) => e.name === 'User');
      if (userAdded && !analysis.modules.some((m) => (m.entities ?? []).includes('User'))) owner.entities = ['User', ...(owner.entities ?? [])];
      const pi = projectInput(input.topic, i.confirmed);
      const answers = { ...answerMap(i.confirmed), ...(ctx.feedback.length ? { _loi_lan_truoc: ctx.feedback.join('\n') } : {}) };
      const extra = { moHinhNghiepVu: i.domain, kienTruc: { mau: i.architecture.pattern, modules: i.architecture.modules }, luongManHinh: i.acceptance.flows };
      const iface = await interfaceAgent(viaTeam(ctx), pi, analysis, data, answers, pack.urls, extra);
      // Tài khoản bộ test lấy đúng seed theo loại vai trò, không để AI đoán.
      iface.auth = { ...iface.auth, actors: actorsFrom(data.seed.accounts, i.domain.roles) };
      return DesignBundle.parse({ analysis, data, iface });
    },
  };
}

/** Nhãn ghi trước lỗi do mẫu của AIPSO trong báo cáo khung (M4, BAO-CAO-KHUNG.md). */
export const AIPSO_TEMPLATE_TAG = '[lỗi mẫu AIPSO]';

/**
 * Lỗi Validator do chính AIPSO (mẫu stack-pack, bộ ghép PROMPT/TASKS): tham chiếu file hoặc anchor trong tài liệu khung
 * không khớp. Không Agent nào sửa được nên không gửi phiếu (trước đây gửi Thiết kế module, tốn vòng vô ích, L-03/L-07).
 */
export function isAipsoTemplateError(x: { check: string }): boolean {
  return x.check === 'prompt' || x.check === 'prompt-anchor' || x.check === 'prompt-tham-chiếu';
}

/** Điểm duyệt sau bước Thiết kế ở chế độ "Có điểm duyệt" (FR-42). */
export function approveDesignTask(input: TeamInput, approvals: Approvals): TeamTask<z.infer<typeof DesignApproval>> {
  return {
    id: 'approve-design',
    agent: 'orchestrator',
    step: 'design',
    userInput: { runMode: input.runMode },
    inputs: ['design', 'architecture'],
    output: { kind: 'designApproval', path: ARTIFACT_PATHS.designApproval, schema: DesignApproval },
    run: async (ctx) => {
      const designHash = sha256(stableJson(ctx.inputs.design));
      if (input.runMode === 'auto') return { by: 'auto', designHash };
      if (approvals.design?.hash === designHash) return { by: 'user', designHash };
      throw new AwaitUserError('M3', 'Thiết kế xong. Xem mẫu kiến trúc và các module rồi bấm "Duyệt thiết kế" để dựng khung.');
    },
  };
}

/**
 * Thư mục khung trong thư mục dự án: thư mục con mang tên dự án (quan-ca-phe-online/); nếu chính thư mục dự án
 * đã mang tên đó thì ghi thẳng vào đó, mở thư mục dự án là thấy khung.
 */
export function khungDir(input: TeamInput, slug: string): string {
  const name = folderName(input.topic.name, slug);
  return input.dirName && folderName(input.dirName, '') === name ? '.' : name;
}

/** Dựng khung (Scaffold, không dùng AI) và Validator (cổng G3 phần tĩnh). Chỉ ghi vào dự án khi Validator 0 lỗi (FR-12). */
/** Đã bắt đầu build (có phần build đã xong hoặc đang dở) và người dùng đã xác nhận dựng lại khung chưa (spec mục 7.2). */
export interface RescaffoldGuard {
  buildStarted: boolean;
  rescaffoldOk: boolean;
}

export function scaffoldTask(input: TeamInput, writer: ScaffoldWriter, packsDir?: string, guard?: RescaffoldGuard, skillSource?: SkillSource): TeamTask<ScaffoldReport> {
  return {
    id: 'scaffold',
    agent: 'scaffold',
    step: 'scaffold',
    // Tên đề tài quyết định thư mục khung (L-01).
    // Skill người dùng chọn ở M2 (S2-24) cũng quyết định nội dung khung.
    userInput: { ...topicKey(input.topic), uiStyle: input.topic.uiStyle, dirName: input.dirName, ...(input.answers?.skills ? { skills: input.answers.skills } : {}) },
    inputs: ['proposal', 'confirmed', 'spec', 'domain', 'review', 'architecture', 'design', 'designApproval'],
    // Phần của Agent tick thêm: có thì chờ và đưa vào báo cáo; giao diện được duyệt (uiFinal) chặn dựng khung khi bật UX/UI.
    optionalInputs: ['acceptance', 'criticReview', 'archReview', 'uiFinal', 'skillCandidates'],
    output: { kind: 'scaffold', path: ARTIFACT_PATHS.scaffold, schema: ScaffoldReport },
    gateId: 'G3',
    gate: (d) => (d.validator.errors ? d.validator.issues : []),
    run: async (ctx) => {
      // Dựng lại khung ghi đè code Build Agent đã viết: chỉ làm khi người dùng xác nhận ở M4.
      if (guard?.buildStarted && !guard.rescaffoldOk) {
        throw new AwaitUserError('M4', 'Đề tài hoặc thiết kế đã đổi nên cần dựng lại khung, nhưng khung đã được build: dựng lại sẽ ghi đè code đã build. Bấm "Dựng lại khung" ở M4 để xác nhận, hoặc giữ nguyên đề như cũ.');
      }
      const raw = ctx.inputs as { design: DesignBundle; review: QualityReview; archReview?: ArchReview; criticReview?: CriticReview; acceptance?: Acceptance };
      const i = { ...designInputs(ctx.inputs), design: raw.design, review: raw.review, archReview: raw.archReview, criticReview: raw.criticReview, hasAcceptance: !!raw.acceptance };
      const pack = loadComposedPack(PACK_ID, packsDir);
      // Giao diện M11 không vào lúc dựng khung: bước build áp vào (Agent UX/UI chỉ vẽ), khung không phải dựng lại.
      const bp = blueprintOf(input, i, i.design, pack.version);
      const gen = generatePackage(bp, { packsDir });
      const all = gen.report.issues.filter((x) => x.severity === 'error');
      // Lỗi do mẫu của AIPSO (L-07): không Agent nào sửa được, không mở phiếu, không làm G3 trượt; ghi thành cảnh báo
      // "[lỗi mẫu AIPSO]" ở M4 và BAO-CAO-KHUNG.md để báo nhóm phát triển. Golden/CLI vẫn coi là lỗi.
      const fromAipso = all.filter(isAipsoTemplateError);
      const errors = all.filter((x) => !isAipsoTemplateError(x));
      const outDir = khungDir(input, bp.project.slug);
      // Skill thêm từ skills.sh: lấy, quét, chép vào .claude/skills/ (không có mạng thì bỏ qua, ghi lý do).
      const wanted = chosenSkills(input, ctx.inputs.skillCandidates as SkillCandidates | undefined);
      const packSkills = new Set([...gen.files.keys()].filter((p) => p.startsWith('.claude/skills/')).map((p) => p.split('/')[2]!));
      if (wanted.length) ctx.progress(`lấy ${wanted.length} skill từ skills.sh`);
      const extra = wanted.length && skillSource ? await fetchSkills(wanted, skillSource, packSkills) : { files: new Map<string, string>(), installs: wanted.map((c) => ({ id: c.id, ok: false, files: 0, hash: '', problem: 'không có nguồn tải skill' })) };
      if (extra.files.size) {
        for (const [p, c] of extra.files) gen.files.set(p, c);
        const names = extra.installs.filter((x) => x.ok).map((x) => wanted.find((c) => c.id === x.id)!);
        gen.files.set('CLAUDE.md', mergeSkillSection(gen.files.get('CLAUDE.md')!, names));
      }
      const report: ScaffoldReport = {
        slug: bp.project.slug,
        files: gen.files.size + 1,
        counts: { requirements: bp.requirements.length, entities: bp.entities.length, endpoints: bp.endpoints.length, pages: bp.pages.length, modules: bp.modules.length },
        validator: {
          errors: errors.length,
          warnings: gen.report.warnings + fromAipso.length,
          issues: [...errors.slice(0, 30).map((x) => `[${x.check}] ${x.message}`), ...fromAipso.slice(0, 10).map((x) => `${AIPSO_TEMPLATE_TAG} [${x.check}] ${x.message}`)],
        },
        outDir,
        // Theo nội dung file khung (không gồm BAO-CAO-KHUNG.md có mã lần chạy): G3 chạy lại khi khung đổi, bản vá khóa theo nó.
        contentHash: sha256(stableJson(Object.fromEntries([...gen.files].sort(([x], [y]) => (x < y ? -1 : 1))))),
        skills: extra.installs,
      };
      // Luôn ghi khung (kể cả khi G3 còn lỗi): người dùng chấp nhận phiếu còn lại thì vẫn có khung để mở, BAO-CAO-KHUNG.md ghi số lỗi.
      // Lần sửa sau ghi đè các file AIPSO đã ghi (fsScaffoldWriter giữ danh sách).
      const files = new Map(gen.files);
      files.set('BAO-CAO-KHUNG.md', renderScaffoldReport({ ...i, bp, report, runId: ctx.runId }));
      const prefix = outDir === '.' ? '' : `${outDir}/`;
      const { skipped } = await writer.write(new Map([...files].map(([p, c]) => [`${prefix}${p}`, c])));
      report.validator.issues.push(...skipped.map((p) => `Không ghi đè file có sẵn: ${p}`));
      // Sửa tại nguồn (FR-57): chữ mơ hồ trong REQUIREMENTS.md đến từ phân tích (Spec); lỗi còn lại do thiết kế module.
      if (errors.length) {
        const fromSpec = (x: (typeof errors)[number]) => x.check === 'mơ-hồ' && x.message.startsWith('docs/REQUIREMENTS.md');
        const groups: [string, typeof errors][] = [['spec', errors.filter(fromSpec)], ['design', errors.filter((x) => !fromSpec(x))]];
        for (const [artifact, mine] of groups) {
          if (mine.length) ctx.openTicket({ artifact, severity: 'critical', title: `Khung chưa qua Validator: ${mine.length} lỗi`, detail: mine.slice(0, 20).map((x) => `[${x.check}] ${x.message}`).join('\n') });
        }
      }
      return report;
    },
  };
}
