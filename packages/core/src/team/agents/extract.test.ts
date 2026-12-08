import { Extracted, type ExtractedPart, type TeamEvent, type TopicFile } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { runTeam } from '../engine';
import { MemoryStore } from '../memory-store';
import { chunkSources, toSource, type Source } from '../sources';
import { AwaitUserError, type AgentContext } from '../types';
import { ANALYSIS_PROMPTS, type TeamInput } from './analysis';
import { EXTRACT_PROMPT, extractPartTask, extractTasks, mergeExtracted } from './extract';

const md = (name: string, text: string) => toSource(name, Buffer.from(text, 'utf8'));
const item = (o: Partial<ExtractedPart['items'][number]>): ExtractedPart['items'][number] => ({
  role: 'Khách',
  action: 'Đặt món tại bàn',
  data: [],
  constraints: [],
  loc: 'dòng 2',
  quote: 'Khách đặt món tại bàn',
  flags: [],
  note: '',
  ...o,
});

describe('Agent Trích xuất (UC-20, FR-44, FR-61)', () => {
  it('cổng mỗi phần: vị trí phải có trong phần, câu trích phải đúng nguyên văn tài liệu (không bịa nguồn)', async () => {
    const [chunk] = chunkSources([await md('SRS.md', '# Đặt món\nKhách đặt món tại bàn, tối đa 20 món.')]);
    const task = extractPartTask(chunk!);
    expect(task.gate!({ items: [item({ quote: 'Khách   đặt món tại bàn,' })] }, {})).toEqual([]);
    expect(task.gate!({ items: [item({ loc: 'dòng 9' })] }, {})).toEqual(['Yêu cầu 1 ("Đặt món tại bàn"): vị trí "dòng 9" không có trong phần này; dùng đúng một vị trí trong ⟦…⟧']);
    expect(task.gate!({ items: [item({ quote: 'Khách được giảm giá 10%' })] }, {})).toEqual(['Yêu cầu 1 ("Đặt món tại bàn"): câu trích không có nguyên văn trong tài liệu: "Khách được giảm giá 10%"']);
  });

  it('gộp: mã X01…, bỏ trùng, cùng việc khác ràng buộc thì giữ cả hai và đánh dấu mâu thuẫn (3a)', async () => {
    const a = await md('SRS.md', '# Đặt món\nKhách đặt món tại bàn, tối đa 20 món.\n# Hủy\nKhách hủy đơn trước khi pha.');
    const b = await md('Bien-ban.md', 'Khách đặt món tại bàn, tối đa 10 món.');
    const chunks = chunkSources([a, b]);
    const parts: Record<string, ExtractedPart> = {
      [chunks[0]!.id]: { items: [item({ constraints: ['Tối đa 20 món'] })] },
      [chunks[1]!.id]: { items: [item({ action: 'Hủy đơn', loc: 'dòng 4', quote: 'Khách hủy đơn trước khi pha', flags: ['ambiguous'], note: 'Chưa rõ hủy sau khi pha thì sao' })] },
      [chunks[2]!.id]: { items: [item({ action: 'đặt món tại bàn', constraints: ['Tối đa 10 món'], loc: 'dòng 1', quote: 'Khách đặt món tại bàn, tối đa 10 món.' })] },
    };
    const r = mergeExtracted(chunks, [a, b], parts);
    expect(Extracted.safeParse(r).success).toBe(true);
    expect(r.items.map((x) => [x.id, x.action, x.source.file, x.source.loc, x.source.section])).toEqual([
      ['X01', 'Đặt món tại bàn', 'SRS.md', 'dòng 2', 'Đặt món'],
      ['X02', 'Hủy đơn', 'SRS.md', 'dòng 4', 'Hủy'],
      ['X03', 'đặt món tại bàn', 'Bien-ban.md', 'dòng 1', ''],
    ]);
    expect(r.conflicts).toEqual([{ items: ['X01', 'X03'], note: 'Cùng việc "Khách – Đặt món tại bàn" nhưng ràng buộc khác: Tối đa 20 món / Tối đa 10 món' }]);
    expect(r.sources).toEqual([
      { file: 'SRS.md', blocks: 4, parts: 2 },
      { file: 'Bien-ban.md', blocks: 1, parts: 1 },
    ]);
    // Trùng hẳn (cùng việc, cùng ràng buộc) thì chỉ giữ một.
    const dup = mergeExtracted(chunks, [a, b], { ...parts, [chunks[2]!.id]: { items: [item({ constraints: ['Tối đa 20 món'], loc: 'dòng 1', quote: 'Khách đặt món tại bàn' })] } });
    expect(dup.items).toHaveLength(2);
    expect(dup.conflicts).toEqual([]);
  });

  it('không tài liệu nào đọc được: chờ người dùng ở M1 với lời nhắn đưa bản có chữ (1a)', async () => {
    const scan: Source = { name: 'scan.pdf', blocks: [], text: '', problem: 'scan.pdf: PDF không có lớp chữ (ảnh chụp hoặc bản quét). Đưa bản PDF xuất từ Word, hoặc file .docx.' };
    const tasks = extractTasks([scan]);
    expect(tasks).toHaveLength(1);
    const ctx = { inputs: {}, feedback: [] } as unknown as AgentContext;
    await expect(tasks[0]!.run(ctx)).rejects.toBeInstanceOf(AwaitUserError);
    await expect(tasks[0]!.run(ctx)).rejects.toThrow(/không có lớp chữ/);
  });

  it('luồng thật: trích song song từng phần, Spec Agent đọc danh sách yêu cầu đã trích thay cho toàn văn tài liệu', async () => {
    const srs = await md('SRS.md', '# Đặt món\nKhách đặt món tại bàn, tối đa 20 món.');
    const topic: TopicFile = { name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'docs', files: ['SRS.md'] }, uiStyle: 'am-cung', autoUi: true };
    const input: TeamInput = { projectId: '00000000-0000-4000-8000-000000000001', topic, docs: [srs], features: null, answers: null, runMode: 'review' };
    const { aipsoTasks } = await import('./index');
    const tasks = aipsoTasks({ input, approvals: {}, writer: { write: async () => ({ written: 0, skipped: [] }) } });
    const seen: { version: string; user: string }[] = [];
    const store = new MemoryStore();
    const events: TeamEvent[] = [];
    await runTeam({
      runId: 'r1',
      tasks,
      store,
      clock: { now: () => 0, sleep: async () => {} },
      budget: { maxAttemptsPerTask: 2 },
      onEvent: (e) => events.push(e),
      llm: async (req) => {
        seen.push({ version: req.promptVersion, user: req.user });
        if (req.promptVersion === EXTRACT_PROMPT) return { text: JSON.stringify({ items: [item({ constraints: ['Tối đa 20 món'] })] }), tokensIn: 1, tokensOut: 1, cacheHit: false };
        if (req.promptVersion === ANALYSIS_PROMPTS.propose) throw new Error('dừng sau khi thấy prompt của Spec');
        throw new Error(req.promptVersion);
      },
    });
    const extracted = JSON.parse(store.files.get('spec/extracted.json')!).data as Extracted;
    expect(extracted.items.map((x) => x.id)).toEqual(['X01']);
    expect(store.files.has('spec/extract/P01.json')).toBe(true);
    const propose = seen.find((s) => s.version === ANALYSIS_PROMPTS.propose)!;
    expect(propose.user).toContain('X01');
    expect(propose.user).toContain('SRS.md dòng 2');
    expect(propose.user).not.toContain('⟦');
  });
});
