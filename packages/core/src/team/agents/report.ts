import {
  ARCH_LABEL,
  CRITIC_KIND_LABEL,
  STRESS_LABEL,
  QUALITY_CRITERIA,
  QUALITY_LABEL,
  G1_THRESHOLD,
  type Acceptance,
  type ArchReview,
  type ArchitectureDoc,
  type Confirmed,
  type CriticReview,
  type DomainModel,
  type Proposal,
  type QualityReview,
  type ScaffoldReport,
  type SpecDoc,
} from '@aipso/contracts';
import { ROLE_KIND_LABEL, type Blueprint } from '@aipso/blueprint';
import { table } from '../../util';

export interface ReportInputs {
  proposal: Proposal;
  confirmed: Confirmed;
  spec: SpecDoc;
  domain: DomainModel;
  acceptance: Acceptance;
  review: QualityReview;
  /** Lỗ hổng của Agent Phản biện (tick thêm); không bật thì không có. Dữ liệu cũ để lỗ hổng trong review.issues. */
  criticReview?: CriticReview | null;
  /** false khi không bật Agent Tiêu chí chấp nhận (acceptance rỗng). */
  hasAcceptance?: boolean;
  architecture: ArchitectureDoc;
  /** Không có ở dữ liệu cũ (trước FR-55). */
  archReview?: ArchReview | null;
  bp: Blueprint;
  report: ScaffoldReport;
  runId: string;
}

const n = (x: number) => x.toLocaleString('vi-VN');
const count = <T>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;

/**
 * BAO-CAO-KHUNG.md: báo cáo dễ đọc sau khi dựng khung (mục – nội dung – Agent làm ra) kèm số liệu thật của lần chạy,
 * để người dùng báo cáo hoặc kiểm tra nhanh. Tất định theo dữ liệu .aipso/ (không ghi thời điểm).
 */
