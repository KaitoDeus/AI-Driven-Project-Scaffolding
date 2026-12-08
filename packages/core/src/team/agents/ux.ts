import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { loadKb, kbBrief, recommend, type Kb } from '@aipso/design-kb';
import { ARTIFACT_PATHS, PageCheck, UiApproval, UiDirections, UiDoc, type Approvals, type TopicFile, type UiBrief, type UiDirection, type UiPage } from '@aipso/contracts';
import { z } from 'zod';
import { sha256, stableJson } from '../../util';
import { askStructured } from '../llm-task';
import { AiUnavailableError, AwaitUserError, type AgentContext, type TeamTask } from '../types';
import { mapLimit, UX_CONCURRENCY } from '../ux/limit';
import { askHtml } from '../ux/ask-html';
import { findBrowser, inspectPage, type InspectOptions } from '../ux/browser';
import { UX_PROMPTS, uxSystem } from '../ux/prompts';
import type { TeamInput } from './analysis';
import { pageGates } from './ux-gates';

const run = promisify(execFile);

/** Vòng tự sửa tối đa mỗi trang (spec mục 4). */
export const UX_FIX_ROUNDS = 2;

export interface UxOptions {
  topic: Pick<TopicFile, 'name' | 'uiStyle'>;
  /** Thư mục skill đóng gói (apps/extension/skills). */
  skillsDir: string;
  /** Thư mục tuyệt đối .aipso/design/ui của dự án: mockup, ảnh, thư mục làm việc của draw/inspect. */
  uiDir: string;
  /** Mặc định tìm Edge/Chrome có sẵn. */
  browser?: string | null;
  /** Thay bộ chụp/đo (test). */
  inspect?: (o: InspectOptions) => Promise<PageCheck>;
}

/** Loại hệ thống (tiếng Việt) → loại sản phẩm của draw.mjs --app. */
export function drawKind(systemType: string): string {
  const s = systemType.toLowerCase();
  if (/tài chính|ví|kế toán|ngân hàng/.test(s)) return 'finance';
  if (/bán hàng|cửa hàng|thương mại|shop|siêu thị/.test(s)) return 'commerce';
  if (/hỗ trợ|chăm sóc khách|ticket/.test(s)) return 'support';
  if (/sự kiện|cộng đồng|câu lạc bộ/.test(s)) return 'community';
  if (/báo cáo|thống kê/.test(s)) return 'report';
  return 'smb-admin';
}

const screenFor = (brief: UiBrief, page: UiBrief['pages'][number]) => (brief.roles.find((r) => r.code === page.role)?.kind === 'admin' ? 'overview' : 'list');

/** Seed tất định theo đề tài: cùng đề thì cùng 3 hướng (chạy lại dùng được cache). */
const seedOf = (b: UiBrief) => parseInt(sha256(`${b.projectName}|${b.systemType}|${b.uiStyle}`).slice(0, 8), 16) & 0x7fffffff;

const DirectionAi = z.object({
  directions: z.array(z.object({ id: z.string(), idea: z.string().min(1) })).min(1),
  recommended: z.string(),
  reason: z.string().min(1),
  keywords: z.array(z.string()).max(5).default([]),
});

interface Dealt {
  id: string;
  sheet: string;
  direction: Omit<UiDirection, 'idea'>;
}

