import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { STORE_PATHS, STORE_SCHEMA_VERSION, type ProjectFile } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AipsoStore } from '../store/aipso-store.js';
import { fsScaffoldWriter, loadTeamInput, MAX_ATTEMPTS_PER_TASK, safeRel } from './team-input.js';

let dir: string;
let store: AipsoStore;
const project: ProjectFile = {
  schemaVersion: STORE_SCHEMA_VERSION,
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Quán cà phê',
  description: 'Web đặt món cho quán cà phê nhỏ',
  aipsoVersion: '0.0.0',
  createdAt: '2026-12-04T00:00:00.000Z',
  steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' },
};
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI input '));
  store = new AipsoStore(dir);
  await store.init(project);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('loadTeamInput', () => {
  it('đọc đề tài, tài liệu (chuyển sang văn bản có vị trí, ghi input/sources/), cách chạy và ngân sách', async () => {
    await store.writeJson(STORE_PATHS.topic, { name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'docs', files: ['SRS.md', 'PRD.docx'] }, uiStyle: 'am-cung', autoUi: true });
    await mkdir(join(store.root, STORE_PATHS.docs), { recursive: true });
    await writeFile(join(store.root, STORE_PATHS.docs, 'SRS.md'), '# Đặt món\nKhách đặt món tại bàn.');
    await store.writeJson(STORE_PATHS.runOptions, { runMode: 'review', budgetTokens: 500000, budgetMinutes: 30, workers: 3, buildAfterScaffold: false });
    const r = await loadTeamInput(store, project);
    expect(r.input.docs.map((d) => [d.name, d.blocks.length, d.problem ?? ''])).toEqual([
      ['SRS.md', 2, ''],
      // Có trong danh sách nhưng thiếu file: báo người dùng, không làm hỏng lần chạy.
      ['PRD.docx', 0, 'PRD.docx: không đọc được tài liệu. Kiểm tra file có mở được không rồi đưa lại.'],
    ]);
    // Bản văn bản có vị trí (UC-20 hậu điều kiện).
    expect(await readFile(join(store.root, 'input', 'sources', 'SRS.md.md'), 'utf8')).toBe('# ⟦dòng 1⟧ Đặt món\n⟦dòng 2⟧ Khách đặt món tại bàn.');
    expect(r.input.runMode).toBe('review');
    expect(r.budget).toEqual({ maxTokens: 500000, maxMs: 30 * 60_000, maxAttemptsPerTask: MAX_ATTEMPTS_PER_TASK });
    expect(r.approvals).toEqual({});
    expect(r.input.answers).toBeNull();
    // Tên thư mục dự án: trùng tên dự án thì khung ghi thẳng vào đó (không lồng thư mục con).
    expect(r.input.dirName).toBe(basename(dir));
  });

  it('ngân sách để trống thì không giới hạn token và thời gian', async () => {
    await store.writeJson(STORE_PATHS.topic, { name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'knowledge', system: 'Bán hàng' }, uiStyle: 'am-cung', autoUi: true });
    await store.writeJson(STORE_PATHS.runOptions, { runMode: 'auto', budgetTokens: null, budgetMinutes: null, workers: 3, buildAfterScaffold: false });
    expect((await loadTeamInput(store, project)).budget).toEqual({ maxAttemptsPerTask: MAX_ATTEMPTS_PER_TASK });
  });

  it('M11: đọc hướng giao diện đã chọn và các yêu cầu sửa; chưa có thì null và rỗng', async () => {
    await store.writeJson(STORE_PATHS.topic, { name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê nhỏ', source: { kind: 'knowledge', system: 'Bán hàng' }, uiStyle: 'am-cung', autoUi: false });
    expect((await loadTeamInput(store, project)).input).toMatchObject({ uiChoice: null, uiRequests: [] });
    await store.writeJson(STORE_PATHS.uiChoice, { direction: 'achromatic-ledger' });
    await store.appendJsonl(STORE_PATHS.uiRequests, { text: 'Nút đặt to hơn', at: '2026-12-05T00:00:00.000Z' });
    await store.appendJsonl(STORE_PATHS.uiRequests, { text: 'Thêm ảnh món', at: '2026-12-05T00:01:00.000Z' });
    expect((await loadTeamInput(store, project)).input).toMatchObject({ uiChoice: 'achromatic-ledger', uiRequests: ['Nút đặt to hơn', 'Thêm ảnh món'] });
  });
});

describe('fsScaffoldWriter', () => {
  it('chặn đường dẫn ra ngoài dự án, vào .aipso/ và .git/', () => {
    expect(safeRel('../x.txt')).toBeNull();
    expect(safeRel('C:/Windows/x')).toBeNull();
    expect(safeRel('/etc/passwd')).toBeNull();
    expect(safeRel('.aipso/project.json')).toBeNull();
    expect(safeRel('.git/config')).toBeNull();
    expect(safeRel('backend/src/main.ts')).toBe('backend/src/main.ts');
  });

  it('không ghi đè file người dùng; file AIPSO ghi lần trước thì cập nhật', async () => {
    await writeFile(join(dir, 'README.md'), 'của tôi');
    const w = fsScaffoldWriter(dir, store);
    const first = await w.write(new Map([['README.md', 'khung'], ['PROMPT.md', 'v1'], ['../ngoai.txt', 'x']]));
    expect(first).toEqual({ written: 1, skipped: ['../ngoai.txt', 'README.md'] });
    expect(await readFile(join(dir, 'README.md'), 'utf8')).toBe('của tôi');
    const second = await w.write(new Map([['PROMPT.md', 'v2']]));
    expect(second).toEqual({ written: 1, skipped: [] });
    expect(await readFile(join(dir, 'PROMPT.md'), 'utf8')).toBe('v2');
  });
});
