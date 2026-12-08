import type { ProjectView } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderM11 } from './m11-view.js';

const dir = (id: string, name: string) => ({ id, name, idea: `Ý tưởng <${name}>`, seed: 1, kind: 'app' as const, tokens: { colors: { ground: '#f4f3f1', text: '#0a0a0a', accent: '#1d5fbf' }, font: 'Geist', radius: 8, gap: 12 } });
const check = (over = {}) => ({ shots: [{ w: 1440 as const, path: 'work/a/menu/desktop-fold.jpg' }, { w: 390 as const, path: 'work/a/menu/mobile-fold.jpg' }], fails: [], warns: [], primaryAboveFold: true, consoleErrors: [], ...over });
const page = (id: string, direction: string, over = {}) => ({ id, name: id === 'menu' ? 'Đặt món' : 'Đơn của tôi', direction, html: `mockups/${direction}/${id}.html`, check: check(over), rounds: 1, notes: '' });
const base: ProjectView = { dir: 'D:/du-an', name: 'Quán cà phê Mộc', runMode: 'auto', proposal: null, confirmed: null, answers: null, review: null, architecture: null, designHash: null, designApproved: false, scaffold: null };

const choosing: ProjectView = {
  ...base,
  ui: { directions: [dir('a', 'Sổ cái trung tính'), dir('b', 'Khung tờ giấy')], recommended: 'a', reason: 'Khách mua mang đi cần thấy giờ lấy <ngay>', chosen: null, pages: [page('menu', 'a'), page('menu', 'b')] },
  uiShots: { 'work/a/menu/desktop-fold.jpg': 'data:image/jpeg;base64,QQ==' },
};

