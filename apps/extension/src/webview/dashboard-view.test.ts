import type { DashboardView } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderDashboard } from './dashboard-view.js';

const empty: DashboardView = { projects: [], selected: null, kpi: { tasksDone: 0, tasksTotal: 0, g4Passed: 0, g4Total: 0, minutes: null, tokens: 0, usd: null, retries: 0, interventions: 0 }, byAgent: [], runs: [], perProject: [], issues: [], runStats: { done: 0, paused: 0, failed: 0, running: 0, byReason: {} }, health: null };
const full: DashboardView = {
  projects: [{ id: 'a', name: 'Cà Phê <Mộc>' }, { id: 'b', name: 'Thư viện' }],
  selected: 'a',
  kpi: { tasksDone: 6, tasksTotal: 6, g4Passed: 4, g4Total: 4, minutes: 16.4, tokens: 4_200_000, usd: null, retries: 1, interventions: 0 },
  byAgent: [{ agent: 'build', tokens: 4_000_000 }, { agent: 'design', tokens: 65_000 }],
  runs: [{ project: 'Cà Phê <Mộc>', runId: '20261206-064532-4c78', startedAt: '2026-12-06T06:45:32.000Z', status: 'done', minutes: 16.4, tokens: 4_118_785, pauseReason: null }],
  perProject: [{ id: 'a', name: 'Cà Phê <Mộc>', steps: { analyze: 'done', design: 'done', scaffold: 'done', build: 'done' }, runs: 2, tokens: 4_200_000, minutes: 16.4, tasksDone: 6, tasksTotal: 6, g4Passed: 4, g4Total: 4, lastRunAt: '2026-12-06T06:45:32.000Z', lastStatus: 'done' }],
  issues: [
    { tone: 'neg', title: 'Thiếu 1 thành phần môi trường', detail: 'Docker', projectId: null, project: null, action: 'env' },
    { tone: 'blue', title: 'Chờ bạn duyệt', detail: 'x', projectId: 'b', project: 'Thư <viện>', action: 'review' },
  ],
  runStats: { done: 1, paused: 1, failed: 0, running: 0, byReason: { review: 1 } },
  health: { envOk: false, envMissing: ['Docker'], quotaPercent: 36, quotaLevel: 'ok' },
};

describe('renderDashboard (M8)', () => {
  it('chưa có dự án nào chạy: lời nhắc tạo dự án, không có ô số giả', () => {
    const html = renderDashboard(empty);
    expect(html).toContain('Chưa có số liệu');
    expect(html).toContain('data-screen="M1"');
    expect(html).not.toMatch(/\d+%/);
  });

  it('ô chỉ số, token theo Agent, bảng các lần chạy; chọn dự án; thoát HTML; không style inline', () => {
    const html = renderDashboard(full);
    expect(html).toContain('6 / 6');
    expect(html).toContain('100%');
    expect(html).toContain('4 / 4');
    expect(html).toContain('16 phút');
    expect(html).toContain('4,2 tr');
    expect(html).toContain('Gói Claude');
    expect(html).toContain('Build');
    expect(html).toContain('Thiết kế module');
    expect(html).toMatch(/<option value="a" selected>Cà Phê &lt;Mộc&gt;<\/option>/);
    expect(html).toContain('<option value="">Tất cả dự án</option>');
    expect(html).toContain('Cà Phê &lt;Mộc&gt;');
    expect(html).toContain('Xong');
    expect(html).not.toContain('<Mộc>');
    // Cần xử lý: nặng trước, mỗi việc có nút tới chỗ sửa; theo dự án; kết quả lần chạy; máy và hạn mức.
    expect(html.indexOf('Thiếu 1 thành phần')).toBeLessThan(html.indexOf('Chờ bạn duyệt'));
    expect(html).toContain('data-screen="M9"');
    expect(html).toContain('data-project="b" data-act="review"');
    expect(html).toContain('Thư &lt;viện&gt;');
    expect(html).toContain('Theo dự án');
    expect(html).toContain('chờ bạn duyệt · 1');
    expect(html).toContain('36%');
    expect(html).not.toContain('style=');
  });
  it('không có việc cần xử lý: báo rõ là ổn', () => {
    expect(renderDashboard({ ...full, issues: [] })).toContain('Không có việc nào cần bạn xử lý');
  });
});
