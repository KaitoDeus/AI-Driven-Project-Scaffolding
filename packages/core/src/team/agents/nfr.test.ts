import type { SpecDoc } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { mapNfr } from './nfr';

type Nfr = SpecDoc['nonFunctional'][number];
const n = (id: string, category: Nfr['category'], statement: string, metric: string): Nfr => ({ id, category, statement, metric });

/** NFR thật Spec Agent viết cho "Quán cà phê online" (lần chạy 04/12/2026). */
const real: Nfr[] = [
  n('NFR-01', 'security', 'Mật khẩu được băm một chiều trước khi lưu.', '100% bản ghi User có passwordHash dạng bcrypt với cost factor từ 10 trở lên, 0 bản ghi chứa mật khẩu gốc.'),
  n('NFR-02', 'security', 'Mọi trao đổi dữ liệu đăng ký đi qua kết nối mã hóa.', '100% yêu cầu tới /auth/register dùng HTTPS với TLS 1.2 trở lên.'),
  n('NFR-03', 'security', 'Giới hạn số lần gọi API đăng ký từ một địa chỉ IP để chống tạo tài khoản hàng loạt.', 'Tối đa 10 yêu cầu đăng ký trong 1 phút cho mỗi IP, vượt mức trả mã 429.'),
  n('NFR-04', 'performance', 'API đăng ký phản hồi trong thời gian ngắn ở tải bình thường.', '95% yêu cầu POST /auth/register hoàn tất dưới 800 ms với 20 yêu cầu đồng thời.'),
  n('NFR-06', 'availability', 'Chức năng đăng ký sẵn sàng trong giờ mở cửa của quán.', 'Thời gian hoạt động tối thiểu 99,5% mỗi tháng.'),
];

describe('ánh xạ yêu cầu phi chức năng thành cấu hình khung (FR-48)', () => {
  it('NFR thật: bcrypt cost, giới hạn tần suất đúng API; NFR không phải cấu hình thì ghi lý do', () => {
    const { config, trace } = mapNfr(real);
    expect(config.bcryptRounds).toBe(10);
    expect(config.rateLimits).toEqual([{ path: '/auth/register', max: 10, windowSec: 60, nfr: 'NFR-03' }]);
    expect(trace.find((t) => t.id === 'NFR-03')).toMatchObject({ setting: 'RATE_LIMIT', value: '10 yêu cầu / 60 giây · /auth/register' });
    expect(trace.find((t) => t.id === 'NFR-01')).toMatchObject({ setting: 'BCRYPT_ROUNDS', value: '10' });
    // Không phải cấu hình của khung: có lý do rõ, không bị bỏ sót.
    expect(trace.find((t) => t.id === 'NFR-02')!.reason).toMatch(/HTTPS/);
    expect(trace.find((t) => t.id === 'NFR-04')!.reason).toMatch(/đo/i);
    expect(trace.find((t) => t.id === 'NFR-06')!.reason).toMatch(/hạ tầng/);
    expect(trace).toHaveLength(real.length);
  });

  it('thời hạn JWT, phân trang, CORS, giới hạn chung cho mọi API', () => {
    const { config, trace } = mapNfr([
      n('NFR-01', 'security', 'Phiên đăng nhập tự hết hạn khi không hoạt động.', 'Token truy cập hết hạn sau 30 phút; refresh token hiệu lực 14 ngày.'),
      n('NFR-02', 'performance', 'Danh sách món tải theo trang.', 'Mỗi trang 12 món, tối đa 50 món mỗi trang.'),
      n('NFR-03', 'security', 'Chỉ giao diện của quán được gọi API (CORS).', 'CORS chỉ cho https://quancafe.vn và https://admin.quancafe.vn.'),
      n('NFR-04', 'security', 'Chống dò mật khẩu và quét API.', 'Mỗi IP tối đa 300 request/phút cho toàn bộ API.'),
    ]);
    expect(config).toMatchObject({ jwtAccessTtl: '30m', jwtRefreshTtl: '14d', pageSize: 12, pageSizeMax: 50, corsOrigins: ['https://quancafe.vn', 'https://admin.quancafe.vn'] });
    expect(config.rateLimits).toEqual([{ path: '', max: 300, windowSec: 60, nfr: 'NFR-04' }]);
    expect(trace.map((t) => t.setting)).toEqual(['JWT_ACCESS_TTL, JWT_REFRESH_TTL', 'PAGE_SIZE, PAGE_SIZE_MAX', 'CORS_ORIGIN', 'RATE_LIMIT']);
  });

  it('không có NFR thì dùng mặc định của khung (JWT 15 phút / 7 ngày, 20 bản ghi mỗi trang, bcrypt 10)', () => {
    const { config, trace } = mapNfr([]);
    expect(config).toEqual({ rateLimits: [], jwtAccessTtl: '15m', jwtRefreshTtl: '7d', pageSize: 20, pageSizeMax: 100, bcryptRounds: 10, corsOrigins: [], logLevel: 'log' });
    expect(trace).toEqual([]);
  });
});
