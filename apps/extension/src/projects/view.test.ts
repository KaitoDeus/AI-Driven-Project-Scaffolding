import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Answers, ARTIFACT_PATHS, STORE_PATHS, STORE_SCHEMA_VERSION } from '@aipso/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AipsoStore } from '../store/aipso-store.js';
import { approveDesign, approveUi, chooseUi, readProjectView, requestUi, saveM2 } from './view.js';

let dir: string;
let store: AipsoStore;
const now = new Date('2026-12-04T01:00:00.000Z');
const H = (c: string) => c.repeat(64);
const meta = (kind: string, hash: string) => ({ kind, owner: 'spec', schemaVersion: 1, inputs: {}, hash, runId: 'r1', producedAt: now.toISOString() });
const proposal = {
  slug: 'quan-ca-phe', systemType: 'Bán hàng', summary: 'Web đặt món', goal: 'Khách tự đặt món',
  features: [{ id: 'F01', name: 'Đặt món', description: 'Khách đặt món', module: 'orders', priority: 'Must' }],
  roadmap: [], questions: [{ id: 'Q1', question: 'Có thanh toán online?', why: '', options: ['Có', 'Không'], suggested: 'Không' }],
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'NGUYỄN CÔNG TÀI view '));
  store = new AipsoStore(dir);
  await store.init({ schemaVersion: STORE_SCHEMA_VERSION, id: '00000000-0000-4000-8000-000000000001', name: 'Quán cà phê', description: 'Web đặt món cho quán cà phê', aipsoVersion: '0.0.0', createdAt: now.toISOString(), steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' } });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('readProjectView, saveM2, approveDesign', () => {
  it('chưa chạy: chỉ có tên dự án, chưa có đề xuất', async () => {
    expect(await readProjectView(dir)).toMatchObject({ name: 'Quán cà phê', runMode: 'auto', proposal: null, designApproved: false, scaffold: null });
  });

  it('lưu lựa chọn M2 gắn với bản đề xuất, xóa bản chốt cũ', async () => {
    await store.writeJson(ARTIFACT_PATHS.proposal, { meta: meta('proposal', H('a')), data: proposal });
    await store.writeJson(ARTIFACT_PATHS.confirmed, { meta: meta('confirmed', H('b')), data: {} });
    await saveM2(dir, proposal.features as never, { Q1: 'Có' }, now);
    const v = await readProjectView(dir);
    expect(v?.proposal?.hash).toBe(H('a'));
    expect(v?.answers).toEqual({ Q1: 'Có' });
    expect(await store.readJson(STORE_PATHS.answers, Answers)).toMatchObject({ stackLocked: true, proposalHash: H('a') });
    await expect(stat(join(store.root, ARTIFACT_PATHS.confirmed))).rejects.toThrow();
  });

  it('chưa có đề xuất thì không lưu M2', async () => {
    await expect(saveM2(dir, proposal.features as never, {}, now)).rejects.toThrow('Chưa có đề xuất');
  });

  it('duyệt thiết kế gắn với mã băm thiết kế hiện tại', async () => {
    await expect(approveDesign(dir, now)).rejects.toThrow('Chưa có thiết kế');
    await store.writeJson(ARTIFACT_PATHS.design, { meta: meta('design', H('c')), data: {} });
    expect((await readProjectView(dir))?.designApproved).toBe(false);
    await approveDesign(dir, now);
    expect(await readProjectView(dir)).toMatchObject({ designHash: H('c'), designApproved: true });
  });
});

