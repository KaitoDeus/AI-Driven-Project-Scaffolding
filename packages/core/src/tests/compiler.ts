import type { AcceptanceTest, Blueprint, TestStep } from '@aipso/blueprint';
import type { ComposedPack } from '../packs';
import { sha256, stableJson } from '../util';
import { CTX_TS, DB_TS, GLOBAL_SETUP_TS, LOCK_TS } from './runtime';

const DIR: Record<AcceptanceTest['level'], { dir: string; suffix: string }> = {
  api: { dir: 'api', suffix: 'api' },
  e2e: { dir: 'e2e', suffix: 'e2e' },
  security: { dir: 'security', suffix: 'sec' },
};

const lit = (v: unknown) => JSON.stringify(v);

function compileStep(step: TestStep): string {
  if (step.do === 'request') {
    const call: Record<string, unknown> = { as: step.as, method: step.method, path: step.path };
    if (step.body !== undefined) call.body = step.body;
    if (Object.keys(step.headers).length) call.headers = step.headers;
    if (step.expect) {
      const e: Record<string, unknown> = { status: step.expect.status };
      for (const [k, v] of Object.entries(step.expect)) {
        if (k === 'status' || v === undefined) continue;
        if (Array.isArray(v) && v.length === 0) continue;
        if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
        e[k] = v;
      }
      call.expect = e;
    }
    if (Object.keys(step.save).length) call.save = step.save;
    return `await ctx.api(${lit(call)});`;
  }
  switch (step.do) {
    case 'login': return `await ctx.login(${lit(step.as)});`;
    case 'goto': return `await ctx.goto(${lit(step.path)});`;
    case 'fill': return `await ctx.fill(${lit(step.testid)}, ${lit(step.value)});`;
    case 'click': return step.nth !== undefined ? `await ctx.click(${lit(step.testid)}, ${step.nth});` : `await ctx.click(${lit(step.testid)});`;
    case 'select': return `await ctx.select(${lit(step.testid)}, ${lit(step.value)});`;
    case 'press': return `await ctx.press(${lit(step.testid)}, ${lit(step.key)});`;
    case 'expectText': return step.nth !== undefined ? `await ctx.expectText(${lit(step.testid)}, ${lit(step.text)}, ${step.nth});` : `await ctx.expectText(${lit(step.testid)}, ${lit(step.text)});`;
    case 'expectContains': return `await ctx.expectContains(${lit(step.testid)}, ${lit(step.text)});`;
    case 'expectEveryContains': return `await ctx.expectEveryContains(${lit(step.testid)}, ${lit(step.text)});`;
    case 'expectCount': return `await ctx.expectCount(${lit(step.testid)}, ${step.count});`;
    case 'expectVisible': return `await ctx.expectVisible(${lit(step.testid)});`;
    case 'expectHidden': return `await ctx.expectHidden(${lit(step.testid)});`;
    case 'expectDisabled': return `await ctx.expectDisabled(${lit(step.testid)});`;
    case 'expectUrl': return `await ctx.expectUrl(${lit(step.path)});`;
    default: {
      const never: never = step;
      throw new Error(`Bước test không hỗ trợ: ${JSON.stringify(never)}`);
    }
  }
}

function compileTest(t: AcceptanceTest): string {
  const usesPage = t.steps.some((s) => s.do !== 'request');
  const fixtures = usesPage ? '{ page, request }' : '{ request }';
  const ctor = usesPage ? 'new Ctx(request, page)' : 'new Ctx(request)';
  const lines = t.steps.map((s) => `  ${compileStep(s)}`);
  return [
    `// Khi: ${t.when}`,
    `// Kỳ vọng: ${t.then}`,
    `test(${lit(`${t.id} ${t.title}`)}, { tag: [${lit(`@${t.scope}`)}, ${lit(`@${t.level}`)}, ${lit(`@${t.polarity}`)}] }, async (${fixtures}) => {`,
    `  const ctx = ${ctor};`,
    ...lines,
    '});',
  ].join('\n');
}

export interface CompiledTests {
  files: Map<string, string>;
  specFiles: string[];
}

