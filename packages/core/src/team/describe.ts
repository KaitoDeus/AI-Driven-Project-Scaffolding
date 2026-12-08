import { AGENT_IDS, ESCALATION_LEVELS, type AgentId } from '@aipso/contracts';
import { DEFAULT_CONCURRENCY, LEVEL_TABLE, MAX_TICKET_ROUNDS, RATE_LIMIT_WAIT_MS } from './plan';
import { AGENT_PROFILES } from './profiles';
import type { AgentProfile, TeamTask } from './types';

const ENGINE: Record<AgentProfile['engine'], string> = { code: 'Code (không dùng LLM)', llm: 'LLM (model chọn riêng)', 'claude-code': 'Claude Code' };

const matches = (declared: string[], kind: string) => declared.some((d) => d === kind || (d.endsWith(':*') && kind.startsWith(d.slice(0, -1))));

/** Kiểm hồ sơ đủ Agent và mỗi việc chỉ đọc / ghi đúng loại artifact hồ sơ khai báo. */
export function checkProfiles(tasks: TeamTask[], profiles: Record<AgentId, AgentProfile> = AGENT_PROFILES): string[] {
  const errs: string[] = [];
  for (const id of AGENT_IDS) if (!profiles[id]) errs.push(`Thiếu hồ sơ Agent ${id}`);
  for (const t of tasks) {
    const p = profiles[t.agent];
    if (!p) continue;
    for (const k of t.inputs) if (!matches(p.reads, k)) errs.push(`Việc ${t.id} (${t.agent}) đọc ${k} nhưng hồ sơ không khai báo`);
    if (!matches(p.writes, t.output.kind)) errs.push(`Việc ${t.id} (${t.agent}) ghi ${t.output.kind} nhưng hồ sơ không khai báo`);
  }
  return errs;
}

const list = (items: string[]) => (items.length ? items.map((x) => `- ${x}`).join('\n') : '- (không có)');
const codes = (items: string[]) => (items.length ? items.map((x) => `\`${x}\``).join(', ') : '–');

function levelRows(): string {
  return LEVEL_TABLE.map((r, i) => {
    const next = LEVEL_TABLE[i + 1];
    const range = next ? (next.from - 1 === r.from ? `${r.from}` : `${r.from}–${next.from - 1}`) : `từ ${r.from}`;
    return `| ${range} | \`${r.level}\` |`;
  }).join('\n');
}

