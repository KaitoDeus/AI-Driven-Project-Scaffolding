import type { DomainModel } from '@aipso/contracts';
import type { DataDesign, EntityField, Lifecycle } from '@aipso/blueprint';
import type { z } from 'zod';
import { entityName } from './convert';

type Data = z.infer<typeof DataDesign>;
type DomainEntity = DomainModel['entities'][number];
type DomainField = DomainEntity['fields'][number];
type Account = Data['seed']['accounts'][number];

/** Mật khẩu dùng thử chung cho mọi tài khoản seed (dữ liệu demo, không phải bí mật). */
export const DEMO_PASSWORD = 'Demo@123';
const DEFAULT_TEXT_MAX = 255;

/** "Chờ pha" → CHO_PHA; giá trị enum của bộ khung chỉ gồm A–Z và _. */
export function enumValue(label: string): string {
  return (
    label
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/gi, 'D')
      .toUpperCase()
      .replace(/[^A-Z]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'VALUE'
  );
}

const pascal = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const roleId = (code: string) => code.replace(/^ROLE-/, '');
/** OrderItem → order_items (bảng chỉ gồm a–z và _). */
const tableOf = (name: string) => `${name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z_]/g, '')}s`.replace(/(s|x|ch|sh)s$/, '$1es').replace(/([^aeiou])ys$/, '$1ies');
/** "Đơn hàng" → don_hang: bảng đặt theo tên thực thể trong đề (từ điển dữ liệu SRS), chỉ a–z và _. */
const tableFromLabel = (label: string) =>
  label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_+|_+$/g, '');
/** maMon → ma_mon, giaS → gia_S, giaXL → gia_XL: tên cột theo từ điển dữ liệu của đề (snake_case, giữ phần viết HOA). */
export function columnOf(name: string): string {
  return name
    .split(/(?<=[a-z0-9])(?=[A-Z])/)
    .map((w) => (w === w.toUpperCase() ? w : w.toLowerCase()))
    .join('_');
}
/** Trường ref của Mô hình nghiệp vụ ("customer") → khóa ngoại "customerId". */
const refName = (f: DomainField) => (f.type === 'ref' && !/Id$/.test(f.name) ? `${f.name}Id` : f.name);

/** Độ dài tối đa ghi trong rule: "VARCHAR(20)", "tối đa 120 ký tự", "8–64 ký tự", "đúng 10 ký tự"; giờ "HH:mm" dài 5. */
function maxLength(rule: string): number | undefined {
  const m =
    rule.match(/\b(?:VAR)?CHAR\s*\(\s*(\d+)\s*\)/i) ??
    rule.match(/(?:tối đa|không quá|<=|≤)\s*(\d+)\s*ký tự/iu) ??
    rule.match(/\d+\s*[–-]\s*(\d+)\s*ký tự/u) ??
    rule.match(/đúng\s*(\d+)\s*ký tự/iu);
  if (m) return Number(m[1]);
  return /\bTIME\b|HH:mm/.test(rule) ? 5 : undefined;
}

/** Giá trị enum ghi trong rule: "Giá trị: A, B, C; ...", "CHAR(1), chỉ nhận S, M hoặc L" hoặc "Chờ pha, Đã xong". */
function enumLabels(rule: string): string[] {
  const part = rule.match(/(?:giá trị|chỉ nhận|chỉ gồm|gồm|một trong)\s*:?\s*([^;.]+)/iu)?.[1] ?? rule.split(/[;.]/)[0] ?? '';
  const sqlType = /^(?:(?:VAR)?CHAR\s*\(\s*\d+\s*\)|ENUM|TEXT)$/i;
  return [...new Set(part.split(/\s*(?:,|\||\/|\bhoặc\b)\s*/u).map((s) => s.trim()).filter((s) => s && !sqlType.test(s)))];
}

/** Giá trị mặc định ghi trong rule: "...; mặc định Chờ xác nhận". */
const defaultLabel = (rule: string) => rule.match(/mặc định\s*:?\s*([^;.,]+)/iu)?.[1]?.trim();

const isPasswordField = (f: { name: string; type?: string }) =>
  (!f.type || f.type === 'text') && /^(?:(?:user|account|hashed|login)?password(?:hash|encrypted)?|matKhau(?:Hash|Bam|MaHoa)?)$/i.test(f.name);

