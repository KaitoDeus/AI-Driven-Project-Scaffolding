/**
 * Vùng sở hữu của Build Agent (spec mục 7.3): kiểm diff bằng code sau mỗi phiên, không chỉ tin quyền của Claude Code.
 * Agent tổng tự tick docs/TASKS.md và ghi DECISIONS.md trên nhánh chính sau khi ghép, nên Agent không được sửa hai file
 * này: hai module chạy song song không bao giờ xung đột ở đó.
 */
export const BUILD_FORBIDDEN: RegExp[] = [
  /^docs\//,
  /^acceptance\//,
  /^CONSTITUTION\.md$/,
  /^PROMPT\.md$/,
  /^DECISIONS\.md$/,
  /^PROCESS\.md$/,
  /^HISTORY\.md$/,
  /^backend\/prisma\/schema\.prisma$/,
  /^\.aipso\//,
  /^playwright\.config\.ts$/,
  /(^|\/)package-lock\.json$/,
  // Cấu hình của chính cổng G4: Agent đổi được là nới được lint, typecheck, quy tắc, quyền (review cuối, I7).
  /(^|\/)eslint\.config\.[cm]?js$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /^scripts\/forbidden\.mjs$/,
  /^forbidden-patterns\.json$/,
  /^\.claude\//,
  /^rules\//,
];

/** Glob đơn giản của vùng sở hữu: "thư/mục/**" (mọi file bên dưới) hoặc đường dẫn file chính xác. */
export function inZone(path: string, zone: string[]): boolean {
  return zone.some((z) => (z.endsWith('/**') ? path.startsWith(z.slice(0, -2)) : path === z));
}

export interface ZoneOptions {
  /** Task tích hợp: được viết docs/HDSD.md. */
  allowHdsd?: boolean;
  /** Task tích hợp: được cập nhật PROCESS.md, HISTORY.md. */
  allowNotes?: boolean;
}

/** Đường dẫn vi phạm: file cấm, hoặc ngoài vùng khi zone khác rỗng (zone rỗng = không giới hạn thư mục). */
export function zoneViolations(changed: string[], zone: string[], o: ZoneOptions = {}): string[] {
  // Ảnh bằng chứng của skill browser-check (S2-25): mọi task được thêm ảnh vào docs/evidence/, không file khác.
  const evidence = (p: string) => /^docs\/evidence\/[^/]+\.(png|jpe?g|webp)$/i.test(p);
  const allowed = (p: string) => evidence(p) || (o.allowHdsd && p === 'docs/HDSD.md') || (o.allowNotes && (p === 'PROCESS.md' || p === 'HISTORY.md'));
  return changed.filter((p) => !allowed(p) && (BUILD_FORBIDDEN.some((re) => re.test(p)) || (zone.length > 0 && !inZone(p, zone))));
}

/**
 * Thay đổi chỉ do Agent tổng ghi (dừng giữa lúc ghi tick/giả định và commit): docs/TASKS.md chỉ khác dấu tick,
 * DECISIONS.md chỉ thêm dòng giả định Dxxx. Không tính là vi phạm, không cất stash.
 */
export function orchestratorOnly(path: string, before: string | null, after: string | null): boolean {
  if (before === null || after === null) return false;
  if (path === 'docs/TASKS.md') return before.replace(/^- \[[xX]\]/gm, '- [ ]') === after.replace(/^- \[[xX]\]/gm, '- [ ]');
  if (path === 'DECISIONS.md') {
    const strip = (t: string) => t.split('\n').filter((l) => !/^\| D\d+ \|/.test(l)).join('\n');
    return strip(before) === strip(after);
  }
  return false;
}

/** Tick task trong docs/TASKS.md ("- [ ] **T05 –" → "- [x] **T05 –"); chạy lại không đổi gì thêm. */
export function tickTasks(md: string, ids: string[]): string {
  let out = md;
  for (const id of ids) out = out.replace(new RegExp(`^- \\[ \\] \\*\\*${id} –`, 'm'), `- [x] **${id} –`);
  return out;
}

/**
 * Thêm giả định của Agent vào bảng "Giả định" của DECISIONS.md, đánh số Dxxx tiếp theo.
 * Mỗi giả định dạng "vấn đề | quyết định | căn cứ" (thiếu cột thì để trống).
 */
export function appendDecisions(md: string, task: string, lines: string[]): string {
  if (!lines.length) return md;
  const head = md.indexOf('## Giả định');
  if (head < 0) return `${md.trimEnd()}\n\n## Giả định\n| ID | Task | Vấn đề | Quyết định | Căn cứ |\n|---|---|---|---|---|\n${rows(1, task, lines).join('\n')}\n`;
  const next = md.indexOf('\n## ', head + 1);
  const section = next < 0 ? md.slice(head) : md.slice(head, next);
  const used = [...section.matchAll(/^\| D(\d+) \|/gm)].map((m) => Number(m[1]));
  const body = section.trimEnd();
  const added = `${body}\n${rows(Math.max(0, ...used) + 1, task, lines).join('\n')}\n`;
  return md.slice(0, head) + added + (next < 0 ? '' : md.slice(next));
}

function rows(from: number, task: string, lines: string[]): string[] {
  return lines.map((l, i) => {
    const cols = l.split('|').map((c) => c.trim().replace(/\r?\n/g, ' '));
    while (cols.length < 3) cols.push('');
    return `| D${String(from + i).padStart(3, '0')} | ${task} | ${cols.slice(0, 3).join(' | ')} |`;
  });
}

export interface BuildVerdict {
  done: boolean;
  assumptions: string[];
  /** File chung Agent cần sửa mà ngoài vùng sở hữu (Agent tổng chạy phiên ngắn trên nhánh chính). */
  needShared: { path: string; why: string }[];
}

/** Dòng JSON kết thúc của phiên build: {"done":true,"assumptions":[...],"needShared":[...]}. Không có thì chưa xong. */
export function parseBuildVerdict(text: string): BuildVerdict {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
  for (const l of lines.reverse()) {
    try {
      const j = JSON.parse(l) as { done?: unknown; assumptions?: unknown; needShared?: unknown };
      if (typeof j.done !== 'boolean') continue;
      const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
      const shared = Array.isArray(j.needShared) ? j.needShared : [];
      return {
        done: j.done,
        assumptions: Array.isArray(j.assumptions) ? j.assumptions.filter(str) : [],
        needShared: shared
          .map((x) => x as { path?: unknown; why?: unknown })
          .filter((x) => str(x.path))
          .map((x) => ({ path: (x.path as string).replace(/\\/g, '/'), why: str(x.why) ? x.why : '' })),
      };
    } catch {
      /* dòng khác */
    }
  }
  return { done: false, assumptions: [], needShared: [] };
}