describe('renderM11 (Duyệt giao diện, FR-69)', () => {
  it('chưa chọn hướng: thẻ các hướng có "Đề xuất" và nút chọn; chưa có nút Duyệt giao diện; lý do của Agent', () => {
    const h = renderM11(choosing, 'menu');
    expect(h).toContain('Đề xuất');
    expect(h).toContain('data-action="ui.choose" data-direction="a"');
    expect(h).toContain('data-action="ui.choose" data-direction="b"');
    expect(h).not.toContain('data-action="ui.approve"');
    expect(h).toContain('data-action="ui.openBrowser"');
    expect(h).toContain('Khách mua mang đi cần thấy giờ lấy &lt;ngay&gt;');
    expect(h).toContain('#1d5fbf');
  });

  it('đã chọn: tab các trang, ảnh 1440 và 390 từ data URI, khối tự kiểm, ô yêu cầu sửa, nút Duyệt giao diện', () => {
    const v: ProjectView = { ...choosing, ui: { ...choosing.ui!, chosen: 'a', pages: [page('menu', 'a'), page('don-cua-toi', 'a', { fails: ['edge-text: chữ sát mép'], primaryAboveFold: false })] } };
    const h = renderM11(v, 'menu');
    expect(h).toContain('data-tab="menu"');
    expect(h).toContain('data-tab="don-cua-toi"');
    expect(h).toMatch(/data-tab="menu"[^>]*>Đặt món</);
    expect(h).toContain('src="data:image/jpeg;base64,QQ=="');
    expect(h).toContain('Chưa có ảnh 390 px');
    expect(h).toContain('data-action="ui.approve"');
    expect(h).toContain('name="ui-request"');
    expect(h).toMatch(/Tương phản và đo inspect[\s\S]*Đạt/);
    const bad = renderM11(v, 'don-cua-toi');
    expect(bad).toMatch(/Nút chính trong màn đầu[\s\S]*Chưa đạt/);
    expect(bad).toContain('edge-text');
  });

  it('yêu cầu giống đổi nghiệp vụ: hỏi mở phiếu cho Spec hay chỉ sửa giao diện, nói rõ khác tài liệu gốc', () => {
    const v: ProjectView = { ...choosing, ui: { ...choosing.ui!, chosen: 'a' } };
    const h = renderM11(v, 'menu', null, { text: 'thêm size <XL>', term: 'Size' });
    expect(h).toContain('role="alertdialog"');
    expect(h).toContain('thêm size &lt;XL&gt;');
    expect(h).toContain('Size');
    expect(h).toContain('data-action="ui.request.business"');
    expect(h).toContain('data-action="ui.request.ui"');
    expect(h).toContain('data-action="ui.request.cancel"');
    expect(h).not.toContain('name="ui-request"');
    expect(h).not.toContain('style=');
  });

  it('đã duyệt: chip "Đã duyệt", không còn nút Duyệt; không dùng style= (CSP)', () => {
    const v: ProjectView = { ...choosing, ui: { ...choosing.ui!, chosen: 'a' }, uiApproved: true };
    const h = renderM11(v, 'menu');
    expect(h).toContain('Đã duyệt');
    expect(h).not.toContain('data-action="ui.approve"');
    expect(h).not.toContain('style=');
  });

  it('xem thử hướng khác ngay (không chạy Agent): nút Xem mỗi hướng, ảnh và thẻ theo hướng đang xem (L-02)', () => {
    const v: ProjectView = { ...choosing, uiShots: { ...choosing.uiShots, 'work/b/menu/desktop-fold.jpg': 'data:image/jpeg;base64,Qg==' } };
    const shotB = { ...page('menu', 'b'), check: check({ shots: [{ w: 1440 as const, path: 'work/b/menu/desktop-fold.jpg' }] }) };
    const withB: ProjectView = { ...v, ui: { ...v.ui!, pages: [page('menu', 'a'), shotB] } };
    const h = renderM11(withB, 'menu', 'b');
    expect(h).toContain('data-preview="a"');
    expect(h).toContain('src="data:image/jpeg;base64,Qg=="');
    expect(h).toMatch(/class="dir on[^"]*"[^>]*data-dir="b"/);
    expect(h).toContain('Đang xem');
  });

  it('đã chọn hướng mới khác bản đã vẽ: hiện "Đã chọn" ở hướng mới, báo đang vẽ lại, ẩn Duyệt giao diện (L-02)', () => {
    const v: ProjectView = { ...choosing, ui: { ...choosing.ui!, chosen: 'b' }, uiChoice: 'a' };
    const h = renderM11(v, 'menu');
    expect(h).toMatch(/data-dir="a"[\s\S]*Đã chọn[\s\S]*data-dir="b"/);
    expect(h).not.toContain('data-action="ui.approve"');
    expect(h).toMatch(/vẽ các trang theo hướng Sổ cái trung tính/);
    expect(h).not.toContain('data-action="ui.choose" data-direction="a"');
    expect(h).toContain('data-action="ui.choose" data-direction="b"');
  });

  it('chưa có giao diện: hướng dẫn chạy tiếp', () => {
    expect(renderM11(base, null)).toMatch(/chưa vẽ giao diện/i);
  });
});

describe('Đội Agent dừng chờ M11 và khối giao diện ở M4', () => {
  it('Agent tổng dừng ở M11 thì có nút mở Duyệt giao diện', async () => {
    const { renderTeam } = await import('./team-view.js');
    const { emptySnapshot } = await import('@aipso/contracts');
    const s = { ...emptySnapshot(), status: 'paused' as const, pauseReason: 'review' as const, pauseScreen: 'M11', pauseDetail: 'Đã vẽ 2 hướng giao diện' };
    expect(renderTeam(s, choosing)).toContain('data-screen="M11"');
  });
  it('M4 có khối "Giao diện" với ảnh trang đầu và nút mở M11 khi đã có giao diện', async () => {
    const { renderResult } = await import('./result-view.js');
    const v: ProjectView = { ...choosing, ui: { ...choosing.ui!, chosen: 'a' }, uiApproved: true, scaffold: { slug: 'quan-ca-phe-moc', files: 10, counts: { requirements: 2, entities: 2, endpoints: 4, pages: 3, modules: 2 }, validator: { errors: 0, warnings: 0, issues: [] }, outDir: 'quan-ca-phe-moc' } };
    const h = renderResult(v);
    expect(h).toContain('Giao diện đã duyệt');
    expect(h).toContain('data-screen="M11"');
    expect(h).toContain('src="data:image/jpeg;base64,QQ=="');
  });
});
