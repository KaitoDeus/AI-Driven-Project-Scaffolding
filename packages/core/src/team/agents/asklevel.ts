import { ARTIFACT_PATHS, ASPECT_LABEL, ASPECT_NEEDS, ASPECTS, Coverage, type Extracted, type Proposal, type Question } from '@aipso/contracts';
import { llmTask } from '../llm-task';
import type { TeamTask } from '../types';

/**
 * Hai mức hỏi của Spec (S2-26, thiết kế "Hai mức hỏi của Spec"): Cơ bản (ít câu, đúng phạm vi tài liệu) và Nâng cao
 * (10 khía cạnh K1–K10 để ra web hoàn chỉnh). Mức nào cũng phải có đủ chức năng FR của tài liệu (cổng F-SRS).
 */
export type AskLevel = 'basic' | 'advanced';
export const MAX_BASIC_QUESTIONS = 5;
/** Vòng hỏi tối đa: Cơ bản 1, Nâng cao 3 (vòng 2 mã Q101…, vòng 3 mã Q201…). */
export const MAX_ROUNDS: Record<AskLevel, number> = { basic: 1, advanced: 3 };

export const BASIC_RULES = `MỨC HỎI CƠ BẢN (hỏi ít, đúng phạm vi tài liệu):
- features: đúng các chức năng của tài liệu (mỗi FR một chức năng), origin "srs"; không đề xuất chức năng nào khác. Không có tài liệu: chỉ chức năng chính của đề tài (và chức năng bắt buộc của bộ tri thức), origin "srs".
- questions: chỉ câu impact "high" mà không hỏi thì không code được: vai trò và cách có tài khoản; trường bắt buộc chưa có kiểu hoặc giới hạn; trạng thái hoặc quy tắc nói mơ hồ; hai câu tài liệu mâu thuẫn. Tối đa ${MAX_BASIC_QUESTIONS} câu, chọn câu ảnh hưởng lớn nhất. kind chỉ "single" hoặc "number".
- assumptions: mỗi chỗ còn hở mà không hỏi, một câu ngắn bắt đầu "Mặc định: …", chọn cách nhỏ nhất mà vẫn chạy được (không thêm trang, không thêm vai trò).`;

export const ADVANCED_RULES = `MỨC HỎI NÂNG CAO (mục tiêu: web hoàn chỉnh, dùng được ngay):
- Dữ liệu "baoPhu" cho biết 10 khía cạnh K1–K10 tài liệu đã quyết (decided), nói một phần (partial) hay chưa nói (open), kèm mã X làm chứng.
- questions: hỏi các khía cạnh partial và open; mỗi câu có aspect là mã khía cạnh (K1…K10). Không hỏi khía cạnh decided. Không hỏi và không đề xuất điều tài liệu ghi là không bao gồm hoặc giai đoạn sau. Có tài liệu: sources là mã X liên quan; khía cạnh tài liệu chưa nói thì sources là mã X gần nhất (cùng vai trò hoặc cùng đối tượng) và why ghi "Tài liệu không nói về …". Dùng đủ 4 dạng trả lời khi hợp.
- features: MỌI chức năng của tài liệu (origin "srs"), cộng chức năng bổ trợ (origin "extra", priority Should hoặc Could, description bắt đầu "(Bổ trợ)") cho khía cạnh open mà web cùng loại thường có (ví dụ đăng xuất, tra lại đơn bằng mã, trang 404). Không bao giờ để chức năng bổ trợ là Must.
- assumptions: mặc định Agent chọn cho chỗ không hỏi, theo thói quen của web cùng loại (ví dụ "Mặc định: danh sách 20 dòng mỗi trang").`;

/** Mã FR-xx của tài liệu (trong câu trích, việc, ghi chú, đề mục). */
const FR = /\bFR-?(\d{1,3})\b/gi;
const frOf = (s: string) => [...s.matchAll(FR)].map((m) => `FR-${m[1]!.padStart(2, '0')}`);

/** Mọi mã FR tài liệu nhắc tới, theo thứ tự lần đầu xuất hiện. */
export function srsCodes(x: Extracted | null | undefined): string[] {
  if (!x) return [];
  return [...new Set(x.items.flatMap((i) => frOf(`${i.source.section} ${i.quote} ${i.action} ${i.note}`)))];
}

/**
 * Cổng F-SRS: mỗi mã FR của tài liệu phải có đúng một chức năng (mô tả có "(FR-xx)") hoặc nằm trong lộ trình
 * (phần giai đoạn sau). Thiếu thì trượt, Spec làm lại kèm phản hồi.
 */
