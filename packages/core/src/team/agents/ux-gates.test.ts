import type { PageCheck, UiBrief } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { pageGates } from './ux-gates';

const brief = { projectName: 'Quán cà phê Mộc', systemType: 'Bán hàng', uiStyle: 'am-cung', roles: [], sample: {}, pages: [] } as unknown as UiBrief;
const page = { id: 'menu', name: 'Đặt món', role: 'ROLE-CUSTOMER', purpose: 'x', requirements: ['R02', 'R03'], fields: [], route: '', spec: '' };
const check = (over: Partial<PageCheck> = {}): PageCheck => ({ shots: [], fails: [], warns: [], primaryAboveFold: true, consoleErrors: [], ...over });
const good = `<!doctype html><html><head><title>Đặt món · Quán cà phê Mộc</title></head><body><header>Quán cà phê Mộc</header><h1>Đặt món</h1>
<ul data-req="R02"><li><svg></svg>Cà phê sữa đá 29.000đ</li></ul><div data-req="R03"></div><button data-primary>Đặt</button></body></html>`;

describe('pageGates (10 quy tắc AIPSO, phần đo được bằng code)', () => {
  it('trang đạt mọi cổng', () => expect(pageGates(good, page, brief, check())).toEqual([]));

  it('quy tắc 1: thiếu tên dự án ở title hoặc thân trang', () => {
    expect(pageGates(good.replace(/Quán cà phê Mộc/g, 'Hẻm 24'), page, brief, check()).join()).toMatch(/1\..*Quán cà phê Mộc/);
  });
  it('quy tắc 2: không có hình (svg/img) nào', () => {
    expect(pageGates(good.replace('<svg></svg>', ''), page, brief, check()).join()).toMatch(/2\./);
  });
  it('quy tắc 3: nút chính dưới nếp gập hoặc không gắn data-primary', () => {
    expect(pageGates(good, page, brief, check({ primaryAboveFold: false })).join()).toMatch(/3\..*900/);
    expect(pageGates(good, page, brief, check({ primaryAboveFold: null })).join()).toMatch(/3\..*data-primary/);
  });
  it('quy tắc 6: requirement của trang thiếu data-req', () => {
    expect(pageGates(good.replace(' data-req="R03"', ''), page, brief, check()).join()).toMatch(/6\..*R03/);
  });
  it('quy tắc 7: lỗi console hoặc console.assert sai', () => {
    expect(pageGates(good, page, brief, check({ consoleErrors: ['tổng sai'] })).join()).toMatch(/7\..*tổng sai/);
  });
  it('quy tắc 8–9: mọi FAIL của inspect/lint', () => {
    expect(pageGates(good, page, brief, check({ fails: ['edge-text: chữ sát mép'] })).join()).toMatch(/edge-text/);
  });
  it('quy tắc 10: tiền sai định dạng', () => {
    for (const bad of ['35000 đ', '35,000đ', '35.000 VNĐ', '35.000 đ']) expect(pageGates(good.replace('29.000đ', bad), page, brief, check()).join(), bad).toMatch(/10\./);
  });
});
