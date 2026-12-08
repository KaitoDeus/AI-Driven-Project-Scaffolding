import { BUILTIN_KNOWLEDGE, type KnowledgeSystem } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderKnowledge, type KbViewState } from './knowledge-view.js';

const builtIn = [...BUILTIN_KNOWLEDGE];
const mine: KnowledgeSystem = { id: 'nha-khoa', name: 'Phòng khám <nha khoa>', copiedFrom: 'Đặt lịch hẹn', features: ['Đặt lịch khám', 'Hồ sơ bệnh nhân'], roles: [{ name: 'Bệnh nhân', does: 'đặt lịch' }], nfr: [{ label: 'Phiên đăng nhập', value: '8 giờ' }] };
const st = (over: Partial<KbViewState> = {}): KbViewState => ({ builtIn, mine: [mine], selected: 'ban-hang', draft: null, dirty: false, error: null, ...over });

describe('renderKnowledge (M10)', () => {
  it('danh sách Có sẵn và Của tôi kèm số chức năng; nút Nhập, Xuất, Thêm loại hệ thống', () => {
    const h = renderKnowledge(st());
    expect(h).toContain('<h1>Bộ tri thức</h1>');
    expect(h).toMatch(/data-select="ban-hang"[^>]*aria-current="true"/);
    expect(h).toContain('Phòng khám &lt;nha khoa&gt;');
    for (const a of ['import', 'export', 'add']) expect(h).toContain(`data-kb="${a}"`);
    expect(h).not.toContain('style=');
  });

  it('loại có sẵn: chỉ đọc (chip chức năng, vai trò, yêu cầu phi chức năng), có Sao chép, không có Xóa/Lưu', () => {
    const h = renderKnowledge(st());
    expect(h).toContain('Có sẵn · chỉ đọc');
    expect(h).toContain('Giỏ hàng');
    expect(h).toContain('data-kb="copy"');
    expect(h).not.toContain('data-kb="remove"');
    expect(h).not.toContain('data-field=');
  });

  it('loại của tôi: sửa tên, bỏ/thêm chức năng, vai trò, yêu cầu; Lưu tắt khi chưa đổi, bật khi đã đổi; lỗi kiểm cấu trúc hiện rõ', () => {
    const h = renderKnowledge(st({ selected: 'nha-khoa' }));
    expect(h).toContain('sao chép từ Đặt lịch hẹn');
    expect(h).toContain('data-field="name"');
    expect(h).toContain('data-del="features" data-i="1"');
    expect(h).toContain('data-add-row="roles"');
    expect(h).toMatch(/data-kb="save" disabled/);
    expect(renderKnowledge(st({ selected: 'nha-khoa', dirty: true }))).toMatch(/data-kb="save">/);
    expect(renderKnowledge(st({ error: 'Chức năng bắt buộc bị trùng' }))).toContain('role="alert">Chức năng bắt buộc bị trùng');
  });

  it('chưa có loại của tôi: lời nhắn, nút Xuất tắt', () => {
    const h = renderKnowledge(st({ mine: [] }));
    expect(h).toContain('Chưa có. Bấm Sao chép');
    expect(h).toMatch(/data-kb="export" disabled/);
  });
});
