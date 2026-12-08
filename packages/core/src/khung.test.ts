import { assembleBlueprint, ecommerceFixture, type Blueprint } from '@aipso/blueprint';
import { describe, expect, it } from 'vitest';
import { generatePackage } from './generate';

/** Khung may đo (SRS mục 2.4): kiến trúc, cấu hình NFR, vai trò nghiệp vụ, vòng đời trạng thái thể hiện trong file khung. */
function tailored(): Blueprint {
  const f = structuredClone(ecommerceFixture);
  f.analysis.roles = [...f.analysis.roles, { id: 'WAREHOUSE', name: 'Thủ kho', description: 'Nhập xuất kho', kind: 'staff' }];
  const ep = f.iface.endpoints.find((e) => e.method === 'GET' && e.auth === 'ADMIN')!;
  ep.auth = 'WAREHOUSE,ADMIN';
  return assembleBlueprint({
    ...f,
    answers: {},
    packVersion: '0.1.0',
    extra: {
      architecture: {
        pattern: 'state-machine',
        label: 'Máy trạng thái',
        reasons: ['2 vòng đời trạng thái'],
        alternatives: [{ label: 'Modular monolith', score: 4, reasons: ['Nhiều module (12)'] }],
        adr: '# ADR-001 Chọn mẫu kiến trúc\n\n**Quyết định:** Máy trạng thái.',
      },
      runtimeConfig: { rateLimits: [{ path: '/auth/register', max: 10, windowSec: 60, nfr: 'NFR-03' }], jwtAccessTtl: '30m', pageSize: 12, corsOrigins: ['https://shop.vn'] },
      nfrTrace: [
        { id: 'NFR-03', statement: 'Giới hạn đăng ký', metric: 'Tối đa 10 yêu cầu trong 1 phút', setting: 'RATE_LIMIT', value: '10 yêu cầu / 60 giây · /auth/register', reason: '' },
        { id: 'NFR-04', statement: 'API nhanh', metric: 'p95 < 800 ms', setting: '', value: '', reason: 'Số đo hiệu năng: đo khi build và nghiệm thu, không phải cấu hình' },
      ],
      roadmap: [
        { name: 'Tích điểm thành viên', description: 'Cộng điểm theo đơn', modules: ['orders'], plan: 'Gắn vào module orders (dùng chung dữ liệu, không thêm module)' },
        { name: 'Blog thời trang', description: '', modules: [], plan: 'Module mới, phụ thuộc auth' },
      ],
      lifecycles: [
        {
          code: 'ST-ORDER',
          entity: 'Order',
          field: 'status',
          enum: 'OrderStatus',
          module: 'orders',
          transitions: [
            { from: 'PENDING', to: 'CONFIRMED', by: 'ADMIN', requirement: 'R08' },
            { from: 'PENDING', to: 'CANCELLED', by: 'CUSTOMER', requirement: 'R09' },
          ],
        },
      ],
    },
  });
}

