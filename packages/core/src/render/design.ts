import type { StylePreset } from '@aipso/blueprint';

export interface PresetTokens {
  name: string;
  fit: string;
  colors: Array<[string, string, string]>;
  font: string;
  radius: { control: number; card: number; modal: number };
  layoutNote: string;
}

export const PRESETS: Record<StylePreset, PresetTokens> = {
  'clean-commerce': {
    name: 'Clean Commerce', fit: 'Bán hàng',
    colors: [
      ['--color-primary', '#F97316', 'Nút chính, link nhấn, badge giỏ'],
      ['--color-primary-hover', '#EA580C', 'Hover nút chính'],
      ['--color-bg', '#FFFFFF', 'Nền trang'],
      ['--color-surface', '#F8FAFC', 'Nền card, sidebar admin'],
      ['--color-border', '#E2E8F0', 'Viền input, card, bảng'],
      ['--color-text', '#0F172A', 'Chữ chính'],
      ['--color-muted', '#64748B', 'Chữ phụ, placeholder'],
      ['--color-success', '#16A34A', 'Toast thành công, trạng thái hoàn tất'],
      ['--color-warning', '#D97706', 'Trạng thái chờ / đang xử lý'],
      ['--color-danger', '#DC2626', 'Lỗi, hết hàng, hủy, nút xóa'],
    ],
    font: 'Inter', radius: { control: 8, card: 12, modal: 16 },
    layoutNote: 'Nền sáng, màu nhấn cam, card sản phẩm bo tròn',
  },
  corporate: {
    name: 'Corporate', fit: 'Quản lý nội bộ',
    colors: [
      ['--color-primary', '#2563EB', 'Nút chính, link'],
      ['--color-primary-hover', '#1D4ED8', 'Hover nút chính'],
      ['--color-bg', '#FFFFFF', 'Nền trang'],
      ['--color-surface', '#F1F5F9', 'Sidebar, header bảng'],
      ['--color-border', '#CBD5E1', 'Viền'],
      ['--color-text', '#0F172A', 'Chữ chính'],
      ['--color-muted', '#475569', 'Chữ phụ'],
      ['--color-success', '#15803D', 'Thành công'],
      ['--color-warning', '#B45309', 'Cảnh báo'],
      ['--color-danger', '#B91C1C', 'Lỗi, xóa'],
    ],
    font: 'Inter', radius: { control: 6, card: 8, modal: 12 },
    layoutNote: 'Sidebar trái, bảng dữ liệu dày, ít trang trí',
  },
  friendly: {
    name: 'Friendly', fit: 'Đặt lịch, nhà hàng',
    colors: [
      ['--color-primary', '#DB2777', 'Nút chính'],
      ['--color-primary-hover', '#BE185D', 'Hover'],
      ['--color-bg', '#FFFBF5', 'Nền ấm'],
      ['--color-surface', '#FEF3E7', 'Card'],
      ['--color-border', '#F3D9C4', 'Viền'],
      ['--color-text', '#3F2A1D', 'Chữ chính'],
      ['--color-muted', '#8A6E5C', 'Chữ phụ'],
      ['--color-success', '#15803D', 'Thành công'],
      ['--color-warning', '#C2410C', 'Cảnh báo'],
      ['--color-danger', '#B91C1C', 'Lỗi'],
    ],
    font: 'Nunito', radius: { control: 12, card: 20, modal: 24 },
    layoutNote: 'Màu ấm, góc bo lớn, khoảng trắng rộng',
  },
  'minimal-dark': {
    name: 'Minimal Dark', fit: 'Công cụ, dashboard',
    colors: [
      ['--color-primary', '#22D3EE', 'Nút chính'],
      ['--color-primary-hover', '#06B6D4', 'Hover'],
      ['--color-bg', '#0B1120', 'Nền tối'],
      ['--color-surface', '#111827', 'Card, sidebar'],
      ['--color-border', '#1F2937', 'Viền'],
      ['--color-text', '#E5E7EB', 'Chữ chính'],
      ['--color-muted', '#9CA3AF', 'Chữ phụ'],
      ['--color-success', '#4ADE80', 'Thành công'],
      ['--color-warning', '#FBBF24', 'Cảnh báo'],
      ['--color-danger', '#F87171', 'Lỗi'],
    ],
    font: 'Inter', radius: { control: 6, card: 10, modal: 12 },
    layoutNote: 'Nền tối, tương phản cao, chữ nhỏ gọn',
  },
};
