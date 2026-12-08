import { describe, expect, it } from 'vitest';
import type { Coverage, Extracted, Proposal, Question } from '@aipso/contracts';
import { sha256, stableJson } from '../../util';
import type { AgentContext } from '../types';
import { answersBefore, clarifyTask, groundQuestions, levelOf, proposeTask, type TeamInput } from './analysis';
import { coverageScore, fixCoverage, frGate, MAX_BASIC_QUESTIONS, shapeProposal, srsCodes } from './asklevel';
import { aipsoTasks } from './index';
import { sample } from './fixtures';

const item = (id: string, quote: string, flags: Extracted['items'][number]['flags'] = []) => ({ id, role: 'Khách', action: 'đặt món', data: [], constraints: [], quote, flags, note: '', source: { file: 'SRS.docx', section: '', loc: 'đoạn 1' } });
// Rút từ SRS Cà Phê Mộc: FR-01, FR-02 trong phạm vi, FR-03 giai đoạn sau.
const extracted: Extracted = {
  items: [item('X01', '3.1. FR-01 – Xem menu và đặt món hẹn giờ lấy'), item('X02', '3.2. FR-02 – Nhân viên xem đơn mới', ['missing']), item('X03', 'FR-03 – Tích điểm thành viên (giai đoạn sau)')],
  conflicts: [],
  sources: [],
};
const q = (id: string, over: Partial<Question> = {}): Question => ({ id, question: `Câu ${id}`, why: '', kind: 'single', impact: 'high', sources: [], round: 1, options: ['A', 'B'], unit: '', suggested: 'A', ...over });
const f = (id: string, description: string, over: object = {}) => ({ id, name: `Chức năng ${id}`, description, module: 'orders', priority: 'Must' as const, ...over });
const proposal = (over: Partial<Proposal> = {}): Proposal => ({ ...sample().proposal, roadmap: [{ name: 'Tích điểm thành viên', description: '(FR-03) giai đoạn sau', dependsOn: [] }], ...over });

describe('cổng F-SRS: đủ chức năng FR của tài liệu', () => {
  it('lấy mã FR từ yêu cầu trích, chuẩn hóa hai chữ số', () => {
    expect(srsCodes(extracted)).toEqual(['FR-01', 'FR-02', 'FR-03']);
    expect(srsCodes({ ...extracted, items: [item('X01', 'FR1 và FR-12')] })).toEqual(['FR-01', 'FR-12']);
  });

  it('đủ FR-01, FR-02 trong chức năng và FR-03 trong lộ trình thì đạt; thiếu hoặc tách đôi thì trượt', () => {
    expect(frGate(proposal({ features: [f('F01', '(FR-01) Khách đặt món'), f('F02', '(FR-02) Nhân viên xử lý đơn')] }), extracted)).toEqual([]);
    expect(frGate(proposal({ features: [f('F01', '(FR-01) Khách đặt món')] }), extracted)).toEqual([expect.stringContaining('Thiếu FR-02')]);
    expect(frGate(proposal({ features: [f('F01', '(FR-01) a'), f('F02', '(FR-01) b'), f('F03', '(FR-02) c')] }), extracted)).toEqual([expect.stringContaining('FR-01 bị tách thành 2')]);
    // Không có tài liệu: không kiểm.
    expect(frGate(proposal(), null)).toEqual([]);
  });

  it('cổng của lượt đề xuất gồm cả F-SRS', () => {
    const input = { topic: { name: 'Cà Phê Mộc', description: 'Đặt đồ uống mang đi', source: { kind: 'docs', files: ['SRS.docx'] }, uiStyle: 'am-cung', autoUi: true }, docs: [], features: null, answers: null, runMode: 'auto', projectId: 'p' } as unknown as TeamInput;
    expect(proposeTask(input).gate!(proposal({ features: [f('F01', '(FR-01) a')] }), { extracted })).toEqual([expect.stringContaining('Thiếu FR-02')]);
  });
});

describe('chỉnh đề xuất theo mức hỏi', () => {
  const p = proposal({
    features: [f('F01', '(FR-01) a'), f('F02', '(Bổ trợ) Đăng xuất', { origin: 'extra' })],
    questions: [q('Q1'), q('Q2', { impact: 'medium' }), q('Q3', { kind: 'multi', options: ['A', 'B', 'C'], suggested: 'A; B' }), q('Q4', { kind: 'text', options: [], suggested: 'x' }), q('Q5'), q('Q6'), q('Q7'), q('Q8')],
  });

  it('Cơ bản: bỏ chức năng bổ trợ, chỉ câu mức Cao, tối đa 5, chỉ chọn một hoặc số', () => {
    const b = shapeProposal(p, 'basic');
    expect(b.features.map((x) => [x.id, x.origin])).toEqual([['F01', 'srs']]);
    expect(b.questions).toHaveLength(MAX_BASIC_QUESTIONS);
    expect(b.questions.map((x) => x.id)).toEqual(['Q1', 'Q3', 'Q5', 'Q6', 'Q7']);
    expect(b.questions.every((x) => x.kind === 'single' || x.kind === 'number')).toBe(true);
    expect(b.questions[1]).toMatchObject({ kind: 'single', suggested: 'A' });
  });

  it('Nâng cao: giữ chức năng bổ trợ nhưng không bao giờ là Must; giữ mọi câu hỏi', () => {
    const a = shapeProposal(p, 'advanced');
    expect(a.features.map((x) => [x.id, x.origin, x.priority])).toEqual([['F01', 'srs', 'Must'], ['F02', 'extra', 'Should']]);
    expect(a.questions).toHaveLength(8);
  });

  it('mức hỏi mặc định là Cơ bản (dự án cũ)', () => {
    expect(levelOf({} as TeamInput)).toBe('basic');
  });
});