/**
 * Entity tài khoản đăng nhập: ENT-USER/ACCOUNT/TAI_KHOAN, entity có trường mật khẩu (vd. "Tài khoản quản trị"),
 * hoặc entity của module auth có email. Không nhận ra thì khung thêm bảng User thứ hai (trùng chức năng).
 */
function isUserEntity(e: DomainEntity): boolean {
  return /^ENT-(?:[A-Z0-9_]*_)?(USER|ACCOUNT|TAI_KHOAN|NGUOI_DUNG)$/.test(e.code) || e.fields.some(isPasswordField) || (e.module === 'auth' && e.fields.some((f) => f.name === 'email'));
}

/** Trường khung S1 cần để đăng nhập, thêm vào entity người dùng khi Mô hình nghiệp vụ chưa có. */
const AUTH_FIELDS = ['email', 'passwordHash', 'fullName', 'role'] as const;

/**
 * Trường của entity tài khoản ứng với trường đăng nhập của khung: tenDangNhap → email, matKhauHash → passwordHash,
 * vaiTro → role. Tên cột giữ đúng tên của đề (ten_dang_nhap…), code của khung dùng tên chuẩn.
 */
function authAlias(f: DomainField): (typeof AUTH_FIELDS)[number] | undefined {
  if (/^(email|tenDangNhap|username|taiKhoan|login)$/i.test(f.name)) return 'email';
  if (isPasswordField(f)) return 'passwordHash';
  if (/^(fullName|hoTen|hoVaTen)$/i.test(f.name)) return 'fullName';
  if (f.type === 'enum' && /^(role|vaiTro|quyen)$/i.test(f.name)) return 'role';
  return undefined;
}

/** Ghép alias trường đăng nhập cho thực thể tài khoản, mỗi alias tối đa một trường và nhường tên trùng sẵn có. */
function aliasMapFor(e: DomainEntity): Map<DomainField, string> {
  const map = new Map<DomainField, string>();
  if (!isUserEntity(e)) return map;
  const claimed = new Set<string>();
  for (const f of e.fields) {
    const alias = authAlias(f);
    if (alias && !claimed.has(alias) && !e.fields.some((x) => x !== f && x.name === alias)) {
      claimed.add(alias);
      map.set(f, alias);
    }
  }
  return map;
}

/** Tên trường của khung cho một trường của Mô hình nghiệp vụ. */
const fieldNameOf = (f: DomainField, alias: string | undefined, key: string | undefined) => alias ?? (key ? f.name : refName(f));

/** Khóa ngoại theo mã như SRS: trường ref trùng tên một trường duy nhất của entity đích (maDon → Order.maDon). */
function refKey(f: DomainField, target: DomainEntity | undefined): DomainField | undefined {
  if (f.type !== 'ref' || !target) return undefined;
  return target.fields.find((x) => x.name === f.name && x.unique && x.type === 'text');
}

/**
 * Thiết kế dữ liệu của khung lấy đúng Mô hình nghiệp vụ (spec/domain.json) làm nguồn: mỗi ENT- thành một entity,
 * mỗi trường giữ tên, kiểu, ràng buộc; enum lấy từ rule hoặc vòng đời ST-. Không dùng AI, không thêm entity nghiệp vụ.
 * Chỉ thêm phần bắt buộc để đăng nhập (entity User và các trường email, passwordHash, fullName, role) khi còn thiếu.
 */