/** Test Compiler (template, không dùng LLM): TESTING DSL → Playwright spec + helper + .lock. */
export function compileTests(bp: Blueprint, pack: ComposedPack): CompiledTests {
  const files = new Map<string, string>();

  files.set('acceptance/helpers/config.ts', [
    '// Do AIPSO sinh từ blueprint.json – KHÔNG SỬA',
    `export const FE = ${lit(pack.urls.frontend)};`,
    `export const API = ${lit(bp.api.baseUrl)};`,
    `export const AUTH = ${JSON.stringify({ loginEndpoint: bp.auth.loginEndpoint, registerEndpoint: bp.auth.registerEndpoint, tokenField: bp.auth.tokenField, loginRoute: bp.auth.loginRoute, loginTestids: bp.auth.loginTestids, registerBody: bp.auth.registerBody }, null, 2)} as const;`,
    `export const ACTORS = ${JSON.stringify(bp.auth.actors, null, 2)} as const;`,
    '',
  ].join('\n'));
  files.set('acceptance/helpers/ctx.ts', CTX_TS);
  files.set('acceptance/helpers/db.ts', DB_TS);
  files.set('acceptance/helpers/lock.ts', LOCK_TS);
  files.set('acceptance/global-setup.ts', GLOBAL_SETUP_TS);

  const groups = new Map<string, AcceptanceTest[]>();
  for (const t of bp.tests) {
    const { dir, suffix } = DIR[t.level];
    const key = `acceptance/${dir}/${t.scope.toLowerCase()}.${suffix}.spec.ts`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const specFiles = [...groups.keys()].sort();
  for (const path of specFiles) {
    const tests = groups.get(path)!.sort((a, b) => a.id.localeCompare(b.id));
    files.set(path, [
      '// Do AIPSO sinh từ docs/TESTING.md – KHÔNG SỬA (checksum trong acceptance/.lock)',
      "import { test } from '@playwright/test';",
      "import { Ctx } from '../helpers/ctx';",
      "import { resetDb } from '../helpers/db';",
      '',
      "test.describe.configure({ mode: 'serial' });",
      'test.beforeAll(() => resetDb());',
      '',
      tests.map(compileTest).join('\n\n'),
      '',
    ].join('\n'));
  }

  const apiHealth = `${pack.urls.api}/health`;
  files.set('playwright.config.ts', [
    '// Do AIPSO sinh – KHÔNG SỬA (checksum trong acceptance/.lock)',
    "import { defineConfig } from '@playwright/test';",
    '',
    'export default defineConfig({',
    "  testDir: './acceptance',",
    "  testMatch: '**/*.spec.ts',",
    '  fullyParallel: false,',
    '  workers: 1,',
    '  retries: process.env.BENCHMARK ? 1 : 0,',
    '  timeout: 30_000,',
    "  reporter: [['list'], ['json', { outputFile: 'acceptance-report/results.json' }], ['html', { outputFolder: 'acceptance-report/html', open: 'never' }]],",
    "  globalSetup: './acceptance/global-setup.ts',",
    '  use: {',
    `    baseURL: ${lit(pack.urls.frontend)},`,
    "    locale: 'vi-VN',",
    "    timezoneId: 'Asia/Ho_Chi_Minh',",
    "    trace: 'retain-on-failure',",
    "    screenshot: 'only-on-failure',",
    '  },',
    '  webServer: [',
    `    { command: 'npm run dev:be', url: ${lit(apiHealth)}, reuseExistingServer: true, timeout: 180_000 },`,
    `    { command: 'npm run dev:fe', url: ${lit(pack.urls.frontend)}, reuseExistingServer: true, timeout: 180_000 },`,
    '  ],',
    '});',
    '',
  ].join('\n'));

  files.set('acceptance/README.md', [
    '# acceptance/ – Bộ test nghiệm thu (DO AIPSO SINH – KHÔNG SỬA)',
    '',
    '> Đặc tả: `docs/TESTING.md`. Coding Agent chỉ được **chạy** các test này.',
    '',
    '- `helpers/ctx.ts`: thực thi bước test (gọi API, thao tác giao diện theo `data-testid`).',
    '- `helpers/config.ts`: URL, tài khoản, contract đăng nhập – sinh từ `blueprint.json`.',
    '- `global-setup.ts`: kiểm checksum `.lock` (sai → `TAMPERED`) rồi `npm run db:reseed`.',
    `- Spec: ${specFiles.map((f) => `\`${f.replace('acceptance/', '')}\``).join(', ')}.`,
    '- Mỗi test có tag `@R..`/`@SEC`, `@api|@e2e|@security`, `@happy|@negative`.',
    '- Báo cáo: `acceptance-report/results.json` (AIPSO chấm điểm) + `acceptance-report/html`.',
    '',
  ].join('\n'));

  return { files, specFiles };
}

/** Phải gọi SAU khi mọi file đã chuẩn hóa (normalizeText) để checksum khớp với file ghi ra đĩa. */
export function computeLock(all: Map<string, string>): string {
  const lockFiles: Record<string, string> = {};
  const keys = [...all.keys()].filter((p) => (p.startsWith('acceptance/') && p !== 'acceptance/.lock' && p !== 'acceptance/README.md') || p === 'playwright.config.ts').sort();
  for (const p of keys) lockFiles[p] = sha256(all.get(p)!);
  return stableJson({ algorithm: 'sha256', files: lockFiles });
}
