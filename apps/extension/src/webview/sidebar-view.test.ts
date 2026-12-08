import type { ProjectSummary, SidebarState } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderSidebar } from './sidebar-view.js';

const p = (name: string, status: ProjectSummary['status'], over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id: '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61', name, dir: 'D:/x', status, steps: { analyze: 'done', design: 'done', scaffold: 'done', build: 'pending' }, lastRun: null, next: null, updatedAt: '2026-12-06T00:00:00.000Z', hasBackup: false, ...over,
});
const state: SidebarState = {
  projects: 5,
  running: 1,
  waiting: 2,
  recent: [p('Quán <Cà Phê>', 'done'), p('Đặt lịch phòng khám', 'running')],
  team: { status: 'running', agents: ['build', 'spec'], active: 2, workers: 3 },
  env: { ok: true, missing: 0 },
  usage: { tokens: 1_240_000, limit: 5_000_000 },
  ai: { label: 'Gói Claude (Claude Code)', connected: true },
};

describe('renderSidebar (khung bên theo mockup)', () => {
  it('chưa có dữ liệu: vẫn có logo, Dự án mới, menu có icon', () => {
    const html = renderSidebar(null, 'mark.png');
    expect(html).toContain('src="mark.png"');
    expect(html).toContain('data-go="M1"');
    for (const s of ['M8', 'M0', 'M3', 'M6', 'M5', 'M7', 'M12', 'M9', 'M10']) expect(html).toContain(`data-go="${s}"`);
    expect(html.match(/<svg class="i"/g)!.length).toBeGreaterThanOrEqual(10);
  });

  it('đủ dữ liệu: số dự án, đang làm, dự án gần đây (thoát HTML), đội Agent, môi trường, hạn mức, kết nối AI', () => {
    const html = renderSidebar(state, null);
    expect(html).toMatch(/data-go="M0"[\s\S]*?<span class="r">5<\/span>/);
    expect(html).toContain('2 đang làm');
    expect(html).toContain('Quán &lt;Cà Phê&gt;');
    expect(html).toContain('Khung chạy được');
    expect(html).toContain('data-project="7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61"');
    expect(html).toContain('2 / 3 worker');
    expect(html).toContain('Đủ');
    expect(html).toContain('1,24');
    expect(html).toContain('5 triệu token');
    expect(html).toContain('data-w="25"');
    expect(html).toContain('Claude Code');
    // Model AI và Cài đặt cùng mở màn Cài đặt (M12).
    expect(html.match(/data-go="M12"/g)).toHaveLength(2);
    expect(html).toContain('data-cmd="help"');
    expect(html).not.toContain('style=');
  });
});