describe('M11: giao diện trong ProjectView, chọn hướng, yêu cầu sửa, duyệt giao diện', () => {
  const dir1 = { id: 'achromatic-ledger', name: 'Sổ cái', idea: 'Dải giờ lấy', seed: 1, kind: 'app', tokens: { colors: { ground: '#f4f3f1' }, font: 'Geist', radius: 8, gap: 12 } };
  const page = { id: 'menu', direction: 'achromatic-ledger', html: 'mockups/achromatic-ledger/menu.html', check: { shots: [{ w: 1440, path: 'work/achromatic-ledger/menu/desktop-fold.jpg' }], fails: [], warns: [], primaryAboveFold: true, consoleErrors: [] }, rounds: 0, notes: '' };
  const ui = { directions: [dir1], recommended: 'achromatic-ledger', reason: 'r', chosen: 'achromatic-ledger', pages: [page] };

  it('đọc ui.json và ảnh chụp thành data URI cho webview', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(store.root, 'design/ui/work/achromatic-ledger/menu'), { recursive: true });
    await writeFile(join(store.root, 'design/ui/work/achromatic-ledger/menu/desktop-fold.jpg'), Buffer.from('JPG'));
    await store.writeJson(ARTIFACT_PATHS.ui, { meta: meta('ui', H('c')), data: ui });
    const v = await readProjectView(dir);
    expect(v?.ui?.chosen).toBe('achromatic-ledger');
    expect(v?.uiShots?.['work/achromatic-ledger/menu/desktop-fold.jpg']).toBe(`data:image/jpeg;base64,${Buffer.from('JPG').toString('base64')}`);
    expect(v?.uiApproved).toBe(false);
  });

  it('lựa chọn mới ở M11 (ui-choice.json) có trong view; hướng không có trong giao diện thì bỏ qua (L-02)', async () => {
    const dir2 = { ...dir1, id: 'framed-sheet', name: 'Tờ giấy' };
    await store.writeJson(ARTIFACT_PATHS.ui, { meta: meta('ui', H('c')), data: { ...ui, directions: [dir1, dir2] } });
    expect((await readProjectView(dir))?.uiChoice).toBeNull();
    await chooseUi(dir, 'framed-sheet');
    expect((await readProjectView(dir))?.uiChoice).toBe('framed-sheet');
    await chooseUi(dir, 'khong-co');
    expect((await readProjectView(dir))?.uiChoice).toBeNull();
  });

  it('chọn hướng ghi input/ui-choice.json; yêu cầu sửa nối vào input/ui-requests.jsonl', async () => {
    await chooseUi(dir, 'achromatic-ledger');
    await requestUi(dir, 'Nút đặt to hơn', now);
    await requestUi(dir, 'Thêm ảnh món', now);
    const { readFile } = await import('node:fs/promises');
    expect(JSON.parse(await readFile(join(store.root, STORE_PATHS.uiChoice), 'utf8'))).toEqual({ direction: 'achromatic-ledger' });
    const lines = (await readFile(join(store.root, STORE_PATHS.uiRequests), 'utf8')).trim().split('\n').map((l) => JSON.parse(l).text);
    expect(lines).toEqual(['Nút đặt to hơn', 'Thêm ảnh món']);
  });

  it('yêu cầu đổi nghiệp vụ (đã xác nhận): mở phiếu cho Spec và Mô hình nghiệp vụ, vẫn gửi Agent UX/UI', async () => {
    const { readFile, readdir, mkdir, writeFile } = await import('node:fs/promises');
    // Đã có phiếu T-021 từ lần chạy trước: phiếu mới nối số tiếp.
    await mkdir(join(store.root, 'issues'), { recursive: true });
    await writeFile(join(store.root, 'issues', 'T-021.json'), '{}');
    await requestUi(dir, 'thêm size XL', now, 'business');
    const files = (await readdir(join(store.root, 'issues'))).sort();
    expect(files).toEqual(['T-021.json', 'T-022.json', 'T-023.json']);
    const t22 = JSON.parse(await readFile(join(store.root, 'issues', 'T-022.json'), 'utf8'));
    const t23 = JSON.parse(await readFile(join(store.root, 'issues', 'T-023.json'), 'utf8'));
    expect([t22.artifact, t22.toAgent, t22.status, t22.round]).toEqual(['spec', 'spec', 'open', 0]);
    expect([t23.artifact, t23.toAgent]).toEqual(['domain', 'domain']);
    expect(t22.detail).toContain('"thêm size XL"');
    const lines = (await readFile(join(store.root, STORE_PATHS.uiRequests), 'utf8')).trim().split('\n').map((l) => JSON.parse(l).text);
    expect(lines).toEqual(['thêm size XL']);
  });

  it('ProjectView có kết quả G3 chạy thật (design/g3.json) cho M4', async () => {
    expect((await readProjectView(dir))?.g3).toBeNull();
    const g3 = { status: 'passed', rounds: 0, steps: [{ id: 'install', ok: true, ms: 1, tail: '' }], fixes: [], patchesApplied: [], designIssue: null };
    await store.writeJson(ARTIFACT_PATHS.g3, { meta: meta('g3', H('f')), data: g3 });
    expect((await readProjectView(dir))?.g3).toEqual(g3);
  });

  it('ProjectView có từ khóa nghiệp vụ của đề để M11 nhận ra yêu cầu đổi nghiệp vụ', async () => {
    const domain = { roles: [{ code: 'ROLE-STAFF', name: 'Nhân viên quầy', kind: 'staff', description: '' }], entities: [{ code: 'ENT-ORDER_ITEM', name: 'Dòng đơn', module: 'ordering', description: '', fields: [{ name: 'size', label: 'Size', type: 'enum', required: true, unique: false, rule: 'S, M, L' }] }], permissions: [], rules: [], states: [] };
    await store.writeJson(ARTIFACT_PATHS.domain, { meta: meta('domain', H('e')), data: domain });
    expect((await readProjectView(dir))?.businessTerms).toEqual(['Dòng đơn', 'Size', 'Nhân viên quầy']);
  });

  it('duyệt giao diện ghi mã băm ui.json và giữ nguyên phần duyệt thiết kế (không ghi đè)', async () => {
    await store.writeJson(ARTIFACT_PATHS.ui, { meta: meta('ui', H('c')), data: ui });
    await store.writeJson(ARTIFACT_PATHS.design, { meta: meta('design', H('d')), data: {} });
    await approveDesign(dir, now);
    await approveUi(dir, now);
    const a = JSON.parse((await (await import('node:fs/promises')).readFile(join(store.root, ARTIFACT_PATHS.approvals), 'utf8')));
    expect(a.design.hash).toBe(H('d'));
    expect(a.ui.hash).toBe(H('c'));
    await approveDesign(dir, now);
    const b = JSON.parse((await (await import('node:fs/promises')).readFile(join(store.root, ARTIFACT_PATHS.approvals), 'utf8')));
    expect(b.ui.hash).toBe(H('c'));
    expect((await readProjectView(dir))?.uiApproved).toBe(true);
  });
});
