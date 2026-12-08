import { emptySnapshot, STEP_LABEL, type TeamSnapshot } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderTeam, STEP_NAMES } from './team-view.js';

const ticket = (title: string, status: 'open' | 'closed') => ({
  id: 'T-001', scope: 'agent', fromAgent: 'critic', toAgent: 'spec', fromModule: null, toModule: null, artifact: 'spec',
  severity: 'major', title, detail: '', status, round: 1, createdAt: '2026-12-03T00:00:00.000Z', closedAt: null,
}) as TeamSnapshot['tickets'][number];

describe('renderTeam', () => {
  it('nhãn bước khớp STEP_LABEL', () => {
    expect(STEP_NAMES).toEqual(STEP_LABEL);
  });
  it('escape tiêu đề phiếu có <script>', () => {
    const html = renderTeam({ ...emptySnapshot(), tickets: [ticket('<script>alert(1)</script> & "x"', 'open')] });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
    expect(html).toContain('Đang mở');
  });
  it('hiện "Làm lại" và nấc fix-from-log cho việc retrying', () => {
    const s: TeamSnapshot = { ...emptySnapshot(), status: 'running', tasks: { 'design-menu': { agent: 'design', step: 'design', state: 'retrying', attempt: 2, level: 'fix-from-log', durationMs: 0, tokensIn: 0, tokensOut: 0, calls: 0, cacheHits: 0 } } };
    const html = renderTeam(s);
    expect(html).toContain('data-task="design-menu"');
    expect(html).toContain('Làm lại');
    expect(html).toContain('fix-from-log');
  });
  it('G1 đạt hiện "G1 đạt"; tạm dừng vì phiếu hiện câu lý do; phiếu đóng hiện "Đã sửa"', () => {
    const html = renderTeam({ ...emptySnapshot(), status: 'paused', pauseReason: 'tickets', gates: { G1: true, G2: false }, tickets: [ticket('R07', 'closed')] });
    expect(html).toContain('G1 đạt');
    expect(html).toContain('G2 trượt');
    expect(html).toContain('G3 chưa');
    expect(html).toContain('Còn phiếu nghiêm trọng sau khi hết vòng sửa, cần bạn quyết');
    expect(html).toContain('Đã sửa');
  });
  it('hết hạn mức có hẹn tự chạy tiếp: hiện giờ (giờ máy) và nút Hủy tự chạy; không hẹn thì không có', () => {
    const at = '2026-12-05T06:40:00.000Z';
    const d = new Date(at);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const s = { ...emptySnapshot(), status: 'paused' as const, pauseReason: 'ai' as const, pauseDetail: 'Hết hạn mức', pauseResumeAt: at };
    const html = renderTeam(s, { autoResumeAt: at } as Parameters<typeof renderTeam>[1]);
    expect(html).toContain(`Tự chạy tiếp lúc ${hhmm}`);
    expect(html).toContain('data-action="run.cancelAutoResume"');
    expect(renderTeam(s, null)).not.toContain('run.cancelAutoResume');
  });
  it('tạm dừng vì AI hiện lý do và lời nhắn cần làm gì (đã escape)', () => {
    const html = renderTeam({ ...emptySnapshot(), status: 'paused', pauseReason: 'ai', pauseDetail: 'Chạy "claude" rồi gõ /login <ngay>' });
    expect(html).toContain('AI chưa dùng được');
    expect(html).toContain('Chạy &quot;claude&quot; rồi gõ /login &lt;ngay&gt;');
  });

  it('mỗi việc hiện token vào, ra và số lần trúng cache; dòng tổng có tỉ lệ cache', () => {
    const task = { agent: 'spec', step: 'analyze', state: 'done', attempt: 1, level: 'normal', durationMs: 1200, tokensIn: 12500, tokensOut: 800, calls: 4, cacheHits: 1 } as const;
    const html = renderTeam({ ...emptySnapshot(), status: 'done', tasks: { spec: task }, tokens: 13300, tokensIn: 12500, tokensOut: 800, calls: 4, cacheHits: 1 });
    expect(html).toContain('<td>12.500</td><td>800</td><td>1/4</td>');
    expect(html).toContain('12.500 token vào · 800 token ra · cache 1/4 lời gọi (25%)');
  });

  it('việc không gọi AI (Agent giả) hiện dấu gạch ở cột token', () => {
    const task = { agent: 'spec', step: 'analyze', state: 'done', attempt: 1, level: 'normal', durationMs: 0, tokensIn: 0, tokensOut: 0, calls: 0, cacheHits: 0 } as const;
    const html = renderTeam({ ...emptySnapshot(), tasks: { spec: task } });
    expect(html).toContain('<td>–</td><td>–</td><td>–</td>');
    expect(html).not.toContain('lời gọi');
  });

  it('có các nút gửi run.demo, run.pause, run.resume', () => {
    const html = renderTeam(emptySnapshot());
    for (const a of ['run.demo', 'run.pause', 'run.resume']) expect(html).toContain(`data-action="${a}"`);
  });
});