export function domainToData(domain: DomainModel): { data: Data; lifecycles: Lifecycle[] } {
  const enums: Data['enums'] = [];
  const lifecycles: Lifecycle[] = [];
  const nameOf = new Map(domain.entities.map((e) => [e.code, entityName(e.code)]));
  const accountRoles = domain.roles.filter((r) => r.kind !== 'guest');
  const roles = accountRoles.length ? accountRoles : [{ code: 'ROLE-ADMIN', name: 'Quản trị viên', kind: 'admin' as const, description: '' }];
  enums.push({ name: 'Role', values: roles.map((r) => roleId(r.code)), labels: Object.fromEntries(roles.map((r) => [roleId(r.code), r.name])) });

  const userCode = domain.entities.find(isUserEntity)?.code;
  const source: DomainEntity[] = userCode ? domain.entities : [{ code: 'ENT-USER', name: 'Người dùng', module: 'auth', description: 'Tài khoản đăng nhập', fields: [] as DomainField[] }, ...domain.entities];
  if (!userCode) nameOf.set('ENT-USER', 'User');

  const byCode = new Map(source.map((e) => [e.code, e]));
  const tables = new Set<string>();
  const entities = source.map((e) => {
    const name = nameOf.get(e.code)!;
    const isUser = e.code === (userCode ?? 'ENT-USER');
    const fromLabel = tableFromLabel(e.name);
    const table = fromLabel && !tables.has(fromLabel) ? fromLabel : tableOf(name);
    tables.add(table);
    const aliases = aliasMapFor(e);
    const fields: EntityField[] = [{ name: 'id', type: 'id', nullable: false, unique: false, index: false }];
    for (const f of e.fields) {
      const targetCode = f.type === 'ref' ? (f.rule.match(/ENT-[A-Z][A-Z0-9_]*/)?.[0] ?? userCode ?? 'ENT-USER') : '';
      const key = refKey(f, byCode.get(targetCode));
      const fname = fieldNameOf(f, aliases.get(f), key?.name);
      const column = columnOf(f.name);
      const base = {
        name: fname,
        nullable: !f.required,
        unique: f.unique,
        index: false,
        ...(f.rule ? { note: f.rule } : {}),
        ...(column !== fname ? { column } : {}),
      };
      if (isUser && fname === 'email') fields.push({ ...base, type: 'string', unique: true, max: maxLength(f.rule) ?? 254 });
      else if (isUser && fname === 'passwordHash') fields.push({ ...base, type: 'string', max: Math.max(maxLength(f.rule) ?? 100, 60) });
      else if (isUser && fname === 'role') fields.push({ ...base, type: 'enum', enum: 'Role' });
      else if (f.type === 'text') fields.push({ ...base, type: 'string', max: maxLength(f.rule) ?? DEFAULT_TEXT_MAX });
      else if (f.type === 'longtext') fields.push({ ...base, type: 'text' });
      else if (f.type === 'ref') {
        const target = nameOf.get(targetCode) ?? nameOf.get(userCode ?? 'ENT-USER')!;
        fields.push({ ...base, type: 'ref', index: true, ref: { entity: target, onDelete: f.required ? 'restrict' : 'setNull', ...(key ? { key: key.name } : {}) } });
      } else if (f.type === 'enum') {
        const enumName = `${name}${pascal(f.name)}`;
        const st = domain.states.find((s) => s.entity === e.code && (domain.states.filter((x) => x.entity === e.code).length === 1 || /status|state/i.test(f.name)));
        const labels = st ? st.states : enumLabels(f.rule);
        const values = labels.map(enumValue);
        enums.push({ name: enumName, values, labels: Object.fromEntries(labels.map((l, i) => [values[i]!, l]).filter(([v, l]) => v !== l)) });
        // Mặc định: trạng thái đầu của vòng đời, hoặc giá trị rule ghi "mặc định …"; đề không nêu thì không tự đặt.
        const named = defaultLabel(f.rule);
        const def = st ? values[0] : named !== undefined ? values[labels.indexOf(named)] : undefined;
        fields.push({ ...base, type: 'enum', enum: enumName, ...(def ? { default: def } : {}) });
        if (st) {
          lifecycles.push({
            code: st.code,
            entity: name,
            field: f.name,
            enum: enumName,
            module: e.module,
            transitions: st.transitions.map((t) => ({ from: enumValue(t.from), to: enumValue(t.to), by: roleId(t.by), requirement: t.requirement })),
          });
        }
      } else fields.push({ ...base, type: f.type });
    }
    if (isUser) {
      const has = (re: RegExp) => fields.some((f) => re.test(f.name));
      const note = 'Khung cần để đăng nhập';
      if (!has(/^email$/)) fields.splice(1, 0, { name: 'email', type: 'string', max: 254, nullable: false, unique: true, index: false, note });
      if (!has(/^passwordHash$/)) fields.push({ name: 'passwordHash', type: 'string', max: 100, nullable: false, unique: false, index: false, note: 'Chuỗi băm bcrypt (BCRYPT_ROUNDS), không lưu mật khẩu gốc', column: 'password_hash' });
      if (!has(/^(fullName|name)$/)) fields.push({ name: 'fullName', type: 'string', max: 100, nullable: false, unique: false, index: false, note, column: 'full_name' });
      if (!has(/^role$/)) fields.push({ name: 'role', type: 'enum', enum: 'Role', nullable: false, unique: false, index: false, note });
    }
    return { name, table, ...(e.description ? { description: e.description } : {}), timestamps: true, fields, uniques: [] };
  });

  // Mỗi vai trò có tài khoản một tài khoản dùng thử; vai trò khách hàng đầu tiên có thêm tài khoản thứ hai (test quyền sở hữu).
  const firstCustomer = roles.find((r) => r.kind === 'customer') ?? roles.find((r) => r.kind !== 'admin') ?? roles[0]!;
  const accounts: Account[] = roles.flatMap((r) => {
    const local = roleId(r.code).toLowerCase().replace(/_/g, '-');
    const one = { email: `${local}@example.com`, password: DEMO_PASSWORD, fullName: r.name, role: roleId(r.code) };
    return r === firstCustomer ? [one, { ...one, email: `${local}2@example.com`, fullName: `${r.name} 2` }] : [one];
  });
  const data: Data = {
    enums,
    entities,
    seed: {
      accounts,
      records: [],
      rules: ['Mật khẩu trong seedAccounts là mật khẩu gốc để đăng nhập thử; seed.ts băm bằng bcrypt (BCRYPT_ROUNDS) trước khi lưu', 'Mỗi vai trò có tài khoản dùng thử (SRS mục 2.4)'],
    },
  };
  return { data, lifecycles };
}

