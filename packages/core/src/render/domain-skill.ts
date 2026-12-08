import type { Blueprint } from '@aipso/blueprint';
import { lifecycleFile } from './docs';

/** Tên skill nghiệp vụ trong gói: cố định để TASKS.md trỏ tới. */
export const DOMAIN_SKILL = 'domain-rules';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Module chứa requirement (để biết quy tắc kiểm ở service nào). */
function moduleOf(bp: Blueprint, req: string): string | null {
  return bp.modules.find((m) => m.requirements.includes(req as never))?.id ?? null;
}

/** Module có quy tắc nghiệp vụ hoặc vòng đời trạng thái: task của module đó dùng skill nghiệp vụ. */
export function domainModules(bp: Blueprint): Set<string> {
  const out = new Set<string>();
  for (const r of bp.businessRules ?? []) for (const req of r.requirements) { const m = moduleOf(bp, req); if (m) out.add(m); }
  for (const l of bp.lifecycles) out.add(l.module);
  return out;
}

/**
 * Skill nghiệp vụ riêng của đề (S2-23), ghép tất định từ quy tắc BR- và vòng đời ST- của Mô hình nghiệp vụ.
 * Cấu trúc theo skill-creator của Anthropic: frontmatter name/description nói rõ khi nào dùng, rồi các bước và ví dụ.
 * Đề không có quy tắc nào thì không sinh.
 */
export function renderDomainSkill(bp: Blueprint): string | null {
  const rules = bp.businessRules ?? [];
  if (!rules.length && !bp.lifecycles.length) return null;
  const mods = [...domainModules(bp)].sort();
  const entities = [...new Set(bp.lifecycles.map((l) => l.entity))];
  const what = [rules.length ? `${rules.length} quy tắc nghiệp vụ (${rules.map((r) => r.code).join(', ')})` : '', bp.lifecycles.length ? `vòng đời trạng thái ${bp.lifecycles.map((l) => `${l.entity}.${l.field}`).join(', ')}` : ''].filter(Boolean).join(' và ');
  const out = [
    '---',
    `name: ${DOMAIN_SKILL}`,
    `description: Quy tắc nghiệp vụ của ${bp.project.name.replace(/\n/g, ' ')} - ${what}. Dùng khi viết hoặc sửa service, controller, DTO, trang của module ${mods.join(', ')}${entities.length ? `, hoặc bất kỳ code nào đổi trạng thái ${entities.join(', ')}` : ''}; dùng cả khi viết test cho các module này.`,
    '---',
    '',
    `# Skill: ${DOMAIN_SKILL} (${bp.project.name})`,
    '',
    'Sinh từ Mô hình nghiệp vụ của đề, không sửa tay. Nguồn chuẩn vẫn là `docs/REQUIREMENTS.md` (mục quy tắc nghiệp vụ, thông báo lỗi nguyên văn) và `docs/ARCHITECTURE.md`; skill này gom lại để không bỏ sót khi code.',
    '',
    '## Khi nào dùng',
    `- Task của module ${mods.map((m) => `\`${m}\``).join(', ')}.`,
    '- Mọi chỗ ghi dữ liệu có điều kiện (giới hạn, sức chứa, đúng thứ tự trạng thái, quyền theo vai trò).',
    '',
  ];
  if (rules.length) {
    out.push(
      '## Quy tắc nghiệp vụ',
      '',
      '| Mã | Quy tắc | Yêu cầu | Kiểm ở |',
      '|---|---|---|---|',
      ...rules.map((r) => {
        const ms = [...new Set(r.requirements.map((q) => moduleOf(bp, q)).filter((m): m is string => !!m))];
        return `| ${r.code} | ${cell(r.statement)} | ${r.requirements.join(', ') || '—'} | ${ms.length ? ms.map((m) => `service của module \`${m}\``).join(', ') : 'service liên quan'} |`;
      }),
      '',
    );
  }
  if (bp.lifecycles.length) {
    out.push('## Vòng đời trạng thái', '');
    for (const l of bp.lifecycles) {
      out.push(
        `### ${l.code} · ${l.entity}.${l.field} (enum \`${l.enum}\`, module \`${l.module}\`)`,
        '',
        `Hàm kiểm có sẵn trong khung: \`${lifecycleFile(l)}\`. Chuyển không có trong bảng: service trả 409, không ghi.`,
        '',
        '| Từ | Sang | Vai trò | Yêu cầu |',
        '|---|---|---|---|',
        ...l.transitions.map((t) => `| ${cell(t.from)} | ${cell(t.to)} | ${cell(t.by)} | ${t.requirement} |`),
        '',
      );
    }
  }
  out.push(
    '## Các bước',
    '1. Đọc requirement của task trong `docs/REQUIREMENTS.md`; ghi ra quy tắc BR- và vòng đời ST- nào áp vào.',
    '2. Viết unit test cho từng quy tắc trước (ca đạt, ca vượt giới hạn, ca sai thứ tự), dùng thông báo lỗi nguyên văn của REQUIREMENTS.md.',
    '3. Kiểm quy tắc trong service, không chỉ ở frontend. Kiểm điều kiện rồi ghi nằm trong một giao dịch (xem `rules/database.md`).',
    '4. Đổi trạng thái chỉ qua hàm kiểm của vòng đời; không gán thẳng trạng thái mới.',
    '5. Frontend hiện đúng thông báo lỗi API trả về, không tự viết câu khác.',
    '',
    '## Ví dụ',
  );
  const r0 = rules[0];
  if (r0) out.push(`- ${r0.code}: "${cell(r0.statement)}" → test "từ chối khi vi phạm ${r0.code}" ở service, API trả lỗi 4xx với thông báo nguyên văn; test "chấp nhận khi vừa đủ giới hạn".`);
  const l0 = bp.lifecycles[0];
  const t0 = l0?.transitions[0];
  if (l0 && t0) out.push(`- ${l0.code}: ${t0.from} → ${t0.to} đạt; bỏ qua bước hoặc quay ngược trả 409.`);
  return `${out.join('\n')}\n`;
}