describe('renderTeam theo mockup M3', () => {
  const t = (agent: string, step: string, state: string, over = {}) => ({ agent, step, state, attempt: 1, level: 'normal', durationMs: 42_000, tokensIn: 1000, tokensOut: 200, calls: 1, cacheHits: 0, ...over }) as TeamSnapshot['tasks'][string];

  it('gộp việc theo Agent: avatar, @handle, dòng trạng thái, thanh tiến độ; nút chạy lại và log tắt kèm lý do', () => {
    const s: TeamSnapshot = { ...emptySnapshot(), status: 'running', tasks: { 'extract-P01': t('extract', 'analyze', 'skipped'), 'extract-P02': t('extract', 'analyze', 'done'), propose: t('spec', 'analyze', 'running', { attempt: 2, startedAt: '2026-12-07T06:00:00.000Z' }) } };
    const html = renderTeam(s);
    expect(html.match(/<li class="agent(?: live)?"/g)).toHaveLength(2);
    // Agent đang làm: viền nhấn, chấm "Đang làm", thanh chạy sọc, đồng hồ trực tiếp theo giờ bắt đầu.
    expect(html).toMatch(/<li class="agent live" data-agent="spec"/);
    expect(html).toContain('class="pbar live"');
    expect(html).toContain('data-since="2026-12-07T06:00:00.000Z"');
    expect(html).toMatch(/data-agent="extract"[\s\S]*Xong · 2 việc · 1 đã có, bỏ qua/);
    expect(html).toMatch(/data-agent="spec"[\s\S]*Đang làm <code>propose<\/code> · lần 2/);
    expect(html).toContain('@spec');
    expect(html).toContain('class="av-badge work"');
    expect(html).toMatch(/disabled title="Chưa có: chạy lại riêng một Agent"/);
    expect(html).not.toContain('style=');
  });

  it('token cả dự án theo Agent: tổng và thanh mỗi Agent ở khung chi phí, dòng Agent ghi token cả dự án', () => {
    const s: TeamSnapshot = { ...emptySnapshot(), status: 'running', tasks: { 'build-module:orders': t('build', 'build', 'running') } };
    const usage = { tokensIn: 1_500_000, tokensOut: 200_000, byAgent: [{ agent: 'build', tokensIn: 1_200_000, tokensOut: 150_000, calls: 5 }, { agent: 'ux', tokensIn: 300_000, tokensOut: 50_000, calls: 3 }] };
    const html = renderTeam(s, { name: 'Quán', runMode: 'auto', usage } as unknown as Parameters<typeof renderTeam>[1]);
    expect(html).toContain('Cả dự án (mọi lần chạy)');
    expect(html).toContain('1,7 triệu token');
    expect(html).toMatch(/class="agent-usage"><li>[\s\S]*Build[\s\S]*UX\/UI/);
    expect(html).toContain('1,4 triệu token cả dự án');
    expect(html).not.toContain('style=');
  });

  it('thanh 4 bước có cổng chính; ô của bước Build ghi "chưa có"; Vừa xong theo tên Agent', () => {
    const s: TeamSnapshot = {
      ...emptySnapshot(), status: 'running', gates: { G1: true }, steps: { analyze: 'done', design: 'running', scaffold: 'pending', build: 'pending' },
      recent: [{ at: '2026-12-05T07:00:00.000Z', kind: 'done', agent: 'domain', taskId: 'domain', detail: '' }],
    };
    const html = renderTeam(s);
    expect(html).toMatch(/Phân tích yêu cầu<\/b> · <span class="">G1 đạt/);
    expect(html).toContain('@domain xong <code>domain</code>');
    expect(html).toContain('Ngân sách còn');
    expect(html).toContain('chưa có');
    expect(html).toContain('data-action="run.pause"');
  });

  it('chờ duyệt kiến trúc (M3d): các mẫu chấm điểm, Kiến trúc đã chọn, nút Duyệt và chạy tiếp; ô hỏi lại tắt (chưa có)', () => {
    const architecture = {
      pattern: 'modular-monolith', scores: [{ pattern: 'modular-monolith', score: 2, reasons: ['mỗi module một thư mục'] }, { pattern: 'mvc-layered', score: 1, reasons: ['ít module'] }],
      modules: [{ id: 'menu', name: 'Xem menu', requirements: ['R01'], entities: ['ENT-01'], dependsOn: [] }], roadmap: [], contractHash: '8a3b59c306f33ab0',
    };
    const s = { ...emptySnapshot(), status: 'paused' as const, pauseReason: 'review' as const, pauseScreen: 'M3' };
    const html = renderTeam(s, { name: 'Quán <cà phê>', runMode: 'review', architecture } as unknown as Parameters<typeof renderTeam>[1]);
    expect(html).toContain('Quán &lt;cà phê&gt;');
    expect(html).toContain('Chờ bạn duyệt');
    expect(html).toContain('data-action="design.approve"');
    expect(html).toContain('Kiến trúc đã chọn');
    expect(html).toMatch(/class="option on"[\s\S]*Modular monolith/);
    expect(html).toMatch(/<input type="text" disabled/);
    expect(html).toContain('8a3b…ab0');
    // Mẫu chưa chọn có nút đổi; mẫu đang chọn thì không.
    expect(html).toContain('data-action="design.choosePattern" data-pattern="mvc-layered"');
    expect(html).not.toContain('data-pattern="modular-monolith"');
  });
});

describe('renderTeam: bước build', () => {
  it('dòng việc build hiện tiến độ (nhánh, vòng sửa, đang ghép), có thoát HTML', () => {
    const s: TeamSnapshot = { ...emptySnapshot(), status: 'running', tasks: { 'build-module:orders': { agent: 'build', step: 'build', state: 'running', attempt: 1, level: 'normal', durationMs: 0, tokensIn: 0, tokensOut: 0, calls: 0, cacheHits: 0, note: 'mod/orders · <đang ghép>' } } };
    const html = renderTeam(s);
    expect(html).toContain('mod/orders · &lt;đang ghép&gt;');
  });
  it('chưa chạy lần nào: hiện sẵn đội 12 Agent theo 4 bước, trạng thái Sẵn sàng (mockup v2)', () => {
    const html = renderTeam(emptySnapshot());
    expect(html.match(/class="agent ready"/g)).toHaveLength(12);
    expect(html.match(/>Sẵn sàng</g)).toHaveLength(12);
    for (const a of ['extract', 'critic', 'arch', 'ux', 'scaffold', 'fix', 'orchestrator', 'build']) expect(html).toContain(`data-agent="${a}"`);
    expect(html).toContain('12 Agent · sẵn sàng');
  });
});
