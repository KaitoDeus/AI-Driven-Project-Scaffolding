import { describe, expect, it } from 'vitest';
import { appendDecisions, parseBuildVerdict, tickTasks, zoneViolations } from './zones';

const ZONE = ['backend/src/modules/orders/**', 'frontend/src/features/orders/OrdersPage.tsx', 'frontend/src/features/_orders/**'];

describe('vùng sở hữu của Build Agent', () => {
  it('module: chỉ file trong vùng; file ngoài vùng là vi phạm', () => {
    expect(zoneViolations(['backend/src/modules/orders/a.ts', 'frontend/src/features/_orders/x/y.tsx', 'frontend/src/features/orders/OrdersPage.tsx', 'frontend/src/router.tsx'], ZONE)).toEqual(['frontend/src/router.tsx']);
    expect(zoneViolations(['frontend/src/features/orders/OrdersDetailPage.tsx'], ZONE)).toEqual(['frontend/src/features/orders/OrdersDetailPage.tsx']);
  });

  it('file cấm luôn vi phạm, kể cả phần không giới hạn thư mục', () => {
    for (const p of ['docs/API.md', 'docs/TASKS.md', 'DECISIONS.md', 'acceptance/e2e/a.spec.ts', 'CONSTITUTION.md', 'PROMPT.md', 'backend/prisma/schema.prisma', '.aipso/x.json', 'playwright.config.ts']) {
      expect(zoneViolations([p], []), p).toEqual([p]);
    }
    expect(zoneViolations(['backend/src/common/x.ts', 'backend/prisma/migrations/1_init/migration.sql'], [])).toEqual([]);
  });

  it('docs/HDSD.md chỉ được ở tích hợp; PROCESS.md, HISTORY.md chỉ khi allowNotes', () => {
    expect(zoneViolations(['docs/HDSD.md'], [])).toEqual(['docs/HDSD.md']);
    expect(zoneViolations(['docs/HDSD.md', 'PROCESS.md', 'HISTORY.md'], [], { allowHdsd: true, allowNotes: true })).toEqual([]);
    expect(zoneViolations(['PROCESS.md'], [])).toEqual(['PROCESS.md']);
  });

  it('ảnh bằng chứng browser-check: mọi task được thêm ảnh vào docs/evidence/, file khác hay thư mục con thì không', () => {
    expect(zoneViolations(['docs/evidence/menu-1-mo-trang.png', 'docs/evidence/don-2.JPG'], ZONE)).toEqual([]);
    expect(zoneViolations(['docs/evidence/ghi-chu.md', 'docs/evidence/a/b.png'], ZONE)).toEqual(['docs/evidence/ghi-chu.md', 'docs/evidence/a/b.png']);
  });

  it('tickTasks chỉ đổi đúng task, chạy lại vẫn như nhau', () => {
    const md = '- [ ] **T04 – Module a**\n- [ ] **T05 – Module b**\n- [ ] **T50 – x**\n';
    const once = tickTasks(md, ['T05']);
    expect(once).toBe('- [ ] **T04 – Module a**\n- [x] **T05 – Module b**\n- [ ] **T50 – x**\n');
    expect(tickTasks(once, ['T05'])).toBe(once);
  });

  it('appendDecisions thêm dòng vào bảng Giả định, đánh số tiếp theo', () => {
    const md = '# D\n\n## Giả định\n| ID | Task | Vấn đề | Quyết định | Căn cứ |\n|---|---|---|---|---|\n| D001 | T05 | a | b | c |\n\n## Vướng mắc\n| x |\n';
    const out = appendDecisions(md, 'T07', ['Sắp xếp mặc định | Mới nhất trước | Best practice', 'chỉ một câu']);
    expect(out).toContain('| D001 | T05 | a | b | c |\n| D002 | T07 | Sắp xếp mặc định | Mới nhất trước | Best practice |\n| D003 | T07 | chỉ một câu |  |  |\n\n## Vướng mắc');
    expect(appendDecisions(md, 'T07', [])).toBe(md);
  });

  it('parseBuildVerdict đọc dòng JSON cuối; không có thì coi như chưa xong', () => {
    const v = parseBuildVerdict('xong\n{"done":true,"assumptions":["a | b | c"],"needShared":[{"path":"backend/src/common/x.ts","why":"thêm hàm"}]}');
    expect(v).toEqual({ done: true, assumptions: ['a | b | c'], needShared: [{ path: 'backend/src/common/x.ts', why: 'thêm hàm' }] });
    expect(parseBuildVerdict('không có json')).toEqual({ done: false, assumptions: [], needShared: [] });
  });
});

describe('I7: cấu hình của cổng G4 là file cấm ở mọi phần build', () => {
  it('eslint, tsconfig, forbidden-patterns, .claude, rules không được sửa kể cả ở nền tảng/tích hợp', () => {
    const gates = ['frontend/eslint.config.js', 'backend/eslint.config.mjs', 'eslint.config.js', 'scripts/forbidden.mjs', 'forbidden-patterns.json', 'tsconfig.json', 'backend/tsconfig.build.json', 'frontend/tsconfig.app.json', '.claude/settings.json', 'rules/backend.md'];
    expect(zoneViolations(gates, [], { allowHdsd: true, allowNotes: true })).toEqual(gates);
  });
});
