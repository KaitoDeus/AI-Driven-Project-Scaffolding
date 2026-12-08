import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Blueprint, type DesignTheme } from '@aipso/blueprint';
import type { G3Report, UiDoc } from '@aipso/contracts';
import { renderDesign } from '../../render/docs';
import { renderIndexCss } from '../../scaffold/s1';
import type { BuildPart } from '../../assemble/modules';
import { anchor } from '../../util';

/**
 * Gói ngữ cảnh cho từng phần build (docs/build/<phần>.md): AIPSO trích sẵn đúng task, đúng các mục tài liệu task ghi ở
 * "Đọc", quy tắc nghiệp vụ (nằm trong mục requirement), trang mẫu giao diện đã duyệt. Mỗi phần build là một phiên Claude
 * Code mới (như /clear): phiên mở đầu bằng một file gọn thay vì tự tìm và đọc cả bộ tài liệu khoảng 120 KB, rồi gửi lại
 * ở mọi lượt.
 */

/** File nguyên (không có #mục) nhỏ hơn mức này thì chép cả file; lớn hơn thì chỉ trỏ tới. */
const WHOLE_FILE_MAX = 6_000;
/** Một mục tài liệu dài hơn mức này thì cắt, ghi chỗ đọc tiếp. */
const SECTION_MAX = 12_000;
/** Cả gói tối đa: quá thì các mục sau chỉ trỏ tới (giữ phiên gọn, không chép lại cả bộ tài liệu). */
const BRIEF_MAX = 60_000;

export const briefPath = (partDir: string) => `docs/build/${partDir}.md`;

/** Khối task trong TASKS.md (từ dòng "- [ ] **Txx –" tới task sau hoặc mục ## sau), bỏ dấu tick. */
export function taskBlockOf(md: string, id: string): string | null {
  const start = md.search(new RegExp(`^- \\[[ xX]\\] \\*\\*${id} –`, 'm'));
  if (start < 0) return null;
  const rest = md.slice(start + 1);
  const next = rest.search(/^- \[[ xX]\] \*\*T\d+ –|^## /m);
  return (next < 0 ? md.slice(start) : md.slice(start, start + 1 + next)).trimEnd().replace(/^- \[[xX]\]/, '- [ ]');
}

/** Tài liệu task ghi ở dòng "Đọc:" (`file` hoặc `file#mục`), theo thứ tự, không trùng. */
export function readRefs(block: string): string[] {
  const line = block.split('\n').find((l) => /^\s*- Đọc:/.test(l));
  if (!line) return [];
  return [...new Set([...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]!))];
}

/** Mã requirement ở dòng "Yêu cầu:" của task. */
export function reqIds(block: string): string[] {
  const line = block.split('\n').find((l) => /Yêu cầu:/.test(l)) ?? '';
  return [...new Set(line.slice(line.indexOf('Yêu cầu:')).match(/\bR\d{2,}\b/g) ?? [])];
}

/** Một mục markdown theo anchor kiểu GitHub: từ tiêu đề tới tiêu đề cùng cấp hoặc cao hơn kế tiếp. */
export function sectionOf(md: string, id: string): string | null {
  const lines = md.split('\n');
  let fence = false;
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^```/.test(l)) fence = !fence;
    if (fence) continue;
    const h = /^(#{1,6}) (.+)$/.exec(l);
    if (!h) continue;
    if (start >= 0 && h[1]!.length <= level) return lines.slice(start, i).join('\n').trimEnd();
    if (start < 0 && anchor(h[2]!) === id) {
      start = i;
      level = h[1]!.length;
    }
  }
  return start >= 0 ? lines.slice(start).join('\n').trimEnd() : null;
}

/** Hạ cấp tiêu đề trong phần trích xuống dưới mục "### `file`" của gói (tối đa cấp 6), giữ cấu trúc gói rõ ràng. */
function demote(md: string): string {
  let fence = false;
  return md
    .split('\n')
    .map((l) => {
      if (/^```/.test(l)) fence = !fence;
      const h = fence ? null : /^(#{1,6}) /.exec(l);
      return h ? `${'#'.repeat(Math.min(6, h[1]!.length + 3))}${l.slice(h[1]!.length)}` : l;
    })
    .join('\n');
}

