import { describe, expect, it } from 'vitest';
import type { AgentContext } from '../types';
import { AwaitUserError } from '../types';
import { sha256, stableJson } from '../../util';
import { byImpact, clarifyTask, confirmTask, groundQuestions, roundOneAnswers, type TeamInput } from './analysis';
import { sample } from './fixtures';
import type { Extracted, Proposal, Question } from '@aipso/contracts';

const q = (id: string, over: Partial<Question> = {}): Question => ({ id, question: `Câu ${id}`, why: '', kind: 'single', impact: 'medium', sources: [], round: 1, options: ['A', 'B'], unit: '', suggested: 'A', ...over });
const item = (id: string, flags: Extracted['items'][number]['flags'] = []) => ({ id, role: 'Khách', action: 'đặt món', data: [], constraints: [], quote: 'x', flags, note: '', source: { file: 'SRS.docx', section: '', loc: 'đoạn 1' } });
const extracted: Extracted = { items: [item('X01', ['missing']), item('X02'), item('X03'), item('X04')], conflicts: [{ items: ['X03'], note: 'hai câu khác nhau' }], sources: [] };

const base: TeamInput = {
  projectId: '00000000-0000-4000-8000-000000000001',
  topic: { name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'knowledge', system: 'Bán hàng' }, uiStyle: 'am-cung', autoUi: true },
  docs: [], features: null, answers: null, runMode: 'review',
};
function ctxOf(inputs: Record<string, unknown>, reply?: unknown) {
  const calls: string[] = [];
  const ctx = {
    runId: 'r1', taskId: 't', attempt: 1, pass: 0, level: 'normal', inputs, feedback: [], progress: () => {}, usage: () => {}, openTicket: () => {},
    call: async (r: { user: string }) => { calls.push(r.user); return { text: JSON.stringify(reply ?? { questions: [] }), tokensIn: 1, tokensOut: 1 }; },
  } as unknown as AgentContext;
  return { ctx, calls };
}
const proposalWith = (questions: Question[]): Proposal => ({ ...sample().proposal, questions });
const answersFor = (p: Proposal, answers: Record<string, string>) => ({ answers, stackLocked: true, proposalHash: sha256(stableJson(p)), confirmedAt: '2026-12-08T00:00:00.000Z' });

describe('câu hỏi làm rõ linh hoạt', () => {
  it('có tài liệu: chỉ giữ câu trỏ về yêu cầu có cờ hoặc mâu thuẫn; mã lạ hoặc không căn cứ thì bỏ', () => {
    const qs = [q('Q1', { sources: ['X01'] }), q('Q2', { sources: ['X02'] }), q('Q3', { sources: ['X03', 'X04'] }), q('Q4'), q('Q5', { sources: ['X01', 'X99'] })];
    expect(groundQuestions(qs, extracted).map((x) => x.id)).toEqual(['Q1', 'Q3']);
    // Không có tài liệu: không lọc.
    expect(groundQuestions(qs, null)).toHaveLength(5);
  });

  it('xếp theo mức ảnh hưởng, cùng mức giữ thứ tự', () => {
    expect(byImpact([q('Q1', { impact: 'low' }), q('Q2', { impact: 'high' }), q('Q3'), q('Q4', { impact: 'high' })]).map((x) => x.id)).toEqual(['Q2', 'Q4', 'Q3', 'Q1']);
  });

  it('câu hỏi dạng số, chọn nhiều kiểm đáp án đề xuất bằng schema', async () => {
    const { Question: Q } = await import('@aipso/contracts');
    expect(Q.safeParse(q('Q1', { kind: 'number', options: [], suggested: '12', unit: 'ly' })).success).toBe(true);
    expect(Q.safeParse(q('Q1', { kind: 'number', options: [], suggested: 'mười hai' })).success).toBe(false);
    expect(Q.safeParse(q('Q1', { kind: 'multi', options: ['A', 'B', 'C'], suggested: 'A; C' })).success).toBe(true);
    expect(Q.safeParse(q('Q1', { kind: 'multi', options: ['A', 'B'], suggested: 'A; D' })).success).toBe(false);
    expect(Q.safeParse(q('Q1', { kind: 'text', options: [], suggested: 'Theo giờ quán' })).success).toBe(true);
  });

  it('roundOneAnswers bỏ câu trả lời vòng 2 (từ Q101)', () => {
    expect(roundOneAnswers({ Q1: 'A', Q100: 'B', Q101: 'C', Q102: 'D' })).toEqual({ Q1: 'A', Q100: 'B' });
  });

  it('hỏi tiếp: Agent tự quyết hoặc dùng hết đề xuất thì không gọi AI', async () => {
    const p = proposalWith([q('Q1')]);
    for (const input of [{ ...base, runMode: 'auto' as const, answers: answersFor(p, { Q1: 'B' }) }, { ...base, answers: answersFor(p, { Q1: 'A' }) }, { ...base, answers: answersFor(p, { Q1: 'Để Agent quyết' }) }]) {
      const { ctx, calls } = ctxOf({ proposal: p });
      expect(await clarifyTask(input).run(ctx)).toEqual({ questions: [] });
      expect(calls).toHaveLength(0);
    }
  });

  it('hỏi tiếp: trả lời khác đề xuất thì hỏi AI, chỉ giữ câu mức Cao, đánh mã Q101, vòng 2', async () => {
    const p = proposalWith([q('Q1')]);
    const reply = { questions: [q('Q1', { impact: 'high', question: 'Cổng thanh toán nào?' }), q('Q2', { impact: 'low' })] };
    const { ctx, calls } = ctxOf({ proposal: p }, reply);
    const out = await clarifyTask({ ...base, answers: answersFor(p, { Q1: 'Thanh toán qua ví' }) }).run(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('Thanh toán qua ví');
    expect(out.questions).toEqual([expect.objectContaining({ id: 'Q101', round: 2, question: 'Cổng thanh toán nào?' })]);
    // userInput chỉ có câu trả lời vòng 1: trả lời vòng 2 không làm việc hỏi tiếp chạy lại.
    const a = clarifyTask({ ...base, answers: answersFor(p, { Q1: 'B' }) }).userInput;
    const b = clarifyTask({ ...base, answers: answersFor(p, { Q1: 'B', Q101: 'Ví' }) }).userInput;
    expect(stableJson(a)).toBe(stableJson(b));
  });

  it('chốt: còn câu vòng 2 chưa trả lời thì chờ M2; "Để Agent quyết" và ô trống lấy đáp án đề xuất, ghi ai quyết', async () => {
    const p = proposalWith([q('Q1'), q('Q2'), q('Q3', { kind: 'text', options: [], suggested: 'Theo giờ quán' })]);
    const more = { questions: [q('Q101', { round: 2, impact: 'high' })] };
    const waiting = confirmTask({ ...base, answers: answersFor(p, { Q1: 'B', Q2: 'Để Agent quyết', Q3: '' }) });
    await expect(waiting.run(ctxOf({ proposal: p, followups: more }).ctx)).rejects.toBeInstanceOf(AwaitUserError);
    const done = await confirmTask({ ...base, answers: answersFor(p, { Q1: 'B', Q2: 'Để Agent quyết', Q3: '', Q101: 'A' }) }).run(ctxOf({ proposal: p, followups: more }).ctx);
    expect(done.answers.map((a) => [a.id, a.answer, a.decidedBy])).toEqual([['Q1', 'B', 'user'], ['Q2', 'A', 'agent'], ['Q3', 'Theo giờ quán', 'agent'], ['Q101', 'A', 'user']]);
  });
});
