import type { Acceptance, Confirmed, DomainModel, Proposal, SpecDoc } from '@aipso/contracts';

/** Bộ dữ liệu nhỏ, đúng chuẩn, dùng cho test các Agent (đặt món quán cà phê, 2 requirement). */
export function sample(): { proposal: Proposal; confirmed: Confirmed; spec: SpecDoc; domain: DomainModel; acceptance: Acceptance } {
  const features: Confirmed['features'] = [
    { id: 'F01', name: 'Đăng nhập', description: 'Khách đăng nhập bằng email', module: 'auth', priority: 'Must' },
    { id: 'F02', name: 'Đặt món', description: 'Khách đặt món tại bàn', module: 'orders', priority: 'Must' },
  ];
  return {
    proposal: {
      slug: 'quan-ca-phe',
      systemType: 'Bán hàng',
      summary: 'Web đặt món cho quán cà phê',
      goal: 'Khách tự đặt món, nhân viên nhận đơn',
      features,
      assumptions: [],
      roadmap: [{ name: 'Tích điểm', description: '', dependsOn: ['F02'] }],
      questions: [{ id: 'Q1', question: 'Có thanh toán online không?', why: 'Ảnh hưởng luồng đặt món', kind: 'single', impact: 'high', sources: [], round: 1, options: ['Có', 'Không'], unit: '', suggested: 'Không' }],
    },
    confirmed: {
      features,
      answers: [{ id: 'Q1', question: 'Có thanh toán online không?', options: ['Có', 'Không'], suggested: 'Không', answer: 'Không', decidedBy: 'agent' }],
      stackLocked: true,
      by: 'auto',
    },
    spec: {
      requirements: [
        {
          id: 'R01',
          featureId: 'F01',
          title: 'Đăng nhập bằng email',
          priority: 'Must',
          roles: ['ROLE-GUEST'],
          story: 'Là khách, tôi muốn đăng nhập để đặt món',
          description: 'Khách nhập email và mật khẩu để vào tài khoản',
          preconditions: ['Đã có tài khoản'],
          flow: ['Mở trang đăng nhập', 'Nhập email, mật khẩu', 'Bấm Đăng nhập'],
          result: 'Chuyển tới trang thực đơn',
          errors: [{ case: 'Sai mật khẩu', message: 'Email hoặc mật khẩu không đúng' }],
          constraints: ['Mật khẩu 8–64 ký tự'],
          fe: 'Trang /login',
          be: 'POST /auth/login',
          db: 'Bảng User',
        },
        {
          id: 'R02',
          featureId: 'F02',
          title: 'Đặt món tại bàn',
          priority: 'Must',
          roles: ['ROLE-CUSTOMER'],
          story: 'Là khách, tôi muốn đặt món tại bàn để không phải xếp hàng',
          description: 'Khách chọn món, số lượng và gửi đơn',
          preconditions: ['Đã đăng nhập'],
          flow: ['Chọn món', 'Nhập số lượng 1–20', 'Bấm Gửi đơn'],
          result: 'Đơn ở trạng thái Chờ pha',
          errors: [{ case: 'Món đã hết', message: 'Món này đã hết, vui lòng chọn món khác' }],
          constraints: ['Số lượng 1–20'],
          fe: 'Trang /menu',
          be: 'POST /orders',
          db: 'Bảng Order, OrderItem',
        },
      ],
      nonFunctional: [{ id: 'NFR-01', category: 'performance', statement: 'Trang thực đơn tải nhanh dưới ngưỡng', metric: 'p95 < 500 ms' }],
    },
    domain: {
      roles: [
        { code: 'ROLE-GUEST', name: 'Khách chưa đăng nhập', kind: 'guest', description: '' },
        { code: 'ROLE-CUSTOMER', name: 'Khách hàng', kind: 'customer', description: '' },
        { code: 'ROLE-STAFF', name: 'Nhân viên', kind: 'staff', description: '' },
      ],
      entities: [
        { code: 'ENT-USER', name: 'Người dùng', module: 'auth', description: '', fields: [{ name: 'email', label: 'Email', type: 'text', required: true, unique: true, rule: 'email, tối đa 120 ký tự' }] },
        {
          code: 'ENT-ORDER',
          name: 'Đơn',
          module: 'orders',
          description: '',
          fields: [
            { name: 'customer', label: 'Khách', type: 'ref', required: true, unique: false, rule: 'ENT-USER' },
            { name: 'status', label: 'Trạng thái', type: 'enum', required: true, unique: false, rule: 'Chờ pha, Đã xong' },
          ],
        },
      ],
      permissions: [
        { role: 'ROLE-GUEST', requirement: 'R01' },
        { role: 'ROLE-CUSTOMER', requirement: 'R02' },
      ],
      rules: [{ code: 'BR-01', statement: 'Mỗi đơn tối đa 20 món', requirements: ['R02'] }],
      states: [{ code: 'ST-ORDER', entity: 'ENT-ORDER', states: ['Chờ pha', 'Đã xong'], transitions: [{ from: 'Chờ pha', to: 'Đã xong', by: 'ROLE-STAFF', requirement: 'R02' }] }],
    },
    acceptance: {
      scenarios: [
        { id: 'AC-R01-1', requirement: 'R01', kind: 'happy', given: 'Có tài khoản a@x.vn', when: 'Nhập đúng mật khẩu', then: 'Vào trang thực đơn' },
        { id: 'AC-R01-2', requirement: 'R01', kind: 'error', given: 'Có tài khoản a@x.vn', when: 'Nhập sai mật khẩu', then: 'Thấy "Email hoặc mật khẩu không đúng"' },
        { id: 'AC-R01-3', requirement: 'R01', kind: 'edge', given: 'Mật khẩu 64 ký tự', when: 'Đăng nhập', then: 'Thành công' },
        { id: 'AC-R02-1', requirement: 'R02', kind: 'happy', given: 'Đã đăng nhập', when: 'Đặt 2 món', then: 'Đơn Chờ pha' },
        { id: 'AC-R02-2', requirement: 'R02', kind: 'error', given: 'Món đã hết', when: 'Đặt món', then: 'Thấy "Món này đã hết, vui lòng chọn món khác"' },
        { id: 'AC-R02-3', requirement: 'R02', kind: 'edge', given: 'Số lượng 20', when: 'Đặt món', then: 'Thành công' },
      ],
      flows: [{ role: 'ROLE-CUSTOMER', steps: ['/login', '/menu', 'Gửi đơn'] }],
    },
  };
}