function loopSection(): string {
  return `## Vòng điều phối

1. Kiểm kế hoạch: không trùng mã việc, mỗi loại artifact chỉ một việc được ghi (song song có khóa), đầu vào nào cũng có việc làm ra, không phụ thuộc vòng.
2. Tính đường găng: việc có chuỗi phụ thuộc phía sau dài hơn chạy trước; bằng nhau thì bước sớm hơn trước. Chạy tối đa ${DEFAULT_CONCURRENCY} việc cùng lúc.
3. Checkpoint: trước mỗi việc so mã băm các đầu vào với \`meta.inputs\` của artifact cũ, kiểm \`meta.hash\` khớp dữ liệu và không còn phiếu mở gửi việc đó; đủ cả ba thì bỏ qua việc.
4. Giao việc cho Agent với đầu vào, lần thử, nấc làm lại và phản hồi (lỗi cổng lần trước, phiếu mở gửi việc này).
5. Cổng sau mỗi Agent: kiểm schema zod rồi hàm kiểm riêng. Đạt thì ghi artifact \`{ meta, data }\` (ghi tạm rồi đổi tên) và đóng phiếu đã gửi việc này. Trượt (kể cả Agent ném lỗi) thì giao làm lại.
6. Nấc làm lại (FR-43), không giới hạn mặc định; chỉ dừng khi chạm ngân sách người dùng đặt (tạm dừng, chạy tiếp được):

| Lần thử | Nấc |
|---|---|
${levelRows()}

7. Sửa tại nguồn: phiếu mở gửi một việc đã xong thì việc đó chạy lại với phiếu trong phản hồi, các việc phía sau chạy lại nếu đầu vào đổi. Mỗi việc nhận tối đa ${MAX_TICKET_ROUNDS} vòng phiếu (phiếu của Phản biện và của G1 chỉ 1 vòng), tính cả vòng đã dùng ở lần chạy trước kể từ lần chốt M2 (Chạy tiếp không mở vòng mới). Hết vòng: phiếu thường được ghi nhận (đóng, \`resolution: accepted\`); phiếu \`critical\` thì tạm dừng để người dùng quyết ở chế độ Có điểm duyệt (bấm Chạy tiếp là chấp nhận), hoặc ghi nhận rồi đi tiếp ở chế độ Agent tự quyết.
8. Gặp 429: chờ theo thời gian lỗi báo (mặc định ${RATE_LIMIT_WAIT_MS / 1000} giây), giảm số việc song song đi 1 (tối thiểu 1), không tính lần thử.
9. AI không dùng được (chưa cài hoặc chưa đăng nhập Claude Code, sai API key, model không dùng được, model từ chối, hết hạn mức gói Claude, mất mạng): tạm dừng ngay, không tính lần thử, báo người dùng cần làm gì; sửa xong bấm Chạy tiếp. Hết hạn mức mà CLI báo giờ mở lại thì extension tự chạy tiếp sau giờ đó 1 phút (khi cửa sổ còn mở, đúng dự án, không có lần chạy khác); bấm Hủy tự chạy để bỏ.
10. Gọi AI qua cầu nối: model theo Settings \`aipso.models.<agent>\` và gói nhanh; nấc \`stronger-model\` và \`split\` dùng model cấp kế tiếp trong bảng năng lực; cùng model, phiên bản prompt và đầu vào thì dùng lại kết quả trong cache (không tốn token); đầu ra bị cắt thì tính là trượt lần thử; mỗi lời gọi ghi một dòng \`runs/<id>/calls.jsonl\` (model, phiên bản prompt, token, không có nội dung prompt).
11. Tạm dừng: không giao việc mới, việc đang chạy làm xong. Chạy tiếp là lần chạy mới, phần đã đạt được bỏ qua nhờ checkpoint. Mặc định dừng sau bước Dựng khung; bước Build chỉ chạy khi người dùng yêu cầu.

Các nấc: ${ESCALATION_LEVELS.map((l) => `\`${l}\``).join(', ')}.
`;
}

function agentDoc(p: AgentProfile): string {
  const parts = [
    `# ${p.name} (\`${p.agent}\`)`,
    '> File sinh tự động từ `packages/core/src/team/profiles.ts` (`npm run agents:doc`). Không sửa tay.',
    `## Vai trò\n\n${p.role}`,
    `## Chạy bằng\n\n${ENGINE[p.engine]}`,
    `## Đọc\n\n${codes(p.reads)}`,
    `## Ghi (chỉ Agent này được ghi)\n\n${codes(p.writes)}`,
    `## Luồng xử lý\n\n${p.flow.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `## Cổng kiểm\n\n${list(p.gate)}`,
    `## Khi trượt\n\n${list(p.onFail)}`,
    `## Phiếu\n\n${list(p.tickets)}`,
    `## Song song\n\n${p.parallel}`,
    `## Mục SRS\n\n${p.srs.join(', ')}`,
  ];
  if (p.agent === 'orchestrator') parts.push(loopSection().trimEnd());
  return `${parts.join('\n\n')}\n`;
}

function readme(profiles: Record<AgentId, AgentProfile>): string {
  const rows = AGENT_IDS.map((id) => {
    const p = profiles[id];
    return `| [${p.name}](${id}.md) | ${ENGINE[p.engine]} | ${codes(p.reads)} | ${codes(p.writes)} | ${p.gate[0] ?? '–'} |`;
  });
  return `# Đội Agent AIPSO – cách từng Agent hoạt động

> File sinh tự động từ \`packages/core/src/team/profiles.ts\` (\`npm run agents:doc\`). Không sửa tay. Nguồn chuẩn: SRS-AIPSO mục 2.2.

Đội Agent làm việc theo mô hình kho dữ liệu chung \`.aipso/\`. Các Agent không gọi trực tiếp nhau: mỗi Agent đọc đầu vào từ kho, ghi kết quả thành một artifact có schema và mã băm, rồi trả quyền về Agent tổng. Mỗi loại dữ liệu chỉ một Agent được ghi; Agent khác thấy lỗi thì gửi phiếu cho Agent sở hữu sửa (sửa tại nguồn).

| Agent | Chạy bằng | Đọc | Ghi | Cổng |
|---|---|---|---|---|
${rows.join('\n')}
`;
}

/** Tên file trong docs/agents/ → nội dung Markdown (LF, không thời gian). */
export function describeAgents(profiles: Record<AgentId, AgentProfile> = AGENT_PROFILES): Record<string, string> {
  const out: Record<string, string> = { 'README.md': readme(profiles) };
  for (const id of AGENT_IDS) out[`${id}.md`] = agentDoc(profiles[id]);
  return out;
}