export function frGate(p: Proposal, x: Extracted | null | undefined): string[] {
  const codes = srsCodes(x);
  if (!codes.length) return [];
  const inFeatures = p.features.flatMap((f) => frOf(`${f.name} ${f.description}`));
  const inRoadmap = new Set(p.roadmap.flatMap((r) => frOf(`${r.name} ${r.description}`)));
  const out: string[] = [];
  for (const c of codes) {
    const n = inFeatures.filter((x) => x === c).length;
    if (!n && !inRoadmap.has(c)) out.push(`[F-SRS] Thiếu ${c} của tài liệu: thêm đúng một chức năng có mô tả bắt đầu "(${c})" (hoặc đưa vào roadmap nếu tài liệu ghi là giai đoạn sau)`);
    else if (n > 1) out.push(`[F-SRS] ${c} bị tách thành ${n} chức năng: gộp lại thành đúng một chức năng`);
  }
  return out;
}

/**
 * Chỉnh đề xuất theo mức hỏi bằng code (sau khi đã lọc câu không căn cứ):
 * - chức năng thiếu origin là "srs"; Cơ bản bỏ chức năng bổ trợ; Nâng cao hạ chức năng bổ trợ Must xuống Should;
 * - Cơ bản chỉ giữ câu mức Cao, tối đa 5 câu, dạng chọn một hoặc số (dạng khác đổi thành chọn một nếu có lựa chọn).
 */
export function shapeProposal(p: Proposal, level: AskLevel): Proposal {
  const features = p.features
    .map((f) => ({ ...f, origin: f.origin ?? ('srs' as const) }))
    .filter((f) => level === 'advanced' || f.origin === 'srs')
    .map((f) => (f.origin === 'extra' && f.priority === 'Must' ? { ...f, priority: 'Should' as const } : f));
  if (level === 'advanced') return { ...p, features };
  const questions = p.questions
    .filter((q) => q.impact === 'high')
    .filter((q) => q.kind === 'single' || q.kind === 'number' || (q.kind === 'multi' && q.options.length >= 2))
    .map((q): Question => (q.kind === 'multi' ? { ...q, kind: 'single', suggested: q.options.includes(q.suggested) ? q.suggested : q.options[0]! } : q))
    .slice(0, MAX_BASIC_QUESTIONS);
  return { ...p, features, questions };
}

/** Đổi chỗ trống của Coverage: khía cạnh thiếu là open; "decided" không có mã X làm chứng (khi có tài liệu) hạ xuống partial. */
export function fixCoverage(c: { aspects: Coverage['aspects'] }, hasDocs: boolean, known: Set<string>): Coverage {
  const by = new Map(c.aspects.map((a) => [a.id, a]));
  return {
    aspects: ASPECTS.map((id) => {
      const a = by.get(id) ?? { id, status: 'open' as const, evidence: [], note: '' };
      const evidence = a.evidence.filter((e) => !hasDocs || known.has(e));
      const status = a.status === 'decided' && hasDocs && !evidence.length ? ('partial' as const) : a.status;
      return { ...a, id, evidence, status };
    }),
  };
}

/** Số khía cạnh đã có câu trả lời: tài liệu quyết, hoặc có câu hỏi/mặc định cho nó (dùng cho thanh độ bao phủ ở M2). */
export const coverageScore = (c: Coverage, questions: Question[]) =>
  c.aspects.filter((a) => a.status === 'decided' || questions.some((q) => q.aspect === a.id)).length;

/** Spec chấm bao phủ 10 khía cạnh (chỉ mức Nâng cao), chạy giữa Trích xuất và Đề xuất. */
export function coverageTask(o: { fromDocs: boolean; promptVersion: string; data: (inputs: Record<string, unknown>) => unknown; userInput: unknown }): TeamTask<Coverage> {
  const t = llmTask<Coverage>({
    id: 'coverage',
    agent: 'spec',
    step: 'analyze',
    userInput: o.userInput,
    inputs: o.fromDocs ? ['extracted'] : [],
    output: { kind: 'coverage', path: ARTIFACT_PATHS.coverage, schema: Coverage },
    promptVersion: o.promptVersion,
    maxTokens: 6_000,
    pick: o.data,
    system: `Bạn là Spec Agent trong AIPSO, lượt chấm bao phủ. Viết tiếng Việt, ngắn.
NHIỆM VỤ: với từng khía cạnh K1–K10 dưới đây, đánh giá đề tài và tài liệu yêu cầu (nếu có) đã quyết tới đâu:
${ASPECTS.map((id) => `- ${id} ${ASPECT_LABEL[id]}: ${ASPECT_NEEDS[id]}`).join('\n')}
- status "decided": tài liệu quyết đủ cho web hoàn chỉnh ở khía cạnh này; "partial": nói một phần; "open": không nói.
- evidence: mã X của yêu cầu trích làm chứng (có tài liệu thì bắt buộc với decided và partial; không có tài liệu thì rỗng).
- note: một câu nói còn thiếu gì (rỗng khi decided). Phần tài liệu ghi "không bao gồm" thì coi là đã quyết (không làm), note ghi rõ.
- Trả đủ 10 khía cạnh, đúng thứ tự K1…K10.`,
  });
  return {
    ...t,
    run: async (ctx) => {
      const c = await t.run(ctx);
      const x = ctx.inputs.extracted as Extracted | undefined;
      return fixCoverage(c, o.fromDocs, new Set(x?.items.map((i) => i.id) ?? []));
    },
  };
}
