import type { StoryView } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderStory } from './story-view.js';

const kpi = { tasksDone: 6, tasksTotal: 6, g4Passed: 4, g4Total: 4, minutes: 16, tokens: 4_100_000, usd: null, retries: 1, interventions: 0 };
const v: StoryView = {
  project: 'Cà Phê <Mộc>',
  summary: kpi,
  events: [
    { at: '2026-12-06T07:00:00.000Z', kind: 'build', title: 'Tích hợp đạt G4', detail: 'T06 · commit 0291638', tone: 'pos', runId: 'r2', needsYou: false },
    { at: '2026-12-06T06:50:00.000Z', kind: 'gate', title: 'Cổng G3 đạt', detail: 'Dựng khung', tone: 'pos', runId: 'r2', needsYou: false },
    { at: '2026-12-06T06:40:00.000Z', kind: 'pause', title: 'Tạm dừng: chờ bạn duyệt', detail: '2 phút', tone: 'warn', runId: 'r1', needsYou: true },
  ],
  assumptions: Array.from({ length: 7 }, (_, i) => `Giả định <${i + 1}>`),
  runs: [
    { id: 'r2', n: 2, startedAt: '2026-12-06T06:45:00.000Z', finishedAt: '2026-12-06T07:01:00.000Z', status: 'done', pauseReason: null, minutes: 16, tokens: 4_000_000 },
    { id: 'r1', n: 1, startedAt: '2026-12-06T06:38:00.000Z', finishedAt: '2026-12-06T06:40:00.000Z', status: 'paused', pauseReason: 'review', minutes: 2, tokens: 100_000 },
  ],
};

describe('renderStory (M6)', () => {
  it('chưa chọn dự án: hướng dẫn mở dự án', () => {
    expect(renderStory(null, 'all')).toContain('data-screen="M0"');
  });

  it('dòng thời gian, bộ lọc, tóm tắt, giả định (5 dòng + còn lại); thoát HTML; không style inline', () => {
    const html = renderStory(v, 'all');
    expect(html).toContain('Story của Cà Phê &lt;Mộc&gt;');
    expect(html).toContain('Tích hợp đạt G4');
    expect(html.match(/class="se"/g)).toHaveLength(3);
    // Mỗi lần chạy một thẻ, mới nhất trước; tạm dừng chờ duyệt có nhãn "Cần bạn" và vào danh sách Lần cần bạn.
    expect(html.indexOf('Lần chạy 2')).toBeLessThan(html.indexOf('Lần chạy 1'));
    expect(html).toContain('Chờ bạn duyệt');
    expect(html).toContain('<span class="chip warn">Cần bạn</span>');
    expect(html).toContain('D-01');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Giả định &lt;1&gt;');
    expect(html).not.toContain('Giả định &lt;6&gt;');
    expect(html).toContain('và 2 giả định khác');
    expect(html).not.toContain('style=');
  });

  it('lọc theo loại mốc', () => {
    const html = renderStory(v, 'build');
    expect(html.match(/class="se"/g)).toHaveLength(1);
    expect(html).not.toContain('Lần chạy 1');
    expect(renderStory(v, 'you').match(/class="se"/g)).toHaveLength(1);
    expect(renderStory(v, 'all', 'commit 029').match(/class="se"/g)).toHaveLength(1);
    expect(renderStory(v, 'all', 'không có').match(/class="se"/g)).toBeNull();
    expect(html).toContain('data-filter="build" aria-pressed="true"');
  });
});

describe('renderStory: thanh tab dự án', () => {
  it('có tab Story đang mở', () => {
    expect(renderStory(v, 'all')).toMatch(/data-ptab="story" class="on"/);
  });
});
