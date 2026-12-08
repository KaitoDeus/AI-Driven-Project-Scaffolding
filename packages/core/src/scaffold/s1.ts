import type { Blueprint, Entity, EntityField, Lifecycle, Module, Page } from '@aipso/blueprint';
import type { ComposedPack } from '../packs';
import { themeTokens } from '../render/design';
import { envOf, lifecycleFile } from '../render/docs';
import { stableJson } from '../util';

/**
 * Code khung tất định cho S1 (React · NestJS · Prisma · PostgreSQL).
 * AIPSO sinh sẵn phần "cơ khí" (cấu hình, package.json đúng phiên bản, schema.prisma từ entity,
 * dữ liệu seed, khung router + trang rỗng) để Coding Agent bắt đầu thẳng vào nghiệp vụ.
 */

const FE_RUNTIME = ['react', 'react-dom', 'react-router', '@tanstack/react-query', 'axios', 'react-hook-form', 'zod', '@hookform/resolvers'];
const BE_RUNTIME = [
  '@nestjs/common', '@nestjs/core', '@nestjs/platform-express', '@nestjs/jwt', 'class-validator', 'class-transformer',
  'bcryptjs', 'reflect-metadata', 'rxjs', '@prisma/client', '@prisma/adapter-pg', 'pg', 'dotenv',
];
const BE_DEV = ['@nestjs/cli', '@nestjs/testing', 'typescript', 'jest', 'ts-jest', '@types/jest', '@types/node', 'prisma', 'tsx', 'eslint', '@eslint/js', 'typescript-eslint', 'globals'];

function pick(all: Record<string, string>, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of names) {
    if (!all[n]) throw new Error(`Stack pack thiếu phiên bản "${n}"`);
    out[n] = all[n]!;
  }
  return out;
}