describe('bao phủ 10 khía cạnh (Nâng cao)', () => {
  it('khía cạnh thiếu là open; decided không có mã X thật thì hạ xuống partial; đếm độ bao phủ', () => {
    const c = fixCoverage({ aspects: [{ id: 'K1', status: 'decided', evidence: ['X99'], note: '' }, { id: 'K2', status: 'decided', evidence: ['X01'], note: '' }] }, true, new Set(['X01']));
    expect(c.aspects).toHaveLength(10);
    expect(c.aspects.slice(0, 3).map((a) => [a.id, a.status])).toEqual([['K1', 'partial'], ['K2', 'decided'], ['K3', 'open']]);
    expect(coverageScore(c, [q('Q1', { aspect: 'K4' })])).toBe(2);
  });

  it('câu hỏi về khía cạnh còn hở có căn cứ dù yêu cầu trích không có cờ', () => {
    const cov: Coverage = fixCoverage({ aspects: [{ id: 'K4', status: 'open', evidence: [], note: '' }] }, true, new Set());
    const qs = [q('Q1', { sources: ['X01'], aspect: 'K4' }), q('Q2', { sources: ['X01'] }), q('Q3', { sources: ['X01'], aspect: 'K1' })];
    // K1 cũng open sau fixCoverage, nên chỉ Q2 (không khía cạnh, X01 không cờ) bị bỏ.
    expect(groundQuestions(qs, extracted, cov).map((x) => x.id)).toEqual(['Q1', 'Q3']);
    expect(groundQuestions(qs, extracted).map((x) => x.id)).toEqual([]);
  });
});

describe('kế hoạch theo mức hỏi', () => {
  const base = { projectId: '00000000-0000-4000-8000-000000000001', topic: { name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'knowledge', system: 'Bán hàng' }, uiStyle: 'am-cung', autoUi: true }, docs: [], features: null, answers: null, runMode: 'review' } as unknown as TeamInput;
  const ids = (input: TeamInput) => aipsoTasks({ input, approvals: { design: null }, writer: { write: async () => ({ written: 0, skipped: [] }) } } as never).map((t) => t.id);

  it('Cơ bản: không chấm bao phủ, không hỏi tiếp; Nâng cao: chấm bao phủ trước đề xuất, hỏi tiếp tới vòng 3', () => {
    const b = ids(base);
    expect(b).not.toContain('coverage');
    expect(b).not.toContain('clarify');
    const a = ids({ ...base, askLevel: 'advanced' });
    expect(a.indexOf('coverage')).toBeLessThan(a.indexOf('propose'));
    expect(a).toEqual(expect.arrayContaining(['clarify', 'clarify-3']));
  });

  it('vòng 3: chỉ xét câu trả lời vòng 2 khác đề xuất, đánh mã Q201', async () => {
    const p = proposal({ questions: [q('Q1')] });
    const answers = (a: Record<string, string>) => ({ answers: a, stackLocked: true, proposalHash: sha256(stableJson(p)), confirmedAt: '2026-12-08T00:00:00.000Z' });
    expect(answersBefore({ Q1: 'a', Q101: 'b', Q201: 'c' }, 3)).toEqual({ Q1: 'a', Q101: 'b' });
    const calls: string[] = [];
    const ctx = (followups: unknown) => ({ inputs: { proposal: p, followups }, feedback: [], level: 'normal', progress: () => {}, call: async (r: { user: string }) => { calls.push(r.user); return { text: JSON.stringify({ questions: [q('Q1', { question: 'Hoàn tiền thế nào?' })] }), tokensIn: 1, tokensOut: 1 }; } }) as unknown as AgentContext;
    const round2 = { questions: [q('Q101', { round: 2 })] };
    const t3 = clarifyTask({ ...base, askLevel: 'advanced', answers: answers({ Q1: 'B', Q101: 'A' }) }, 3);
    expect(t3.id).toBe('clarify-3');
    // Trả lời vòng 2 bằng đề xuất: không gọi AI.
    expect(await t3.run(ctx(round2))).toEqual({ questions: [] });
    const t3b = clarifyTask({ ...base, askLevel: 'advanced', answers: answers({ Q1: 'A', Q101: 'B' }) }, 3);
    const out = await t3b.run(ctx(round2));
    expect(out.questions).toEqual([expect.objectContaining({ id: 'Q201', round: 3 })]);
    expect(calls).toHaveLength(1);
  });
});
