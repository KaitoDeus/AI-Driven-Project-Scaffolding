import type { LlmImage } from '@aipso/llm';
import { asData, DATA_RULE, LEVEL_HINT, MAX_FORMAT_RETRIES } from '../llm-task';
import type { AgentContext } from '../types';

/**
 * Trần token ra của bước vẽ/sửa giao diện. Một trang HTML đầy đủ ~25–30k token; ở trần 32k Claude CLI tự viết
 * tiếp sang lượt mới và kết quả mất khối html (đo thật 04/12, Task 2), nên dùng 64k.
 */
export const UX_MAX_TOKENS = 64_000;

export interface AskHtmlSpec {
  promptVersion: string;
  system: string;
  /** Dữ liệu đặt giữa <du_lieu> (đề tài, trang, yêu cầu sửa của người dùng…): chỉ là dữ liệu. */
  data: unknown;
  /** Lời giao việc thêm sau dữ liệu (HTML lượt trước, báo cáo đo). */
  text?: string;
  images?: LlmImage[];
  maxTokens?: number;
}

/** Tách <notes> và khối ```html; null khi thiếu khối hoặc HTML bị cắt (không có </html>). */
export function pickHtml(text: string): { html: string; notes: string } | null {
  const html = text.match(/```html\s*([\s\S]*?)```/)?.[1]?.trim();
  if (!html || !/<\/html>\s*$/i.test(html)) return null;
  return { html, notes: text.match(/<notes>([\s\S]*?)<\/notes>/)?.[1]?.trim() ?? '' };
}

/** Một lượt AI viết HTML mockup, gọi lại tối đa 3 lần khi sai định dạng hoặc bị cắt (như askStructured). */
export async function askHtml(ctx: AgentContext, a: AskHtmlSpec): Promise<{ html: string; notes: string }> {
  const hint = LEVEL_HINT[ctx.level];
  const system = [a.system, DATA_RULE, ...(hint ? [hint] : [])].join('\n\n');
  const base = [`<du_lieu>${asData(a.data)}</du_lieu>`, ...(a.text ? [a.text] : []), ...(ctx.feedback.length ? [`<phan_hoi>\n${ctx.feedback.map((f) => `- ${f}`).join('\n')}\n</phan_hoi>`] : [])].join('\n\n');
  let user = base;
  for (let i = 1; i <= MAX_FORMAT_RETRIES; i++) {
    const res = await ctx.call({ promptVersion: a.promptVersion, system, user, maxTokens: a.maxTokens ?? UX_MAX_TOKENS, ...(a.images?.length ? { images: a.images } : {}) });
    const p = pickHtml(res.text);
    if (p) return p;
    user = `${base}\n\n<loi_dinh_dang>\nLần trước thiếu khối \`\`\`html hoặc HTML bị cắt (không kết thúc bằng </html>). Trả lại <notes> ngắn và MỘT file HTML đầy đủ trong một khối \`\`\`html.\n</loi_dinh_dang>`;
  }
  throw new Error(`Agent UX/UI trả HTML sai định dạng hoặc bị cắt ${MAX_FORMAT_RETRIES} lần liền`);
}