/**
 * Cổng kiểm khớp thiết kế dữ liệu với Mô hình nghiệp vụ: không thiếu, không thừa entity hay trường.
 * Phần được thêm cho đăng nhập (User, email, passwordHash, fullName, role) và khóa chính id không tính là thừa.
 */
export function dataMatchesDomain(domain: DomainModel, data: Pick<Data, 'entities'>): string[] {
  const issues: string[] = [];
  const byName = new Map(data.entities.map((e) => [e.name, e]));
  const byCode = new Map(domain.entities.map((e) => [e.code, e]));
  const known = new Set<string>();
  for (const e of domain.entities) {
    const name = entityName(e.code);
    known.add(name);
    const mine = byName.get(name);
    if (!mine) {
      issues.push(`${e.code} (${name}) có trong Mô hình nghiệp vụ nhưng thiếu trong thiết kế dữ liệu`);
      continue;
    }
    const aliases = aliasMapFor(e);
    const nameIn = (f: DomainField) => fieldNameOf(f, aliases.get(f), refKey(f, byCode.get(f.rule.match(/ENT-[A-Z][A-Z0-9_]*/)?.[0] ?? ''))?.name);
    const expected = new Set(e.fields.map(nameIn));
    for (const f of e.fields) if (!mine.fields.some((x) => x.name === nameIn(f))) issues.push(`${name}.${nameIn(f)} có trong ${e.code} nhưng thiếu trong thiết kế dữ liệu`);
    const allowed = isUserEntity(e) ? new Set<string>(AUTH_FIELDS) : new Set<string>();
    for (const f of mine.fields) if (f.type !== 'id' && !expected.has(f.name) && !allowed.has(f.name)) issues.push(`${name}.${f.name} không có trong Mô hình nghiệp vụ (${e.code})`);
  }
  const userAdded = !domain.entities.some(isUserEntity);
  for (const e of data.entities) if (!known.has(e.name) && !(userAdded && e.name === 'User')) issues.push(`${e.name} không có trong Mô hình nghiệp vụ`);
  return issues;
}

/** Tài khoản bộ test dùng (admin, customer, customer2, staff) chọn từ seed theo loại vai trò, không để AI đoán. */
export function actorsFrom(accounts: Account[], roles: DomainModel['roles']) {
  const kindOf = new Map(roles.map((r) => [roleId(r.code), r.kind]));
  const pick = (a?: Account) => (a ? { email: a.email, password: a.password } : undefined);
  const ofKind = (k: string) => accounts.filter((a) => kindOf.get(a.role) === k);
  const customers = ofKind('customer').length ? ofKind('customer') : accounts.filter((a) => kindOf.get(a.role) !== 'admin');
  const customer = customers[0] ?? accounts[0]!;
  const customer2 = customers.find((a) => a !== customer && a.role === customer.role) ?? customer;
  const staff = ofKind('staff')[0];
  return {
    admin: pick(ofKind('admin')[0] ?? accounts[0])!,
    customer: pick(customer)!,
    customer2: pick(customer2)!,
    ...(staff ? { staff: pick(staff)! } : {}),
  };
}
