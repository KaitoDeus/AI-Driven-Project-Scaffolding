import { ARTIFACT_PATHS, Extracted, ExtractedPart, extractPartPath, type ExtractedItem } from '@aipso/contracts';
import { llmTask } from '../llm-task';
import { chunkSources, type Source, type SourceChunk } from '../sources';
import { AwaitUserError, type TeamTask } from '../types';

/** Phiên bản prompt Agent Trích xuất (đổi prompt thì tăng). */
export const EXTRACT_PROMPT = 'extract.v1';
/** Ký tự tối đa mỗi phần tài liệu giao cho một lượt trích (UC-20 2a: tài liệu dài thì chia nhỏ, đọc theo lô). */
export const EXTRACT_CHUNK_CHARS = 12_000;

const kindOf = (c: SourceChunk) => `extract-${c.id}`;
const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
const key = (s: string) => norm(s).toLowerCase();
/** Văn bản của phần, bỏ dấu vị trí và đề mục, để so câu trích nguyên văn. */
const plain = (c: SourceChunk) => norm(c.text.replace(/⟦[^⟧]*⟧/g, ' ').replace(/^#+ /gm, ''));

/** Một lượt Agent Trích xuất đọc một phần tài liệu (UC-20 bước 2). Các phần chạy song song. */
export function extractPartTask(chunk: SourceChunk): TeamTask<ExtractedPart> {
  const locs = new Set(chunk.locs);
  const body = plain(chunk);
  return llmTask({
    id: `extract-${chunk.id}`,
    agent: 'extract',
    step: 'analyze',
    // Nội dung tài liệu: sửa file thì đọc lại (L-01).
    userInput: body,
    inputs: [],
    output: { kind: kindOf(chunk), path: extractPartPath(chunk.id), schema: ExtractedPart },
    promptVersion: EXTRACT_PROMPT,
    maxTokens: 16_000,
    // Cổng: mỗi yêu cầu dẫn đúng vị trí có trong phần và trích đúng nguyên văn (không bịa nguồn).
    gate: (d) =>
      d.items.flatMap((x, i) => {
        const who = `Yêu cầu ${i + 1} ("${x.action}")`;
        const errs: string[] = [];
        if (!locs.has(norm(x.loc))) errs.push(`${who}: vị trí "${x.loc}" không có trong phần này; dùng đúng một vị trí trong ⟦…⟧`);
        if (!body.includes(norm(x.quote))) errs.push(`${who}: câu trích không có nguyên văn trong tài liệu: "${x.quote.slice(0, 120)}"`);
        return errs;
      }),
    pick: () => ({ phan: chunk.text, viTriHopLe: chunk.locs }),
    system: `Bạn là Agent Trích xuất trong AIPSO, đội Agent phân tích yêu cầu phần mềm và dựng khung dự án web.
NHIỆM VỤ: đọc MỘT phần tài liệu yêu cầu (SRS, PRD, user stories, biên bản họp) và trích MỌI yêu cầu có trong phần đó.
- Mỗi yêu cầu một hành vi: role (ai làm, viết như tài liệu), action (làm gì, động từ + đối tượng), data (dữ liệu nhắc tới), constraints (ràng buộc có số: độ dài, thời gian, số lượng, quyền).
- loc: đúng MỘT vị trí lấy nguyên văn trong dấu ⟦…⟧ của dòng chứa yêu cầu (ví dụ "đoạn 12", "trang 3, dòng 4"); chỉ dùng vị trí có trong viTriHopLe.
- quote: chép NGUYÊN VĂN một câu hoặc cụm từ trong dòng đó (không sửa chữ, không thêm), tối đa 200 ký tự.
- flags: "ambiguous" khi câu mơ hồ hoặc thiếu số đo; "conflict" khi mâu thuẫn với chỗ khác trong phần này; "missing" khi tài liệu nhắc tới nhưng thiếu chi tiết để làm. note nói rõ vì sao bằng tiếng Việt.
- Không suy diễn thêm yêu cầu không có trong tài liệu. Phần chỉ có mục lục, giới thiệu, thuật ngữ thì trả items rỗng.
- Viết tiếng Việt như tài liệu gốc.`,
  });
}

/**
 * Agent tổng gộp kết quả các phần (UC-20 bước 3): đánh mã X01…, bỏ trùng; cùng việc mà ràng buộc khác thì giữ cả hai
 * và đánh dấu mâu thuẫn để Spec Agent hỏi người dùng (3a). Tất định, không dùng AI.
 */
export function mergeExtracted(chunks: SourceChunk[], sources: Source[], parts: Record<string, ExtractedPart>): Extracted {
  const sectionOf = new Map(sources.flatMap((s) => s.blocks.map((b) => [`${s.name}|${b.loc}`, b.section] as const)));
  const items: ExtractedItem[] = [];
  const conflicts: Extracted['conflicts'] = [];
  const seen = new Map<string, ExtractedItem>();
  for (const c of chunks) {
    for (const d of parts[c.id]?.items ?? []) {
      const k = `${key(d.role)}|${key(d.action)}`;
      const before = seen.get(k);
      const sameRules = before && key(before.constraints.join('|')) === key(d.constraints.join('|'));
      if (before && sameRules) continue;
      const { loc, ...rest } = d;
      const it: ExtractedItem = { ...rest, id: `X${String(items.length + 1).padStart(2, '0')}`, source: { file: c.file, section: sectionOf.get(`${c.file}|${norm(loc)}`) ?? c.section, loc: norm(loc) } };
      items.push(it);
      if (before) {
        conflicts.push({ items: [before.id, it.id], note: `Cùng việc "${before.role} – ${before.action}" nhưng ràng buộc khác: ${before.constraints.join('; ') || 'không ghi'} / ${it.constraints.join('; ') || 'không ghi'}` });
        it.flags = [...new Set([...it.flags, 'conflict' as const])];
        before.flags = [...new Set([...before.flags, 'conflict' as const])];
      } else seen.set(k, it);
      if (d.flags.includes('conflict') && d.note) conflicts.push({ items: [it.id], note: d.note });
    }
  }
  return Extracted.parse({
    items,
    conflicts,
    sources: sources.map((s) => ({ file: s.name, blocks: s.blocks.length, parts: chunks.filter((c) => c.file === s.name).length, ...(s.problem ? { problem: s.problem } : {}) })),
  });
}

/**
 * Các việc của Agent Trích xuất cho đầu vào "Từ tài liệu yêu cầu": Agent tổng chia tài liệu theo đề mục (UC-20 bước 1),
 * mỗi phần một lượt trích chạy song song, rồi gộp thành spec/extracted.json cho Spec Agent.
 */
export function extractTasks(sources: Source[]): TeamTask[] {
  const chunks = chunkSources(sources, EXTRACT_CHUNK_CHARS);
  const merge: TeamTask<Extracted> = {
    id: 'extract',
    agent: 'extract',
    step: 'analyze',
    userInput: sources.map((s) => ({ name: s.name, problem: s.problem ?? null })),
    inputs: chunks.map(kindOf),
    output: { kind: 'extracted', path: ARTIFACT_PATHS.extracted, schema: Extracted },
    gate: (d) => (d.items.length ? [] : ['Không trích được yêu cầu nào từ tài liệu']),
    run: async (ctx) => {
      if (!chunks.length) {
        const why = sources.map((s) => s.problem).filter(Boolean).join(' ');
        throw new AwaitUserError('M1', why || 'Chưa có tài liệu yêu cầu đọc được. Đưa file .docx, .pdf có lớp chữ hoặc .md.');
      }
      const parts = Object.fromEntries(chunks.map((c) => [c.id, ctx.inputs[kindOf(c)] as ExtractedPart]));
      return mergeExtracted(chunks, sources, parts);
    },
  };
  return [...chunks.map(extractPartTask), merge] as TeamTask[];
}