export function renderScaffoldReport(i: ReportInputs): string {
  const { bp, spec, domain, acceptance, review, architecture: arch, report } = i;
  const issues = i.criticReview?.issues ?? review.issues;
  const hasAcc = i.hasAcceptance !== false;
  const hasCritic = !!i.criticReview || review.issues.length > 0 || review.ticketsOpened > 0;
  const reqs = spec.requirements;
  const nfrMapped = bp.nfrTrace.filter((t) => t.setting).length;
  const chosen = arch.scores.find((s) => s.pattern === arch.pattern)!;
  const ranked = [...arch.scores].sort((a, b) => b.score - a.score);
  const kinds = (k: Acceptance['scenarios'][number]['kind']) => count(acceptance.scenarios, (s) => s.kind === k);
  const accounts = (role: string) => bp.seed.accounts.filter((a) => a.role === role).map((a) => a.email).join(', ') || '—';
  const g3 = `${report.validator.errors} lỗi, ${report.validator.warnings} cảnh báo`;
  const aipsoBugs = report.validator.issues.filter((x) => x.startsWith('[lỗi mẫu AIPSO]'));

  return [
    `# Báo cáo khung project: ${bp.project.name}`,
    '',
    `> Do AIPSO sinh sau khi dựng khung (lần chạy \`${i.runId}\`). Số liệu lấy từ \`.aipso/\` của dự án. Khung đã qua cổng G3 (Validator ${g3}).`,
    '',
    ...(aipsoBugs.length ? ['> **Có lỗi mẫu AIPSO** (không ảnh hưởng chạy khung, Agent không sửa được). Báo nhóm phát triển kèm các dòng sau:', ...aipsoBugs.map((x) => `> - ${x}`), ''] : []),
    '## 1. Số liệu chính',
    '',
    table(['Chỉ số', 'Giá trị'], [
      ['Chức năng đã chốt', `${n(i.confirmed.features.length)} (lộ trình sau: ${n(i.proposal.roadmap.length)})`],
      ['Requirement', `${n(reqs.length)}`],
      ['Phân theo ưu tiên', `Must ${count(reqs, (r) => r.priority === 'Must')} · Should ${count(reqs, (r) => r.priority === 'Should')} · Could ${count(reqs, (r) => r.priority === 'Could')}`],
      ['Yêu cầu phi chức năng', `${n(spec.nonFunctional.length)} (${nfrMapped} thành cấu hình khung)`],
      ['Kịch bản chấp nhận (GWT)', hasAcc ? `${n(acceptance.scenarios.length)} (luồng thuận ${kinds('happy')} · lỗi ${kinds('error')} · biên ${kinds('edge')})` : 'Không bật Agent Tiêu chí chấp nhận'],
      ['Điểm chất lượng ISO/IEC/IEEE 29148', `${Math.round(review.score)}/100 (ngưỡng G1: ${G1_THRESHOLD})`],
      ['Mẫu kiến trúc', `${ARCH_LABEL[arch.pattern]} (${chosen.score} điểm)`],
      ['Module', `${n(bp.modules.length)}`],
      ['Vai trò', `${n(bp.roles.length)}`],
      ['Bảng dữ liệu', `${n(bp.entities.length)}`],
      ['Quy tắc nghiệp vụ (BR)', `${n(domain.rules.length)}`],
      ['Vòng đời trạng thái (ST)', `${n(domain.states.length)}`],
      ['API', `${n(bp.endpoints.length)}`],
      ['Trang', `${n(bp.pages.length)}`],
      ['File khung', `${n(report.files)}`],
      ['Validator (G3)', g3],
    ]),
    '',
    '## 2. Mục – nội dung – Agent làm ra',
    '',
    table(['Mục', 'Nội dung', 'Agent làm ra', 'File'], [
      ['Bộ chức năng', `${i.confirmed.features.length} chức năng, ${i.proposal.roadmap.length} chức năng lộ trình, ${i.confirmed.answers.length} câu hỏi định hướng`, `Spec Agent đề xuất; chốt ở M2 (${i.confirmed.by === 'user' ? 'người dùng' : 'Agent tự quyết'})`, '`.aipso/spec/confirmed.json`'],
      ['Requirements', `${reqs.length} requirement theo ISO/IEC/IEEE 29148, mỗi cái có luồng, lỗi nguyên văn, ràng buộc`, 'Spec Agent', '`docs/REQUIREMENTS.md`'],
      ['Yêu cầu phi chức năng', `${spec.nonFunctional.length} NFR có số đo, ${nfrMapped} ánh xạ thành cấu hình`, 'Spec Agent viết; Scaffold ánh xạ (không AI)', '`docs/ARCHITECTURE.md` mục 6, `backend/src/config/app-config.ts`, `.env.example`'],
      ['Mô hình nghiệp vụ', `${domain.roles.length} vai trò, ${domain.entities.length} entity, ${domain.rules.length} quy tắc BR, ${domain.states.length} vòng đời ST`, 'Agent Mô hình nghiệp vụ', '`.aipso/spec/domain.json`'],
      ['Tiêu chí chấp nhận', hasAcc ? `${acceptance.scenarios.length} kịch bản Given/When/Then, ${acceptance.flows.length} luồng màn hình` : 'Không bật Agent này', 'Agent Tiêu chí chấp nhận', hasAcc ? '`.aipso/spec/acceptance.json`' : '—'],
      ['Chất lượng requirement (G1)', `Điểm ${Math.round(review.score)}/100 do code chấm, ${review.findings.length} phát hiện của code`, 'Agent tổng (code chấm theo ISO/IEC/IEEE 29148)', '`.aipso/spec/review.json`'],
      ['Phản biện', hasCritic ? `${issues.length} lỗ hổng AI tìm theo bảng tiêu chí, ${(i.criticReview?.ticketsOpened ?? review.ticketsOpened)} phiếu sửa tại nguồn` : 'Không bật Agent này', 'Agent Phản biện (AI, chỉ bắt lỗi nặng)', i.criticReview ? '`.aipso/spec/critic.json`' : '—'],
      ...(i.archReview?.items.length ? [['Sức chịu kiến trúc', `${i.archReview.items.length} chức năng lộ trình đã thử xếp, ${count(i.archReview.items, (x) => x.verdict === 'core-change')} phải sửa lõi`, 'Agent Phản biện', '`.aipso/design/arch-review.json`']] : []),
      ['Kiến trúc', `${ARCH_LABEL[arch.pattern]}, ${arch.modules.length} module, ADR-001`, 'Agent Kiến trúc', '`docs/ARCHITECTURE.md`, `DECISIONS.md`'],
      ['Lộ trình (chừa chỗ)', `${bp.roadmap.length} chức năng giai đoạn sau, đã xếp module sẽ chứa, chưa tạo bảng/API/trang`, 'Spec Agent đề xuất; Agent Kiến trúc chừa chỗ', '`docs/ARCHITECTURE.md` mục 7'],
      ['Dữ liệu', `${bp.entities.length} bảng, ${bp.enums.length} enum, ${bp.seed.accounts.length} tài khoản dùng thử; lấy đúng Mô hình nghiệp vụ`, 'Agent Thiết kế module (không thiết kế lại entity)', '`docs/DATABASE.md`, `backend/prisma/schema.prisma`'],
      ['API', `${bp.endpoints.length} endpoint theo module, lỗi nguyên văn`, 'Agent Thiết kế module', '`docs/API.md`'],
      ['Giao diện', `${bp.pages.length} trang, router lazy, trang rỗng đúng tên`, 'Agent Thiết kế module', '`docs/FRONTEND.md`, `frontend/src/router.tsx`'],
      ['Code khung', `${report.files} file: module đăng ký sẵn, ${bp.lifecycles.length} hàm kiểm tra vòng đời, cấu hình từ NFR`, 'Scaffold (không AI, từ Stack Pack đã kiểm)', '`backend/`, `frontend/`'],
      ['Kiểm tra khung', `Validator ${g3}`, 'Validator (cổng G3)', '`.aipso/design/scaffold.json`'],
    ]),
    '',
    '## 3. Mẫu kiến trúc và lý do',
    '',
    `Chọn **${ARCH_LABEL[arch.pattern]}**: ${chosen.reasons.join('; ') || 'điểm cao nhất'}.`,
    '',
    table(['Mẫu', 'Điểm', 'Lý do cộng điểm'], ranked.slice(0, 4).map((s) => [ARCH_LABEL[s.pattern] + (s.pattern === arch.pattern ? ' (chọn)' : ''), String(s.score), s.reasons.join('; ') || '—'])),
    '',
    'Toàn văn ADR: `DECISIONS.md`.',
    '',
    ...(bp.roadmap.length
      ? ['### Lộ trình giai đoạn sau (chừa chỗ, FR-49)', '', table(['Chức năng', 'Mô tả', 'Chỗ trong kiến trúc'], bp.roadmap.map((r) => [r.name, r.description || '—', r.plan])), '']
      : []),
    ...(i.archReview?.items.length
      ? [
          '### Sức chịu kiến trúc với lộ trình (FR-55)',
          '',
          table(['Chức năng', 'Kết luận', 'Module', 'Chỗ phải sửa lõi'], i.archReview.items.map((x) => [x.name, STRESS_LABEL[x.verdict], x.modules.join(', ') || '—', x.coreChanges.map((c) => `${c.target}: ${c.change}`).join('; ') || x.note || '—'])),
          '',
        ]
      : []),
    '## 4. Chất lượng requirement (ISO/IEC/IEEE 29148)',
    '',
    table(['Tiêu chí', 'Điểm'], QUALITY_CRITERIA.map((c) => [QUALITY_LABEL[c], review.byCriterion[c] === undefined ? 'Không áp dụng' : `${Math.round(review.byCriterion[c] ?? 0)}/100`])),
    '',
    ...(issues.length
      ? [
          '### Lỗ hổng Agent Phản biện tìm ra (mâu thuẫn, thiếu, khả thi, dễ hiểu)',
          '',
          'Mức critical và major đã gửi phiếu cho Agent sở hữu sửa tại nguồn; bảng dưới là kết quả vòng phản biện cuối.',
          '',
          table(['Mã', 'Loại', 'Mức', 'Nội dung'], issues.slice(0, 40).map((x) => [x.target, CRITIC_KIND_LABEL[x.kind], x.severity, x.message])),
          '',
        ]
      : []),
    '## 5. Vai trò và tài khoản dùng thử',
    '',
    table(['Mã', 'Tên', 'Loại', 'Tài khoản (mật khẩu trong README.md)'], bp.roles.map((r) => [`\`${r.id}\``, r.name, r.kind ? ROLE_KIND_LABEL[r.kind] : '—', r.kind === 'guest' ? 'Không cần đăng nhập' : accounts(r.id)])),
    '',
    '## 6. Yêu cầu phi chức năng → cấu hình',
    '',
    bp.nfrTrace.length
      ? table(['NFR', 'Số đo', 'Cấu hình', 'Giá trị / lý do'], bp.nfrTrace.map((t) => [t.id, t.metric, t.setting ? `\`${t.setting}\`` : '—', t.setting ? t.value : t.reason]))
      : 'Không có yêu cầu phi chức năng; khung dùng cấu hình mặc định (`docs/ARCHITECTURE.md` mục 6).',
    '',
    ...(report.skills?.length
      ? [
          '### Skill thêm từ skills.sh',
          '',
          table(['Skill', 'Kết quả', 'Mã băm nội dung'], report.skills.map((x) => [`[${x.id}](https://skills.sh/${x.id.replace('@', '/')})`, x.ok ? `Đã cài (${x.files} file)` : `Không cài: ${x.problem ?? ''}`, x.hash ? `\`${x.hash.slice(0, 12)}\`` : '—'])),
          '',
        ]
      : []),
    '## 7. Bước tiếp theo',
    '',
    '1. Cài môi trường: `powershell -ExecutionPolicy Bypass -File scripts/setup.ps1`.',
    '2. Chạy thử khung: `npm run db:up` rồi `npm run dev:all`.',
    '3. Build đủ chức năng: mở thư mục này bằng Claude Code, câu lệnh "Đọc PROMPT.md và thực hiện" (nút "Build đủ chức năng" ở màn Kết quả có ở bản sau).',
  ].join('\n');
}