/* ------------------------------------------------------------------ tên */
const pascal = (s: string) => s.split(/[^a-zA-Z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
const lowerFirst = (s: string) => s[0]!.toLowerCase() + s.slice(1);
function plural(word: string): string {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/** Tên component trang từ route: "/" → HomePage, "/products/:code" → ProductsDetailPage, "*" → NotFoundPage. */
export function pageComponent(route: string): string {
  if (route === '*') return 'NotFoundPage';
  if (route === '/') return 'HomePage';
  const segs = route.split('/').filter(Boolean);
  const base = segs.filter((s) => !s.startsWith(':')).map(pascal).join('');
  return `${base}${segs[segs.length - 1]!.startsWith(':') ? 'Detail' : ''}Page`;
}

/* ------------------------------------------------------------------ Prisma */
function scalar(f: EntityField): string {
  switch (f.type) {
    case 'id': case 'int': case 'money': case 'ref': return 'Int';
    case 'string': case 'text': return 'String';
    case 'bool': return 'Boolean';
    case 'datetime': return 'DateTime';
    case 'enum': return f.enum!;
  }
}

function defaultAttr(f: EntityField): string {
  if (f.default === undefined) return '';
  if (f.type === 'enum') return ` @default(${String(f.default)})`;
  if (typeof f.default === 'string') return ` @default(${JSON.stringify(f.default)})`;
  return ` @default(${String(f.default)})`;
}

const ON_DELETE = { cascade: 'Cascade', restrict: 'Restrict', setNull: 'SetNull' } as const;

export function renderPrismaSchema(bp: Blueprint): string {
  const out: string[] = [
    '// DO AIPSO SINH từ docs/DATABASE.md. Được sửa khi cần (thêm @@index, quan hệ) nhưng KHÔNG đổi tên model/field.',
    'generator client {',
    '  provider     = "prisma-client"',
    '  output       = "../src/generated/prisma"',
    '  moduleFormat = "cjs"',
    '}',
    '',
    'datasource db {',
    '  provider = "postgresql"',
    '}',
  ];

  for (const e of bp.enums) out.push('', `enum ${e.name} {`, ...e.values.map((v) => `  ${v}`), '}');

  // Quan hệ ngược (bắt buộc ở Prisma) – đặt tên quan hệ khi 1 entity có >1 ref tới cùng đích
  const back = new Map<string, string[]>();
  const relName = (e: Entity, f: EntityField): string | undefined => {
    const same = e.fields.filter((x) => x.type === 'ref' && x.ref!.entity === f.ref!.entity);
    return same.length > 1 ? `${e.name}_${f.name}` : undefined;
  };
  for (const e of bp.entities) {
    for (const f of e.fields.filter((x) => x.type === 'ref')) {
      const name = relName(e, f);
      const field = name ? `${plural(lowerFirst(e.name))}${pascal(f.name.replace(/Id$/, ''))}` : plural(lowerFirst(e.name));
      const list = back.get(f.ref!.entity) ?? [];
      list.push(`  ${field} ${e.name}[]${name ? ` @relation("${name}")` : ''}`);
      back.set(f.ref!.entity, list);
    }
  }

  const byName = new Map(bp.entities.map((e) => [e.name, e]));
  for (const e of bp.entities) {
    out.push('', `model ${e.name} {`);
    for (const f of e.fields) {
      if (f.type === 'id') { out.push(`  ${f.name} Int @id @default(autoincrement())`); continue; }
      const opt = f.nullable ? '?' : '';
      // Khóa ngoại theo mã (ref.key): cùng kiểu, cùng độ dài với trường mã của entity đích.
      const key = f.type === 'ref' && f.ref!.key ? byName.get(f.ref!.entity)?.fields.find((x) => x.name === f.ref!.key) : undefined;
      let attrs = '';
      if (f.unique) attrs += ' @unique';
      attrs += defaultAttr(f);
      const max = key ? key.max : f.type === 'string' ? f.max : undefined;
      if (max) attrs += ` @db.VarChar(${max})`;
      if (f.type === 'text') attrs += ' @db.Text';
      if (f.column) attrs += ` @map("${f.column}")`;
      const notes = [f.pattern ? `dạng ${f.pattern}` : '', f.min !== undefined ? `≥ ${f.min}` : '', f.note ?? ''].filter(Boolean).join('; ');
      out.push(`  ${f.name} ${key ? 'String' : scalar(f)}${opt}${attrs}${notes ? ` // ${notes}` : ''}`);
      if (f.type === 'ref') {
        const name = relName(e, f);
        const rel = key ? lowerFirst(f.ref!.entity) : f.name.replace(/Id$/, '');
        out.push(`  ${rel} ${f.ref!.entity}${opt} @relation(${name ? `"${name}", ` : ''}fields: [${f.name}], references: [${key ? key.name : 'id'}], onDelete: ${ON_DELETE[f.ref!.onDelete]})`);
      }
    }
    // Bảng đặt cột theo kiểu của đề (snake_case) thì cột thời gian cũng vậy.
    const snake = e.fields.some((f) => f.column);
    if (e.timestamps) out.push(`  createdAt DateTime @default(now())${snake ? ' @map("created_at")' : ''}`, `  updatedAt DateTime @updatedAt${snake ? ' @map("updated_at")' : ''}`);
    out.push(...(back.get(e.name) ?? []));
    for (const u of e.uniques) out.push(`  @@unique([${u.join(', ')}])`);
    for (const f of e.fields.filter((x) => x.index && !x.unique)) out.push(`  @@index([${f.name}])`);
    out.push(`  @@map("${e.table}")`, '}');
  }
  return out.join('\n');
}

export function renderSeedData(bp: Blueprint): string {
  return [
    '// DO AIPSO SINH từ docs/DATABASE.md#seed – KHÔNG SỬA. seed.ts / reseed.ts đọc dữ liệu từ đây.',
    '// Khóa tham chiếu dạng `user` (email) và `productCode` (mã) phải được đổi sang id khi insert.',
    ...bp.seed.rules.map((r) => `// - ${r}`),
    '',
    `export const seedAccounts = ${JSON.stringify(bp.seed.accounts, null, 2)} as const;`,
    '',
    `export const seedRecords: Array<{ entity: string; rows: Array<Record<string, unknown>> }> = ${JSON.stringify(bp.seed.records, null, 2)};`,
  ].join('\n');
}

/* ------------------------------------------------------------------ frontend */
function renderRouter(bp: Blueprint): string {
  const pages = [...bp.pages].sort((a, b) => (a.route === '*' ? 1 : b.route === '*' ? -1 : 0));
  const imports = pages.map((p) => `const ${pageComponent(p.route)} = lazy(() => import('./features/${p.group}/${pageComponent(p.route)}'));`);
  const route = (p: Page) => `  { path: ${JSON.stringify(p.route)}, element: <Guard auth="${p.auth}" layout="${p.layout}"><${pageComponent(p.route)} /></Guard> },`;
  return [
    "// Khung router DO AIPSO SINH: đủ route theo docs/FRONTEND.md, mỗi trang lazy() để tách bundle.",
    "// Agent được sửa file này (bọc layout, Suspense, errorElement) nhưng giữ nguyên danh sách route.",
    "import { lazy } from 'react';",
    "import { createBrowserRouter } from 'react-router';",
    "import { Guard } from './auth/Guard';",
    '',
    ...imports,
    '',
    'export const router = createBrowserRouter([',
    ...pages.map(route),
    ']);',
  ].join('\n');
}

function renderStubPage(p: Page): string {
  return [
    `// Trang "${p.name}" (${p.route}) – xem docs/FRONTEND.md#trang-${p.route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}`,
    `export default function ${pageComponent(p.route)}() {`,
    `  return <h1 className="text-xl font-semibold">${p.name}</h1>;`,
    '}',
  ].join('\n');
}

/** index.css: token theo DESIGN.md (preset, hoặc giao diện duyệt ở M11 khi bước build áp vào). */
export function renderIndexCss(bp: Blueprint): string {
  const preset = themeTokens(bp);
  return [
    '@import "tailwindcss";',
    '',
    '/* Token DO AIPSO SINH từ docs/DESIGN.md – dùng class bg-primary, text-muted, border-border… không viết mã màu trong component */',
    '@theme {',
    ...preset.colors.map(([name, value]) => `  ${name}: ${value};`),
    `  --font-sans: ${preset.font};`,
    `  --radius-control: ${preset.radius.control}px;`,
    `  --radius-card: ${preset.radius.card}px;`,
    `  --radius-modal: ${preset.radius.modal}px;`,
    '}',
    '',
    'html, body { background: var(--color-bg); color: var(--color-text); }',
  ].join('\n');
}

/* ------------------------------------------------------------------ backend theo module (SRS mục 2.4) */
const moduleClass = (id: string) => `${pascal(id)}Module`;

function renderModule(bp: Blueprint, m: Module): string {
  const lcs = bp.lifecycles.filter((l) => l.module === m.id);
  return [
    "import { Module } from '@nestjs/common';",
    '',
    '/**',
    ` * Module "${m.name}" – ${m.responsibility}`,
    ` * Requirement: ${m.requirements.join(', ') || '—'} · Entity: ${m.entities.join(', ') || '—'} · Phụ thuộc: ${m.dependsOn.join(', ') || '—'}`,
    ...lcs.map((l) => ` * Vòng đời ${l.code}: ${lifecycleFile(l).replace(`backend/src/modules/${m.id}/`, './')}`),
    ...bp.roadmap.filter((r) => r.modules?.length === 1 && r.modules[0] === m.id).map((r) => ` * Chừa chỗ cho lộ trình: ${r.name} (giai đoạn sau, chưa làm – docs/ARCHITECTURE.md mục 7)`),
    ' * Controller, service, DTO của module đặt trong thư mục này (docs/ARCHITECTURE.md mục 2). DO AIPSO SINH.',
    ' */',
    '@Module({})',
    `export class ${moduleClass(m.id)} {}`,
  ].join('\n');
}

function renderAppModule(bp: Blueprint): string {
  return [
    "import { Module } from '@nestjs/common';",
    "import { HealthController } from './health/health.controller';",
    "import { HealthService } from './health/health.service';",
    "import { PrismaModule } from './prisma/prisma.module';",
    ...bp.modules.map((m) => `import { ${moduleClass(m.id)} } from './modules/${m.id}/${m.id}.module';`),
    '',
    '// Module nghiệp vụ đã đăng ký sẵn theo docs/ARCHITECTURE.md (mỗi module một thư mục src/modules/<module>/). DO AIPSO SINH.',
    '@Module({',
    `  imports: [PrismaModule, ${bp.modules.map((m) => moduleClass(m.id)).join(', ')}],`,
    '  controllers: [HealthController],',
    '  providers: [HealthService],',
    '})',
    'export class AppModule {}',
  ].join('\n');
}

/** Vòng đời trạng thái (ST-): bảng chuyển hợp lệ + hàm kiểm tra, service gọi trước khi đổi trạng thái. */
function renderLifecycle(l: Lifecycle): string {
  const name = `${l.entity}${pascal(l.field)}`;
  const list = `${lowerFirst(name)}Transitions`;
  const q = (s: string) => `'${s}'`;
  return [
    `import type { ${l.enum} } from '../../generated/prisma/client';`,
    '',
    `/** Vòng đời ${l.code} của ${l.entity}.${l.field}: chuyển trạng thái hợp lệ (docs/ARCHITECTURE.md mục 2). DO AIPSO SINH. */`,
    `export const ${list}: readonly { from: ${l.enum}; to: ${l.enum}; by: readonly string[]; requirement: string }[] = [`,
    ...l.transitions.map((t) => `  { from: ${q(t.from)}, to: ${q(t.to)}, by: [${t.by.split(',').map(q).join(', ')}], requirement: ${q(t.requirement)} },`),
    '];',
    '',
    `/** true khi vai trò \`role\` được chuyển ${l.entity}.${l.field} từ \`from\` sang \`to\`. Chuyển không hợp lệ: service trả 409. */`,
    `export function canTransition${name}(from: ${l.enum}, to: ${l.enum}, role: string): boolean {`,
    `  return ${list}.some((t) => t.from === from && t.to === to && t.by.includes(role));`,
    '}',
  ].join('\n');
}

/** Cấu hình chạy đọc một chỗ, mặc định lấy từ yêu cầu phi chức năng (FR-48). */
function renderAppConfig(bp: Blueprint, pack: ComposedPack): string {
  const c = bp.runtimeConfig;
  const env = envOf(bp, pack);
  const note = (key: string) => {
    const ids = bp.nfrTrace.filter((t) => t.setting.split(', ').includes(key)).map((t) => t.id);
    return ids.length ? ` // ${ids.join(', ')}` : '';
  };
  return [
    "import type { LogLevel } from '@nestjs/common';",
    "import type { RateLimitRule } from '../common/rate-limit.middleware';",
    '',
    '/**',
    ' * Cấu hình chạy của khung, ánh xạ từ yêu cầu phi chức năng có số đo (docs/ARCHITECTURE.md mục 6). DO AIPSO SINH.',
    ' * Đọc biến môi trường ở một chỗ; code nghiệp vụ dùng appConfig, không viết số cứng.',
    ' */',
    'const env = (key: string, fallback: string): string => process.env[key] ?? fallback;',
    '',
    'export const appConfig = {',
    `  jwtAccessTtl: env('JWT_ACCESS_TTL', '${c.jwtAccessTtl}'),${note('JWT_ACCESS_TTL')}`,
    `  jwtRefreshTtl: env('JWT_REFRESH_TTL', '${c.jwtRefreshTtl}'),${note('JWT_REFRESH_TTL')}`,
    `  pageSize: Number(env('PAGE_SIZE', '${c.pageSize}')),${note('PAGE_SIZE')}`,
    `  pageSizeMax: Number(env('PAGE_SIZE_MAX', '${c.pageSizeMax}')),${note('PAGE_SIZE_MAX')}`,
    `  bcryptRounds: Number(env('BCRYPT_ROUNDS', '${c.bcryptRounds}')),${note('BCRYPT_ROUNDS')}`,
    `  corsOrigins: env('CORS_ORIGIN', '${env.CORS_ORIGIN}').split(',').map((s) => s.trim()).filter(Boolean),${note('CORS_ORIGIN')}`,
    `  logLevel: env('LOG_LEVEL', '${c.logLevel}') as LogLevel,`,
    ...(c.rateLimits.length
      ? ['  rateLimits: [', ...c.rateLimits.map((r) => `    { path: '${r.path}', max: ${r.max}, windowSec: ${r.windowSec} },${r.nfr ? ` // ${r.nfr}` : ''}`), '  ] as RateLimitRule[],']
      : ['  rateLimits: [] as RateLimitRule[],']),
    '};',
    '',
    "const LEVELS: LogLevel[] = ['error', 'warn', 'log', 'debug'];",
    '/** Mức log và các mức nặng hơn (LOG_LEVEL=log → error, warn, log). */',
    'export function loggerLevels(level: LogLevel): LogLevel[] {',
    '  const i = LEVELS.indexOf(level);',
    '  return LEVELS.slice(0, i < 0 ? 3 : i + 1);',
    '}',
  ].join('\n');
}

/* ------------------------------------------------------------------ xuất */
export function renderScaffoldS1(bp: Blueprint, pack: ComposedPack): Map<string, string> {
  const files = new Map<string, string>();
  const fe = pack.versions.Frontend ?? {};
  const be = { ...(pack.versions.Backend ?? {}), ...(pack.versions.Database ?? {}) };

  files.set('frontend/package.json', stableJson({
    name: 'frontend', private: true, version: '0.1.0', type: 'module',
    scripts: {
      dev: `vite --port ${pack.ports.frontend} --strictPort`,
      build: 'tsc -p tsconfig.json --noEmit && vite build',
      typecheck: 'tsc -p tsconfig.json --noEmit',
      lint: 'eslint .',
      preview: `vite preview --port ${pack.ports.frontend} --strictPort`,
    },
    dependencies: pick(fe, FE_RUNTIME),
    devDependencies: pick(fe, Object.keys(fe).filter((k) => !FE_RUNTIME.includes(k))),
  }));

  files.set('backend/package.json', stableJson({
    name: 'backend', private: true, version: '0.1.0',
    scripts: {
      generate: 'prisma generate',
      build: 'prisma generate && nest build',
      dev: 'prisma generate && nest start --watch',
      start: 'node dist/main.js',
      typecheck: 'prisma generate && tsc -p tsconfig.json --noEmit',
      lint: 'eslint .',
      test: 'prisma generate && jest',
      'db:reset': 'prisma migrate reset --force && npm run db:reseed',
      'db:reseed': 'tsx prisma/reseed.ts',
    },
    dependencies: pick(be, BE_RUNTIME),
    devDependencies: pick(be, BE_DEV),
    jest: {
      rootDir: '.',
      testEnvironment: 'node',
      testRegex: '(src|test)/.*\\.spec\\.ts$',
      transform: { '^.+\\.ts$': 'ts-jest' },
      moduleFileExtensions: ['ts', 'js', 'json'],
      // Prisma Client 7 (generator prisma-client) import bằng đuôi .js; ts-jest cần bỏ đuôi để tìm file .ts.
      moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
    },
  }));

  files.set('backend/prisma/schema.prisma', renderPrismaSchema(bp));
  files.set('backend/prisma/seed-data.ts', renderSeedData(bp));
  files.set('frontend/src/router.tsx', renderRouter(bp));
  files.set('frontend/src/styles/index.css', renderIndexCss(bp));
  for (const p of bp.pages) files.set(`frontend/src/features/${p.group}/${pageComponent(p.route)}.tsx`, renderStubPage(p));
  files.set('backend/src/app.module.ts', renderAppModule(bp));
  for (const m of bp.modules) files.set(`backend/src/modules/${m.id}/${m.id}.module.ts`, renderModule(bp, m));
  for (const l of bp.lifecycles) files.set(lifecycleFile(l), renderLifecycle(l));
  files.set('backend/src/config/app-config.ts', renderAppConfig(bp, pack));
  return files;
}
