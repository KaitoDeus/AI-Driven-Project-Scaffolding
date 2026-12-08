import { describe, expect, it } from 'vitest';
import { domainToData } from '../team/agents/data';
import { sample } from '../team/agents/fixtures';
import { renderPrismaSchema } from './s1';
import type { Blueprint } from '@aipso/blueprint';

/** Mô hình nghiệp vụ rút gọn của đề Cà Phê Mộc (SRS mục 4). */
function cafeBlueprint(): Blueprint {
  const s = sample();
  s.domain.roles = [
    { code: 'ROLE-GUEST', name: 'Khách hàng', kind: 'guest', description: '' },
    { code: 'ROLE-STAFF', name: 'Nhân viên quầy', kind: 'staff', description: '' },
  ];
  s.domain.states = [];
  s.domain.entities = [
    { code: 'ENT-MENU_ITEM', name: 'Món', module: 'ordering', description: '', fields: [
      { name: 'maMon', label: 'Mã món', type: 'text', required: true, unique: true, rule: 'VARCHAR(20)' },
      { name: 'giaS', label: 'Giá size S', type: 'money', required: true, unique: false, rule: '' },
    ] },
    { code: 'ENT-ORDER', name: 'Đơn hàng', module: 'ordering', description: '', fields: [
      { name: 'maDon', label: 'Mã đơn', type: 'text', required: true, unique: true, rule: 'VARCHAR(20)' },
    ] },
    { code: 'ENT-ORDER_ITEM', name: 'Dòng đơn', module: 'ordering', description: '', fields: [
      { name: 'maDon', label: 'Mã đơn', type: 'ref', required: true, unique: false, rule: 'khóa ngoại tham chiếu ENT-ORDER' },
    ] },
  ];
  const { data } = domainToData(s.domain);
  return { enums: data.enums, entities: data.entities } as unknown as Blueprint;
}

describe('renderPrismaSchema theo từ điển dữ liệu của đề', () => {
  it('cột và bảng đúng tên SRS (@map), khóa ngoại theo mã ma_don VARCHAR(20)', () => {
    const schema = renderPrismaSchema(cafeBlueprint());
    expect(schema).toContain('  maMon String @unique @db.VarChar(20) @map("ma_mon")');
    expect(schema).toContain('  giaS Int @map("gia_S")');
    expect(schema).toContain('  @@map("mon")');
    expect(schema).toContain('  @@map("dong_don")');
    // Khóa ngoại kiểu chuỗi trỏ Order.maDon, quan hệ đặt tên theo entity đích (không trùng tên trường).
    expect(schema).toContain('  maDon String @db.VarChar(20) @map("ma_don")');
    expect(schema).toContain('  order Order @relation(fields: [maDon], references: [maDon], onDelete: Restrict)');
    // Bảng có cột theo kiểu SRS thì cột thời gian cũng snake_case.
    expect(schema).toContain('  createdAt DateTime @default(now()) @map("created_at")');
  });
});