describe('khung may đo theo kết quả phân tích và thiết kế', () => {
  const bp = tailored();
  const { files, report } = generatePackage(bp);

  it('Validator vẫn 0 lỗi, 0 cảnh báo', () => {
    expect(report.issues).toEqual([]);
  });

  it('mẫu kiến trúc Agent Kiến trúc chọn có trong ARCHITECTURE.md và ADR trong DECISIONS.md (không ghi cố định Modular Monolith)', () => {
    const arch = files.get('docs/ARCHITECTURE.md')!;
    expect(arch).toContain('**Máy trạng thái**');
    expect(arch).toContain('2 vòng đời trạng thái');
    expect(arch).not.toContain('Kiểu: **Modular Monolith**');
    expect(files.get('DECISIONS.md')).toContain('# ADR-001 Chọn mẫu kiến trúc');
  });

  it('mỗi module một thư mục, đăng ký sẵn trong app.module.ts', () => {
    const app = files.get('backend/src/app.module.ts')!;
    for (const m of bp.modules) {
      const cls = files.get(`backend/src/modules/${m.id}/${m.id}.module.ts`);
      expect(cls, m.id).toBeDefined();
      expect(cls).toContain(m.requirements.join(', '));
      expect(app).toContain(`./modules/${m.id}/${m.id}.module`);
    }
  });

  it('chừa chỗ cho chức năng lộ trình (FR-49): ARCHITECTURE.md và module sẽ chứa nó, không tạo bảng trước', () => {
    const arch = files.get('docs/ARCHITECTURE.md')!;
    expect(arch).toContain('## 7. Lộ trình mở rộng (chừa chỗ, FR-49)');
    expect(arch).toContain('| Tích điểm thành viên | Cộng điểm theo đơn | Gắn vào module orders (dùng chung dữ liệu, không thêm module) |');
    expect(files.get('backend/src/modules/orders/orders.module.ts')).toContain('Chừa chỗ cho lộ trình: Tích điểm thành viên');
    expect(files.get('docs/REQUIREMENTS.md')).toContain('Tích điểm thành viên');
  });

  it('vòng đời trạng thái thành hàm kiểm tra chuyển hợp lệ, có mã ST- và requirement', () => {
    const lc = files.get('backend/src/modules/orders/order-status.lifecycle.ts')!;
    expect(lc).toContain('ST-ORDER');
    expect(lc).toContain("{ from: 'PENDING', to: 'CONFIRMED', by: ['ADMIN'], requirement: 'R08' }");
    expect(lc).toContain('export function canTransitionOrderStatus(');
  });

  it('NFR có số đo thành cấu hình cụ thể: .env.example, app-config.ts, main.ts dùng giới hạn tần suất', () => {
    const env = files.get('.env.example')!;
    expect(env).toContain('JWT_ACCESS_TTL=30m');
    expect(env).toContain('PAGE_SIZE=12');
    expect(env).toContain('CORS_ORIGIN=http://localhost:3000,https://shop.vn');
    const cfg = files.get('backend/src/config/app-config.ts')!;
    expect(cfg).toContain("{ path: '/auth/register', max: 10, windowSec: 60 }, // NFR-03");
    expect(files.get('backend/src/main.ts')).toContain('rateLimit(appConfig.rateLimits)');
    expect(files.has('backend/src/common/rate-limit.middleware.ts')).toBe(true);
    const arch = files.get('docs/ARCHITECTURE.md')!;
    expect(arch).toContain('| NFR-03 |');
    expect(arch).toContain('Số đo hiệu năng: đo khi build');
  });

  it('vai trò nghiệp vụ giữ nguyên trong tài liệu và quyền endpoint', () => {
    expect(files.get('docs/REQUIREMENTS.md')).toContain('`WAREHOUSE` (Thủ kho');
    expect(files.get('docs/API.md')).toContain('WAREHOUSE hoặc ADMIN');
  });

  const legacyName = new RegExp(['aip', 'co'].join(''), 'i');
  it('không còn tên cũ ở đường dẫn hay nội dung người dùng thấy', () => {
    const hits = [...files].filter(([p, c]) => legacyName.test(p) || legacyName.test(c)).map(([p]) => p);
    expect(hits).toEqual([]);
    expect(JSON.parse(files.get('package.json')!).scripts['metrics:report']).toBe('node scripts/metrics-report.mjs');
  });

  it('skill nghiệp vụ domain-rules: bảng vòng đời, hàm kiểm của khung; task module orders dùng skill; gói không có quy tắc thì không sinh', () => {
    const skill = files.get('.claude/skills/domain-rules/SKILL.md')!;
    expect(skill).toMatch(/^---\nname: domain-rules\ndescription: .*module orders/);
    expect(skill).toContain('| PENDING | CONFIRMED | ADMIN | R08 |');
    expect(skill).toContain('`backend/src/modules/orders/order-status.lifecycle.ts`');
    expect(files.get('docs/TASKS.md')!).toMatch(/Module orders[\s\S]*?`domain-rules`/);
    expect(generatePackage(assembleBlueprint({ ...ecommerceFixture, answers: {}, packVersion: '0.1.0' })).files.has('.claude/skills/domain-rules/SKILL.md')).toBe(false);
  });
});
