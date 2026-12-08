import type { ProjectSummary } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderProjects } from './projects-view.js';

const p = (over: Partial<ProjectSummary>): ProjectSummary => ({
  id: '7f1c0c0e-3f5b-4f0a-9a43-1d2f3c4b5a61', name: 'Quán Cà Phê Online', dir: 'D:\\projects\\quan-ca-phe', status: 'new',
  steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' }, lastRun: null, next: 'Đề xuất chức năng',
  updatedAt: '2026-12-04T01:00:00.000Z', hasBackup: false, ...over,
});
const now = new Date('2026-12-04T01:10:00.000Z');

describe('renderProjects', () => {
  it('chưa có dự án → nút Dự án mới', () => {
    const html = renderProjects([], { filter: 'all', query: '' }, now);
    expect(html).toContain('Chưa có dự án AIPSO nào trên máy');
    expect(html).toContain('data-action="new"');
  });

  it('đếm theo trạng thái ở đầu trang và trên chip lọc', () => {
    const list = [p({ status: 'paused', next: 'Chạy tiếp' }), p({ id: 'b', status: 'done', name: 'Đặt lịch' }), p({ id: 'c', status: 'new', name: 'Thư viện' })];
    const html = renderProjects(list, { filter: 'all', query: '' }, now);
    expect(html).toContain('3 dự án trên máy');
    expect(html).toMatch(/data-filter="paused"[^>]*>Tạm dừng <b>1<\/b>/);
    expect(html).toMatch(/data-filter="all"[^>]*aria-pressed="true"/);
  });

  it('lọc theo trạng thái và tìm theo tên (không phân biệt dấu, hoa thường)', () => {
    const list = [p({ name: 'Quán Cà Phê Online' }), p({ id: 'b', name: 'Đặt lịch phòng khám', status: 'paused' })];
    // Danh sách chính chỉ còn thẻ khớp lọc (cột phải "Cần bạn", "Hoạt động" vẫn tóm tắt mọi dự án).
    const cards = (h: string) => [...h.matchAll(/<article class="pcard"[\s\S]*?<\/article>/g)].map((m) => m[0]);
    const paused = cards(renderProjects(list, { filter: 'paused', query: '' }, now));
    expect(paused).toHaveLength(1);
    expect(paused[0]).toContain('Đặt lịch phòng khám');
    const found = cards(renderProjects(list, { filter: 'all', query: 'dat lich' }, now));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('Đặt lịch phòng khám');
  });

  it('dạng bảng, một dòng: tên, thư mục, chip trạng thái, 4 đoạn tiến độ, thời gian tương đối, nút việc tiếp và Mở thư mục', () => {
    const html = renderProjects([p({ status: 'paused', next: 'Chạy tiếp', steps: { analyze: 'done', design: 'paused', scaffold: 'pending', build: 'pending' }, lastRun: { id: 'r', status: 'paused', at: '2026-12-04T01:00:00.000Z', tokens: 26800 } })], { filter: 'all', query: '', layout: 'table' }, now);
    expect(html).toContain('D:\\projects\\quan-ca-phe');
    expect(html).toContain('Tạm dừng');
    expect(html.match(/class="seg /g)).toHaveLength(4);
    expect(html).toContain('10 phút trước');
    expect(html).toContain('26.800 token');
    expect(html).toMatch(/data-action="resume"[^>]*>(<svg[\s\S]*?<\/svg>)?Chạy tiếp/);
    expect(html).toMatch(/data-action="open"[^>]*>Mở thư mục/);
  });

  it('thư mục mất: có bản sao → Khôi phục; luôn có Tìm lại và Gỡ khỏi danh sách', () => {
    const html = renderProjects([p({ status: 'missing', steps: null, next: 'Khôi phục', hasBackup: true })], { filter: 'all', query: '' }, now);
    expect(html).toContain('data-action="restore"');
    expect(html).toContain('data-action="relocate"');
    expect(html).toContain('data-action="remove"');
    expect(html).not.toContain('data-action="open"');
  });

  it('menu …: khung dựng xong mới có "Thêm skill cho khung"', () => {
    expect(renderProjects([p({})], { filter: 'all', query: '' }, now)).not.toContain('data-action="addSkill"');
    const done = renderProjects([p({ status: 'done', steps: { analyze: 'done', design: 'done', scaffold: 'done', build: 'pending' } })], { filter: 'all', query: '' }, now);
    expect(done).toMatch(/data-action="addSkill"[^>]*>Thêm skill cho khung/);
  });

  it('escape tên dự án', () => {
    expect(renderProjects([p({ name: '<img src=x>' })], { filter: 'all', query: '' }, now)).toContain('&lt;img src=x&gt;');
  });

  it('chờ bạn duyệt (M2/M3/M11): chip xanh đúng màn, liên kết mở màn duyệt (không chạy), đếm vào "Chờ bạn"', () => {
    const html = renderProjects([p({ status: 'paused', pauseReason: 'review', pauseScreen: 'M3', steps: { analyze: 'done', design: 'paused', scaffold: 'pending', build: 'pending' } })], { filter: 'all', query: '', layout: 'table' }, now);
    expect(html).toContain('Chờ bạn duyệt kiến trúc');
    expect(html).toMatch(/data-action="review"[^>]*data-review="M3"[^>]*>Duyệt kiến trúc/);
    expect(html).toMatch(/data-filter="waiting"[^>]*>Chờ bạn <b>1<\/b>/);
    expect(html).toContain('Bước 2 · Kiến trúc');
  });

  it('khung giống mockup: tiêu đề, nút Dự án mới, cột Model và 4 nút bàn giao tắt kèm lý do, dòng quy mô, tên mở thư mục', () => {
    const html = renderProjects([p({ detail: '6 module · 18 requirement' })], { filter: 'all', query: '', layout: 'table' }, now);
    expect(html).toContain('<h1>Tất cả dự án</h1>');
    expect(html).toContain('data-action="new"');
    // Tiêu đề bàn giao và 4 nút dùng chung lưới 4 ô: chữ nằm thẳng trên icon.
    expect(html).toContain('<span class="ho-grid ho-head"><span>Web</span><span>GitHub</span><span>ZIP</span><span>HDSD</span></span>');
    expect(html).toContain('Việc tiếp theo');
    expect((html.match(/<button type="button" class="ic sm" disabled title="Chưa có/g) ?? []).length).toBe(4);
    expect(html).toContain('6 module · 18 requirement');
    expect(html).toMatch(/class="name" data-action="open"/);
    expect(html).toMatch(/data-filter="web"[^>]*disabled/);
    expect(html).not.toContain('style=');
  });
  it('dạng thẻ (mặc định): 4 bước có nhãn, nguồn, cách chạy, số liệu tổng, GitHub đã đẩy bấm được; cột phải Cần bạn, Hoạt động, Theo bước; sắp xếp', () => {
    const stats = { createdAt: '2026-12-01T00:00:00.000Z', runs: 4, tokens: 1_133_884, tasksDone: 11, tasksTotal: 11, g4Passed: 4, g4Total: 4, source: { kind: 'knowledge' as const, label: 'Bán hàng <đồ uống>' }, runMode: 'auto' as const, github: 'nhom4/quan-aipso' };
    const list = [p({ status: 'done', stats, lastRun: { id: 'r', status: 'done', at: '2026-12-04T01:00:00.000Z', tokens: 5 } }), p({ id: 'b', name: 'Bé', status: 'paused', pauseReason: 'review', pauseScreen: 'M2' })];
    const html = renderProjects(list, { filter: 'all', query: '' }, now);
    expect(html.match(/<article class="pcard"/g)).toHaveLength(2);
    expect(html).toContain('<ol class="pstep"');
    expect(html).toContain('Bán hàng &lt;đồ uống&gt;');
    expect(html).toContain('Agent tự quyết');
    expect(html).toContain('1,1 tr');
    expect(html).toContain('11 / 11');
    expect(html).toMatch(/data-action="github" data-id="[^"]+" title="Đã đẩy: nhom4\/quan-aipso/);
    expect(html).toContain('Cần bạn xử lý');
    expect(html).toContain('Hoạt động gần đây');
    expect(html).toContain('Dự án theo bước');
    expect(html).toMatch(/data-layout="cards" aria-pressed="true"/);
    // Cần bạn trước: dự án chờ duyệt xếp trên dự án đã xong.
    const byStatus = renderProjects(list, { filter: 'all', query: '', sort: 'status' }, now);
    expect(byStatus.indexOf('<article class="pcard" data-tone="blue"')).toBeLessThan(byStatus.indexOf('<article class="pcard" data-tone="pos"'));
    expect(html).not.toContain('style=');
  });
});
