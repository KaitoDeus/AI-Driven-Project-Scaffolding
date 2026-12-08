import { describe, expect, it } from 'vitest';
import { planArchitecture } from './arch';
import { sample } from './fixtures';

describe('planArchitecture', () => {
  it('chia module theo chức năng, entity theo module, orders phụ thuộc auth', () => {
    const s = sample();
    const a = planArchitecture(s.confirmed, s.spec, s.domain);
    expect(a.modules).toEqual([
      { id: 'auth', name: 'Đăng nhập', requirements: ['R01'], entities: ['ENT-USER'], dependsOn: [] },
      { id: 'orders', name: 'Đặt món', requirements: ['R02'], entities: ['ENT-ORDER'], dependsOn: ['auth'] },
    ]);
    expect(a.adr).toContain('ADR-001');
  });

  it('người dùng chọn mẫu khác ở M3: theo người dùng, ADR ghi rõ; mẫu lạ thì bỏ qua', () => {
    const s = sample();
    const auto = planArchitecture(s.confirmed, s.spec, s.domain);
    const picked = planArchitecture(s.confirmed, s.spec, s.domain, [], 'split-admin');
    expect(picked.pattern).toBe('split-admin');
    expect(picked.adr).toContain('người dùng chọn ở M3');
    expect(picked.scores).toEqual(auto.scores);
    expect(planArchitecture(s.confirmed, s.spec, s.domain, [], 'khong-co').pattern).toBe(auto.pattern);
    expect(planArchitecture(s.confirmed, s.spec, s.domain, [], auto.pattern).adr).not.toContain('người dùng chọn');
  });

  it('tất định: cùng đầu vào cùng kết quả', () => {
    const s = sample();
    expect(planArchitecture(s.confirmed, s.spec, s.domain)).toEqual(planArchitecture(s.confirmed, s.spec, s.domain));
  });

  it('yêu cầu quy mô lớn chọn modular monolith sẵn sàng mở rộng ngang', () => {
    const s = sample();
    s.spec.nonFunctional.push({ id: 'NFR-02', category: 'scale', statement: 'Phục vụ người dùng đồng thời', metric: '5.000 người dùng đồng thời' });
    expect(planArchitecture(s.confirmed, s.spec, s.domain).pattern).toBe('modular-monolith-scale');
  });

  it('nhiều vòng đời trạng thái chọn máy trạng thái', () => {
    const s = sample();
    s.domain.states.push({ code: 'ST-TABLE', entity: 'ENT-ORDER', states: ['Trống', 'Có khách'], transitions: [{ from: 'Trống', to: 'Có khách', by: 'ROLE-STAFF', requirement: 'R02' }] });
    expect(planArchitecture(s.confirmed, s.spec, s.domain).pattern).toBe('state-machine');
  });

  it('ref hai chiều không tạo vòng phụ thuộc', () => {
    const s = sample();
    s.domain.entities[0]!.fields.push({ name: 'lastOrder', label: 'Đơn gần nhất', type: 'ref', required: false, unique: false, rule: 'ENT-ORDER' });
    const a = planArchitecture(s.confirmed, s.spec, s.domain);
    expect(a.modules.find((m) => m.id === 'auth')!.dependsOn).toEqual([]);
  });

  it('chừa chỗ cho chức năng lộ trình (FR-49): gắn vào module của chức năng nó phụ thuộc, hoặc module mới', () => {
    const s = sample();
    const roadmap = [
      ...s.proposal.roadmap,
      { name: 'Đặt bàn trước', description: 'Khách giữ bàn theo giờ', dependsOn: ['F01', 'F02'] },
      { name: 'Blog quán', description: '', dependsOn: [] },
    ];
    const a = planArchitecture(s.confirmed, s.spec, s.domain, roadmap);
    expect(a.roadmap).toEqual([
      { name: 'Tích điểm', modules: ['orders'], plan: 'Gắn vào module orders (dùng chung dữ liệu, không thêm module)' },
      { name: 'Đặt bàn trước', modules: ['auth', 'orders'], plan: 'Module mới, phụ thuộc auth, orders' },
      { name: 'Blog quán', modules: [], plan: 'Module mới, phụ thuộc auth' },
    ]);
    expect(a.adr).toContain('**Chừa chỗ cho lộ trình (FR-49):**');
    expect(a.adr).toContain('- Tích điểm: Gắn vào module orders');
  });
});
