import type { UiDoc } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { approvedTheme } from '../runtime/build-context';

const dir = (id: string, accent: string) => ({ id, name: `Hướng ${id}`, idea: `Ý tưởng ${id}.`, seed: 1, kind: 'app' as const, tokens: { colors: { accent, ground: '#f9fbfc', bad: 'red' }, font: 'IBM Plex Sans', radius: 40, gap: 24 } });
const ui: UiDoc = { directions: [dir('a', '#111111'), dir('b', '#1b6c80')], recommended: 'a', reason: 'r', pages: [], chosen: 'b' };

describe('approvedTheme: giao diện duyệt ở M11 thành theme của khung', () => {
  it('lấy đúng hướng đã chọn (không phải hướng đề xuất); bỏ màu không phải mã hex; bo góc giới hạn 32', () => {
    expect(approvedTheme(ui, { by: 'user' })).toEqual({ name: 'Hướng b', idea: 'Ý tưởng b.', colors: { accent: '#1b6c80', ground: '#f9fbfc' }, font: 'IBM Plex Sans', radius: 32 });
  });

  it('chưa duyệt (không có final), chưa chọn, hoặc không bật UX/UI: không có theme (khung dùng preset)', () => {
    expect(approvedTheme(ui, undefined)).toBeUndefined();
    expect(approvedTheme({ ...ui, chosen: null }, { by: 'user' })).toBeUndefined();
    expect(approvedTheme(undefined, undefined)).toBeUndefined();
  });
});