/** Chạy draw.mjs của taste: --options để biết các hướng, rồi --style từng hướng để có bộ thông số. */
async function deal(o: UxOptions, brief: UiBrief, only?: string): Promise<Dealt[]> {
  const page = brief.pages[0]!;
  const work = join(o.uiDir, 'work');
  mkdirSync(work, { recursive: true });
  const draw = join(o.skillsDir, 'taste/scripts/draw.mjs');
  const seed = seedOf(brief);
  const base = ['--app', '--kind', drawKind(brief.systemType), '--brief', `${brief.projectName}: ${brief.systemType}; ${page.purpose}`, '--screens', screenFor(brief, page), '--theme', 'light', '--seed', String(seed)];
  // Trong VS Code, process.execPath là Electron: ELECTRON_RUN_AS_NODE để chạy script như Node, không mở cửa sổ editor.
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', TASTE_SKILL_HISTORY: join(work, 'history.json') };
  const opts = { cwd: work, env, timeout: 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true };
  // Chia lại hướng đã chọn: chỉ --style (không --options, vì --options bỏ qua các hướng có trong lịch sử của draw.mjs).
  const ids = only
    ? [only]
    : [...(await run(process.execPath, [draw, ...base, '--options', '3', '--out', join(work, 'options')], opts)).stdout.matchAll(/^## `([a-z-]+)`/gm)].map((m) => m[1]!).slice(0, 3);
  if (!ids.length) throw new Error('draw.mjs không chia được hướng nào cho đề tài này');
  const out: Dealt[] = [];
  for (const id of ids) {
    const dir = join(work, id);
    const sheet = (await run(process.execPath, [draw, ...base, '--style', id, '--out', dir], opts)).stdout;
    const d = JSON.parse(readFileSync(join(dir, 'direction.json'), 'utf8')) as { seed: number; style: { name: string; tokens: Record<string, unknown> & { font?: { family?: string }; radius?: { card?: number }; gap?: number } } };
    const t = d.style.tokens;
    const colors = Object.fromEntries(Object.entries(t).filter(([, v]) => typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v as string))) as Record<string, string>;
    out.push({ id, sheet, direction: { id, name: d.style.name, seed: d.seed, kind: 'app', tokens: { colors, font: t.font?.family ?? 'system-ui', radius: t.radius?.card ?? 8, gap: t.gap ?? 12 } } });
  }
  return out;
}

const b64 = (p: string) => readFileSync(p).toString('base64');
/** mockups/<hướng>/<trang>.html → <trang>.base.html: bản trước mọi yêu cầu sửa của người dùng. */
const baseOf = (htmlPath: string) => htmlPath.replace(/.html$/, '.base.html');

/**
 * Vẽ một trang theo một hướng, chụp + đo, tự sửa tối đa 2 vòng khi trượt cổng (gửi ảnh 1440 + 390 và lỗi cho AI).
 * HTML ghi vào mockups/<hướng>/<trang>.html; kết quả đo ở work/<hướng>/<trang>/.
 */
export async function drawPage(ctx: AgentContext, o: UxOptions, brief: UiBrief, page: UiBrief['pages'][number], dealt: Dealt, kb: string, prior?: { html: string; request: string }): Promise<UiPage> {
  const sys = (step: 'page' | 'fix' | 'revise') => uxSystem(step, { skillsDir: o.skillsDir, kind: 'app', projectName: brief.projectName, kb: `${dealt.sheet}\n\n${kb}` });
  const data = { tomTat: brief, trang: page, ...(prior ? { yeuCauSua: prior.request } : {}) };
  const htmlRel = join('mockups', dealt.id, `${page.id}.html`);
  const htmlPath = join(o.uiDir, htmlRel);
  mkdirSync(join(o.uiDir, 'mockups', dealt.id), { recursive: true });
  const inspect = o.inspect ?? inspectPage;
  const browser = o.browser === undefined ? findBrowser() : o.browser;
  const measure = () => inspect({ skillsDir: o.skillsDir, htmlPath, outDir: join(o.uiDir, 'work', dealt.id, page.id), kind: 'app', browser, cwd: join(o.uiDir, 'work', dealt.id) });

  let r = prior
    ? await askHtml(ctx, { promptVersion: UX_PROMPTS.revise, system: sys('revise'), data, text: `Bản hiện tại:\n\`\`\`html\n${prior.html}\n\`\`\`` })
    : await askHtml(ctx, { promptVersion: UX_PROMPTS.page, system: sys('page'), data });
  writeFileSync(htmlPath, r.html);
  let check = await measure();
  let rounds = 0;
  for (let errs = pageGates(r.html, page, brief, check); errs.length && rounds < UX_FIX_ROUNDS; errs = pageGates(r.html, page, brief, check)) {
    rounds++;
    const shot = (w: number) => check.shots.find((s) => s.w === w)?.path;
    const images = [shot(1440), shot(390)].filter((p): p is string => !!p && existsSync(p)).map((p) => ({ mediaType: 'image/jpeg' as const, base64: b64(p) }));
    r = await askHtml(ctx, {
      promptVersion: UX_PROMPTS.fix,
      system: sys('fix'),
      data,
      text: `Bản lượt trước:\n\`\`\`html\n${r.html}\n\`\`\`\n\nCổng AIPSO chưa đạt:\n${errs.map((e) => `- ${e}`).join('\n')}\n\nCảnh báo đo: ${check.warns.slice(0, 10).join(' | ') || 'không có'}\n\nẢnh chụp thật 1440 px và 390 px đính kèm.`,
      images,
    });
    writeFileSync(htmlPath, r.html);
    check = await measure();
  }
  // Bản gốc (sau tự sửa) cho các lần sửa theo yêu cầu ở M11.
  if (!prior) writeFileSync(baseOf(htmlPath), r.html);
  const rel = (p: string) => relative(o.uiDir, p).split('\\').join('/');
  return { id: page.id, name: page.name, direction: dealt.id, html: htmlRel.split('\\').join('/'), check: { ...check, shots: check.shots.map((s) => ({ ...s, path: rel(s.path) })) }, rounds, notes: r.notes.slice(0, 2000) };
}

/** Kiểm trình duyệt trước khi gọi AI: thiếu thì tạm dừng ngay với hướng dẫn cài Edge (không vẽ rồi mới báo). */
function requireBrowser(o: UxOptions): void {
  if (o.inspect) return;
  const b = o.browser === undefined ? findBrowser() : o.browser;
  if (!b) throw new AiUnavailableError('Không tìm thấy Microsoft Edge hoặc Google Chrome để chụp mockup. Cài Edge rồi bấm Chạy tiếp.');
}

const kbCache = new Map<string, Kb>();
const kbOf = (skillsDir: string) => {
  const k = kbCache.get(skillsDir) ?? loadKb(join(skillsDir, 'ui-ux-pro-max/data'));
  kbCache.set(skillsDir, k);
  return k;
};

/** Cổng của việc: mọi trang đạt cổng AIPSO sau tối đa 2 vòng tự sửa (trượt thì Agent tổng làm lại theo FR-43). */
export function uiPagesGate(uiDir: string, brief: UiBrief, pages: UiPage[]): string[] {
  return pages.flatMap((p) => {
    const page = brief.pages.find((x) => x.id === p.id);
    const path = join(uiDir, p.html);
    if (!page || !existsSync(path)) return [`Thiếu mockup ${p.html}`];
    return pageGates(readFileSync(path, 'utf8'), page, brief, p.check).map((e) => `[${p.direction}/${p.id}] ${e}`);
  });
}

/**
 * Agent UX/UI bước chia hướng (FR-68): code chia tối đa 3 hướng bằng draw.mjs và tra ui-ux-pro-max, AI viết ý tưởng
 * và chọn hướng đề xuất, rồi vẽ trang đại diện ở mỗi hướng song song, chụp + đo + tự sửa.
 */
export function uxDirectionTask(o: UxOptions): TeamTask<UiDirections> {
  return {
    id: 'ux-direction',
    agent: 'ux',
    step: 'design',
    version: [UX_PROMPTS.direction, UX_PROMPTS.page, UX_PROMPTS.fix].join('+'),
    inputs: ['uiBrief'],
    output: { kind: 'uiDirection', path: ARTIFACT_PATHS.uiDirection, schema: UiDirections },
    gate: (d, inputs) => uiPagesGate(o.uiDir, inputs.uiBrief as UiBrief, d.pages),
    run: async (ctx) => {
      const brief = ctx.inputs.uiBrief as UiBrief;
      requireBrowser(o);
      const kb = kbOf(o.skillsDir);
      const dealt = await deal(o, brief);
      const kbText = kbBrief(recommend(kb, { systemType: brief.systemType, uiStyle: brief.uiStyle }));
      const ai = await askStructured(ctx, {
        promptVersion: UX_PROMPTS.direction,
        system: uxSystem('direction', { skillsDir: o.skillsDir, kind: 'app', projectName: brief.projectName, kb: kbText }),
        schema: DirectionAi,
        data: { tomTat: brief, huong: dealt.map((d) => ({ id: d.id, ten: d.direction.name, boThongSo: d.sheet.slice(0, 1500) })) },
      });
      const ideaOf = new Map(ai.directions.map((d) => [d.id, d.idea]));
      const directions = dealt.map((d) => ({ ...d.direction, idea: ideaOf.get(d.id) ?? d.direction.name }));
      const recommended = dealt.some((d) => d.id === ai.recommended) ? ai.recommended : dealt[0]!.id;
      const page = brief.pages[0]!;
      const pages = await mapLimit(dealt, UX_CONCURRENCY, (d) => drawPage(ctx, o, brief, page, d, kbText));
      return UiDirections.parse({ directions, recommended, reason: ai.reason, pages });
    },
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Trang tổng design/ui/index.html: các hướng, mọi trang của hướng đã chọn, ảnh và link từng file (nút "Mở bằng trình duyệt"). */
export function renderUiIndex(brief: UiBrief, doc: UiDoc): string {
  const shot = (p: UiPage, w: number) => p.check.shots.find((s) => s.w === w)?.path;
  const card = (p: UiPage) => {
    const page = brief.pages.find((x) => x.id === p.id);
    const big = shot(p, 1440);
    const small = shot(p, 390);
    return `<article><h3>${esc(page?.name ?? p.id)}</h3><p><a href="${esc(p.html)}">Mở trang ${esc(p.id)}</a></p><div class="shots">${big ? `<img src="${esc(big)}" alt="${esc(page?.name ?? p.id)} ở 1440 px">` : ''}${small ? `<img class="phone" src="${esc(small)}" alt="${esc(page?.name ?? p.id)} ở 390 px">` : ''}</div></article>`;
  };
  const dirs = doc.directions
    .map((d) => `<li><b>${esc(d.name)}</b>${d.id === doc.recommended ? ' (đề xuất)' : ''}${d.id === doc.chosen ? ' · đã chọn' : ''}<br>${esc(d.idea)}</li>`)
    .join('');
  const chosen = doc.pages.filter((p) => p.direction === doc.chosen);
  const others = doc.pages.filter((p) => p.direction !== doc.chosen);
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Giao diện · ${esc(brief.projectName)}</title>
<style>body{margin:0;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#111;background:#f4f3f1}main{max-width:1400px;margin:0 auto;padding:24px}h1{font-size:24px;margin:0 0 4px}ul{padding-left:20px}article{background:#fff;border:1px solid #e3e1de;border-radius:8px;padding:16px;margin:16px 0}.shots{display:grid;grid-template-columns:1fr 200px;gap:12px;align-items:start}img{width:100%;border:1px solid #e3e1de;border-radius:6px}a{color:#1d5fbf}@media (max-width:640px){.shots{grid-template-columns:1fr}}</style></head>
<body><main><h1>Giao diện ${esc(brief.projectName)}</h1><p>${esc(doc.reason)}</p><h2>Hướng phong cách</h2><ul>${dirs}</ul>
<h2>Các trang theo hướng đã chọn</h2>${chosen.map(card).join('') || '<p>Chưa chọn hướng.</p>'}
${others.length ? `<h2>Trang đại diện của các hướng khác</h2>${others.map(card).join('')}` : ''}</main></body></html>
`;
}

/** Điểm duyệt chọn hướng ở M11 (FR-69): dừng ở cả hai cách chạy, trừ khi bật "Tự dùng giao diện đề xuất". */
export function approveUiTask(input: Pick<TeamInput, 'topic' | 'uiChoice' | 'uiRequests'>): TeamTask<UiApproval> {
  return {
    id: 'approve-ui',
    agent: 'orchestrator',
    step: 'design',
    // Chọn hướng, yêu cầu sửa ở M11 (L-01: trước đây đổi hướng hay gửi yêu cầu đều bị "Đã có, bỏ qua").
    userInput: { autoUi: input.topic.autoUi, uiChoice: input.uiChoice ?? null, uiRequests: input.uiRequests ?? [] },
    inputs: ['uiDirection'],
    output: { kind: 'uiApproval', path: ARTIFACT_PATHS.uiApproval, schema: UiApproval },
    run: async (ctx) => {
      const d = ctx.inputs.uiDirection as UiDirections;
      if (input.topic.autoUi) return { direction: d.recommended, by: 'auto', requests: input.uiRequests?.length ?? 0 };
      if (input.uiChoice && d.directions.some((x) => x.id === input.uiChoice)) return { direction: input.uiChoice, by: 'user', requests: input.uiRequests?.length ?? 0 };
      throw new AwaitUserError('M11', `Đã vẽ ${d.directions.length} hướng giao diện. Xem ở M11, chọn một hướng (hoặc gõ yêu cầu sửa) rồi bấm Chạy tiếp.`);
    },
  };
}

/** Vẽ các trang còn lại theo hướng đã chọn, áp yêu cầu sửa bằng lời (sửa trên HTML cũ), ghi ui.json và trang tổng. */
export function uxPagesTask(o: UxOptions, input: Pick<TeamInput, 'uiRequests'>): TeamTask<UiDoc> {
  return {
    id: 'ux-pages',
    agent: 'ux',
    step: 'design',
    userInput: { uiRequests: input.uiRequests ?? [] },
    version: [UX_PROMPTS.page, UX_PROMPTS.fix, UX_PROMPTS.revise].join('+'),
    inputs: ['uiBrief', 'uiDirection', 'uiApproval'],
    output: { kind: 'ui', path: ARTIFACT_PATHS.ui, schema: UiDoc },
    gate: (d, inputs) => uiPagesGate(o.uiDir, inputs.uiBrief as UiBrief, d.pages.filter((p) => p.direction === d.chosen)),
    run: async (ctx) => {
      const brief = ctx.inputs.uiBrief as UiBrief;
      const dirs = ctx.inputs.uiDirection as UiDirections;
      const chosen = (ctx.inputs.uiApproval as UiApproval).direction;
      const dealt = (await deal(o, brief, chosen))[0];
      if (!dealt) throw new Error(`Không chia lại được hướng ${chosen}`);
      const kbText = kbBrief(recommend(kbOf(o.skillsDir), { systemType: brief.systemType, uiStyle: brief.uiStyle }));
      const first = dirs.pages.find((p) => p.direction === chosen && p.id === brief.pages[0]!.id);
      const rest = await mapLimit(brief.pages.filter((p) => p.id !== first?.id), UX_CONCURRENCY, (p) => drawPage(ctx, o, brief, p, dealt, kbText));
      let pages = [...(first ? [first] : []), ...rest];
      const request = (input.uiRequests ?? []).join('\n');
      if (request) {
        // Sửa luôn đi từ bản gốc (lưu lúc vẽ lần đầu) + mọi yêu cầu, không áp chồng lên bản đã sửa (cùng đầu vào thì trúng cache).
        pages = await mapLimit(pages, UX_CONCURRENCY, (p) => drawPage(ctx, o, brief, brief.pages.find((x) => x.id === p.id)!, dealt, kbText, { html: readFileSync(baseOf(join(o.uiDir, p.html)), 'utf8'), request }));
      }
      const doc = UiDoc.parse({ directions: dirs.directions, recommended: dirs.recommended, reason: dirs.reason, chosen, pages: [...pages, ...dirs.pages.filter((p) => p.direction !== chosen)] });
      writeFileSync(join(o.uiDir, 'index.html'), renderUiIndex(brief, doc));
      return doc;
    },
  };
}

const UiFinal = z.object({ by: z.enum(['user', 'auto']), uiHash: z.string() });

/** Duyệt giao diện trước khi dựng khung (SRS 2.6): người dùng bấm "Duyệt giao diện" ở M11. */
export function approveUiFinalTask(input: Pick<TeamInput, 'topic'>, approvals: Approvals): TeamTask<z.infer<typeof UiFinal>> {
  return {
    id: 'approve-ui-final',
    agent: 'orchestrator',
    step: 'design',
    userInput: { autoUi: input.topic.autoUi },
    inputs: ['ui'],
    output: { kind: 'uiFinal', path: ARTIFACT_PATHS.uiFinal, schema: UiFinal },
    run: async (ctx) => {
      const uiHash = sha256(stableJson(ctx.inputs.ui));
      if (input.topic.autoUi) return { by: 'auto', uiHash };
      if (approvals.ui?.hash === uiHash) return { by: 'user', uiHash };
      throw new AwaitUserError('M11', 'Đã vẽ đủ các trang. Xem ở M11 rồi bấm "Duyệt giao diện" để dựng khung, hoặc gõ yêu cầu sửa.');
    },
  };
}