export interface BriefInput {
  part: BuildPart;
  tasksMd: string;
  /** Đọc file trong khung (đường dẫn tương đối); null nếu không có. */
  read(path: string): string | null;
  /** Kết quả G3 (nền tảng: khung đã cài và chạy được, không làm lại). */
  g3?: G3Report | null;
  /** Trang mẫu đã duyệt ở M11 đã chép vào khung: đường dẫn, tên trang, requirement của trang. */
  mockups?: { path: string; name: string; requirements: string[]; route?: string }[];
  /** Quy tắc nghiệp vụ của Mô hình nghiệp vụ (.aipso/spec/domain.json): khung cũ chưa ghi BR vào REQUIREMENTS.md thì lấy từ đây. */
  rules?: { code: string; statement: string; requirements: string[] }[];
}

/** Nội dung docs/build/<phần>.md. Tất định: cùng đầu vào ra cùng chữ (không thời gian). */
export function buildBrief(i: BriefInput): string {
  const { part } = i;
  const blocks = part.taskIds.map((id) => taskBlockOf(i.tasksMd, id)).filter((b): b is string => !!b);
  const reqs = new Set(blocks.flatMap(reqIds));
  const refs = [...new Set(blocks.flatMap(readRefs))];
  const out: string[] = [
    `# Ngữ cảnh build: ${part.taskIds.join(', ')}`,
    '',
    '> AIPSO trích sẵn từ tài liệu khung cho đúng phần này. Đọc file này trước; chỉ mở tài liệu gốc khi cần chi tiết không có ở đây,',
    '> và khi mở thì đọc đúng mục (Grep tiêu đề) thay vì đọc cả file. Không sửa file này.',
    '',
    '## Task',
    '',
    ...blocks,
  ];

  if (part.key === 'foundation' && i.g3?.status === 'passed') {
    const ok = (i.g3.steps ?? []).filter((s) => s.ok).map((s) => s.id);
    out.push(
      '',
      '## Khung đã chạy được (G3 đạt)',
      '',
      `AIPSO đã cài và kiểm khung trước khi build${ok.length ? `: ${ok.join(', ')} đều đạt` : ''} (có bật DB, \`/api/health\` báo \`db: ok\`).`,
      '- `node_modules`, `.env`, Prisma client đã có: KHÔNG cài lại, KHÔNG khởi tạo lại, KHÔNG đổi phiên bản.',
      '- T01 chỉ chạy lệnh "Kiểm tra" của T01 để xác nhận; làm tiếp T02, T03 ở phần còn thiếu (migration, seed, khung frontend).',
    );
  }

  const pages = (i.mockups ?? []).filter((m) => !part.key.startsWith('mod:') || m.requirements.some((r) => reqs.has(r)));
  if (pages.length) {
    out.push(
      '',
      '## Giao diện đã duyệt (M11)',
      '',
      'Người dùng đã duyệt các trang mẫu HTML dưới đây. Làm trang web GIỐNG mẫu: bố cục, các khối và thứ tự, thành phần (thẻ, lưới, thanh, huy hiệu, hình SVG…), màu, chữ, khoảng cách. Mở file mẫu và chép cấu trúc, đừng tự thiết kế lại.',
      '- Đoạn mô tả bố cục bằng chữ trong FRONTEND.md khác mẫu thì theo MẪU.',
      '- Route, `data-testid`, thông báo nguyên văn, hành vi, dữ liệu thật: theo FRONTEND.md và API (test nghiệm thu dùng). Mẫu có mục không có trong đặc tả thì bỏ mục đó.',
      '- Dữ liệu trong mẫu chỉ là ví dụ. Token màu, chữ, bo góc ở `docs/DESIGN.md` (đã theo giao diện này).',
    );
    out.push(...pages.map((m) => `- \`${m.path}\`${m.route ? ` → trang \`${m.route}\`` : ''}: ${m.name}${m.requirements.length ? ` (${m.requirements.join(', ')})` : ''}`));
  }

  if (refs.length) out.push('', '## Trích tài liệu task cần đọc');
  let size = out.join('\n').length;
  const skipped: string[] = [];
  const whole = new Set<string>();
  for (const ref of refs) {
    const [file, id] = ref.split('#') as [string, string | undefined];
    // Đã chép cả file thì bỏ các mục của chính file đó (không chép hai lần).
    if (id && whole.has(file)) continue;
    const text = i.read(file);
    if (text === null) continue;
    let body: string | null;
    if (id) {
      const sec = sectionOf(text, id);
      body = sec === null ? null : sec.length > SECTION_MAX ? `${sec.slice(0, SECTION_MAX)}\n\n…(còn tiếp, đọc \`${ref}\`)` : sec;
    } else {
      body = text.length <= WHOLE_FILE_MAX ? text.trimEnd() : null;
    }
    if (body === null || size + body.length > BRIEF_MAX) {
      skipped.push(ref);
      continue;
    }
    // Tiêu đề trong phần trích hạ xuống dưới mục này, để không lẫn với cấu trúc của gói.
    out.push('', `### \`${ref}\``, '', demote(body));
    if (!id) whole.add(file);
    size += body.length;
  }
  if (skipped.length) out.push('', '## Đọc thêm khi cần (không chép vào đây vì dài)', ...skipped.map((r) => `- \`${r}\``));
  // Quy tắc nghiệp vụ của phần này chưa có trong phần trích (khung dựng trước khi REQUIREMENTS.md có BR): thêm từ Mô hình nghiệp vụ.
  const text = out.join('\n');
  const mine = (i.rules ?? []).filter((r) => (!part.key.startsWith('mod:') || r.requirements.some((x) => reqs.has(x))) && !text.includes(r.code));
  if (mine.length) {
    out.push('', '## Quy tắc nghiệp vụ (Mô hình nghiệp vụ)', '', 'Bắt buộc làm đúng; test và kiểm tra theo đúng các quy tắc này:');
    out.push(...mine.map((r) => `- \`${r.code}\` ${r.statement}${r.requirements.length ? ` (${r.requirements.join(', ')})` : ''}`));
  }
  return `${out.join('\n')}\n`;
}

/** Trang mẫu của hướng đã duyệt, đọc từ .aipso/design/ui (ui.json, brief.json, final.json). */
export function approvedMockups(aipsoDir: string): { src: string; dest: string; name: string; requirements: string[]; route?: string }[] {
  const ui = readJson(join(aipsoDir, 'design', 'ui', 'ui.json')) as { chosen?: string | null; pages?: { id: string; name?: string; direction: string; html: string }[] } | null;
  if (!ui?.chosen || !existsSync(join(aipsoDir, 'design', 'ui', 'final.json'))) return [];
  const brief = readJson(join(aipsoDir, 'design', 'ui', 'brief.json')) as { pages?: { id: string; name: string; requirements: string[]; route?: string }[] } | null;
  return (ui.pages ?? [])
    .filter((p) => p.direction === ui.chosen && /^[a-z0-9][a-z0-9-]*$/.test(p.id) && !p.html.includes('..'))
    .map((p) => {
      const b = brief?.pages?.find((x) => x.id === p.id);
      return { src: join(aipsoDir, 'design', 'ui', p.html), dest: `docs/mockups/${p.id}.html`, name: p.name || b?.name || p.id, requirements: b?.requirements ?? [], ...(b?.route ? { route: b.route } : {}) };
    })
    .filter((m) => existsSync(m.src));
}

/** Giao diện đã duyệt ở M11 (ui.json + final.json): hướng đã chọn thành theme; chưa duyệt hoặc không bật UX/UI thì không có. */
export function approvedTheme(ui: UiDoc | null | undefined, final: unknown): DesignTheme | undefined {
  if (!ui || !final || !ui.chosen) return undefined;
  const d = ui.directions?.find((x) => x.id === ui.chosen);
  if (!d) return undefined;
  const colors = Object.fromEntries(Object.entries(d.tokens.colors).filter(([, v]) => /^#[0-9a-fA-F]{6}$/.test(v)));
  return { name: d.name, idea: d.idea, colors, font: d.tokens.font, radius: Math.max(0, Math.min(32, Math.round(d.tokens.radius))) };
}

/**
 * Áp giao diện đã duyệt ở M11 vào khung lúc bắt đầu build: Agent UX/UI chỉ vẽ, khung dựng theo preset (không phải dựng
 * lại khi giao diện đổi); bước build viết lại token ở docs/DESIGN.md và frontend/src/styles/index.css theo hướng đã chọn
 * rồi Build Agent làm giao diện theo đó. Chưa duyệt, không có blueprint.json, hoặc index.css không phải bản AIPSO sinh
 * (người dùng đã tự sửa) thì không đụng tới. Trả các file đã ghi.
 */
export function applyApprovedTheme(khung: string, aipsoDir: string): string[] {
  const theme = approvedTheme(readJson(join(aipsoDir, 'design', 'ui', 'ui.json')) as UiDoc | null, readJson(join(aipsoDir, 'design', 'ui', 'final.json')));
  if (!theme) return [];
  const raw = readJson(join(khung, 'blueprint.json'));
  const parsed = Blueprint.safeParse(raw);
  if (!parsed.success) return [];
  const bp = { ...parsed.data, design: { ...parsed.data.design, theme } };
  const written: string[] = [];
  const css = join(khung, 'frontend', 'src', 'styles', 'index.css');
  if (existsSync(css) && readFileSync(css, 'utf8').includes('Token DO AIPSO SINH')) {
    writeFileSync(css, renderIndexCss(bp), 'utf8');
    written.push('frontend/src/styles/index.css');
  }
  const design = join(khung, 'docs', 'DESIGN.md');
  if (existsSync(design)) {
    writeFileSync(design, renderDesign({ bp }), 'utf8');
    written.push('docs/DESIGN.md');
  }
  return written;
}

/** Dữ liệu artifact .aipso: phần "data" nếu có vỏ meta. */
function readJson(path: string): unknown {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { data?: unknown; meta?: unknown };
    return j && typeof j === 'object' && 'meta' in j && 'data' in j ? j.data : j;
  } catch {
    return null;
  }
}

/**
 * Agent tổng ghi gói ngữ cảnh mọi phần + chép trang mẫu đã duyệt vào khung, trước commit "khung trước khi build" (bước
 * kiểm trước khi build). Build Agent không sửa được docs/ nên các file này giữ nguyên suốt lần build.
 */
export function writeBuildContext(o: { khung: string; aipsoDir: string; parts: { part: BuildPart; dir: string }[]; g3: G3Report | null }): string[] {
  const written: string[] = [];
  const write = (rel: string, text: string) => {
    const abs = join(o.khung, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
    written.push(rel);
  };
  // Giao diện M11 áp vào khung trước, để gói ngữ cảnh trích DESIGN.md đã theo giao diện đó.
  written.push(...applyApprovedTheme(o.khung, o.aipsoDir));
  const mockups = approvedMockups(o.aipsoDir);
  for (const m of mockups) {
    mkdirSync(dirname(join(o.khung, m.dest)), { recursive: true });
    copyFileSync(m.src, join(o.khung, m.dest));
    written.push(m.dest);
  }
  const read = (rel: string) => (existsSync(join(o.khung, rel)) ? readFileSync(join(o.khung, rel), 'utf8') : null);
  const tasksMd = read('docs/TASKS.md') ?? '';
  const domain = readJson(join(o.aipsoDir, 'spec', 'domain.json')) as { rules?: { code: string; statement: string; requirements?: string[] }[] } | null;
  const rules = (domain?.rules ?? []).map((r) => ({ code: r.code, statement: r.statement, requirements: r.requirements ?? [] }));
  for (const { part, dir } of o.parts) {
    write(briefPath(dir), buildBrief({ part, tasksMd, read, g3: o.g3, rules, mockups: mockups.map((m) => ({ path: m.dest, name: m.name, requirements: m.requirements, ...(m.route ? { route: m.route } : {}) })) }));
  }
  return written;
}
