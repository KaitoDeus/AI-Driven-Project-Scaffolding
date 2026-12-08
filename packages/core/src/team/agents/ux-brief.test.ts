import { describe, expect, it } from 'vitest';
import { stableJson } from '../../util';
import { sample } from './fixtures';
import { buildUiBrief, pagesFromDesign, pickPages } from './ux-brief';

const topic = { name: 'Quán cà phê Mộc', uiStyle: 'am-cung' as const };

describe('pickPages (trang chính từ luồng màn hình, không AI)', () => {
  it('lấy bước dạng đường dẫn của luồng, mỗi trang gắn requirement có fe trỏ tới trang đó', () => {
    const s = sample();
    const pages = pickPages(s.acceptance, s.spec, s.domain);
    expect(pages.map((p) => [p.id, p.role, p.requirements])).toEqual([
      ['login', 'ROLE-CUSTOMER', ['R01']],
      ['menu', 'ROLE-CUSTOMER', ['R02']],
    ]);
    expect(pages[1]!.name).toBe('Đặt món tại bàn');
  });

  it('tối đa 6 trang; luồng không có đường dẫn thì mỗi vai trò một trang theo requirement đầu', () => {
    const s = sample();
    s.acceptance.flows = [{ role: 'ROLE-CUSTOMER', steps: Array.from({ length: 9 }, (_, i) => `/trang-${'abcdefghi'[i]}`) }];
    expect(pickPages(s.acceptance, s.spec, s.domain)).toHaveLength(6);
    s.acceptance.flows = [];
    expect(pickPages(s.acceptance, s.spec, s.domain).map((p) => p.role)).toEqual(['ROLE-GUEST', 'ROLE-CUSTOMER']);
  });

  it('mã trang giữ chữ Đ viết hoa (trước đây "Đăng nhập…" thành "ang-nhap…")', () => {
    const s = sample();
    s.acceptance.flows = [];
    s.spec.requirements[0]!.title = 'Đăng nhập trang quản trị đơn hàng';
    expect(pickPages(s.acceptance, s.spec, s.domain)[0]!.id).toBe('dang-nhap-trang-quan-tri-don-hang');
  });
});

describe('buildUiBrief', () => {
  it('tên dự án nguyên văn, vai trò, dữ liệu mẫu từ entity (tiền dạng 35.000đ, enum lấy giá trị đầu)', () => {
    const s = sample();
    const b = buildUiBrief(topic, s.proposal, s.spec, s.domain, s.acceptance);
    expect(b.projectName).toBe('Quán cà phê Mộc');
    expect(b.systemType).toBe('Bán hàng');
    expect(b.roles.map((r) => r.code)).toEqual(['ROLE-GUEST', 'ROLE-CUSTOMER', 'ROLE-STAFF']);
    expect(b.sample['ENT-ORDER']).toMatchObject({ status: 'Chờ pha' });
  });

  it('đổi câu chữ requirement không đổi bản tóm tắt (không vẽ lại); thêm bước luồng thì đổi', () => {
    const s = sample();
    const before = stableJson(buildUiBrief(topic, s.proposal, s.spec, s.domain, s.acceptance));
    s.spec.requirements[1]!.description = 'Khách chọn món, chọn số lượng và gửi đơn tới quầy';
    s.spec.requirements[1]!.story = 'Viết lại câu chuyện';
    expect(stableJson(buildUiBrief(topic, s.proposal, s.spec, s.domain, s.acceptance))).toBe(before);
    s.acceptance.flows[0]!.steps.push('/don-cua-toi');
    expect(stableJson(buildUiBrief(topic, s.proposal, s.spec, s.domain, s.acceptance))).not.toBe(before);
  });
});

describe('pagesFromDesign (trang vẽ đúng thiết kế, như FRONTEND.md)', () => {
  const page = (route: string, over: Record<string, unknown> = {}) => ({ route, name: `Trang ${route}`, auth: 'public', group: 'g', requirements: ['R01'], layout: 'shop' as const, description: `Mô tả ${route}`, apis: [], testids: [{ id: 'menu-list', element: 'danh sách món' }], messages: [{ text: 'Đã gửi đơn', when: 'gửi xong' }], behaviors: ['Hết món thì ẩn nút Thêm'], ...over });

  it('lấy route, đặc tả (testid, thông báo, hành vi); bỏ 404, "/", trang đăng nhập; trang nhiều requirement nhất đứng đầu', () => {
    const s = sample();
    const pages = pagesFromDesign([page('/'), page('/login', { layout: 'auth' }), page('/xac-nhan'), page('/menu', { requirements: ['R01', 'R02', 'SEC'] }), page('/quan-tri/don', { auth: 'STAFF', layout: 'admin' }), page('*')], s.domain);
    expect(pages.map((p) => [p.id, p.route, p.requirements])).toEqual([
      ['menu', '/menu', ['R01', 'R02']],
      ['xac-nhan', '/xac-nhan', ['R01']],
      ['quan-tri-don', '/quan-tri/don', ['R01']],
    ]);
    expect(pages[0]!.spec).toContain('- menu-list: danh sách món');
    expect(pages[0]!.spec).toContain('"Đã gửi đơn" khi gửi xong');
    expect(pages[0]!.spec).toContain('Hết món thì ẩn nút Thêm');
    expect(pages[2]!.role).toBe(s.domain.roles.find((r) => r.kind === 'staff')?.code ?? s.domain.roles[0]!.code);
  });

  it('buildUiBrief có thiết kế: trang theo thiết kế, routes đủ cho điều hướng; chưa có thiết kế thì theo luồng màn hình', () => {
    const s = sample();
    const b = buildUiBrief(topic, s.proposal, s.spec, s.domain, s.acceptance, { pages: [page('/menu'), page('/login', { layout: 'auth' }), page('*')] });
    expect(b.pages.map((p) => p.route)).toEqual(['/menu']);
    expect(b.routes.map((r) => r.route)).toEqual(['/menu', '/login']);
    expect(buildUiBrief(topic, s.proposal, s.spec, s.domain, s.acceptance).pages[0]!.route).toBe('');
  });
});
