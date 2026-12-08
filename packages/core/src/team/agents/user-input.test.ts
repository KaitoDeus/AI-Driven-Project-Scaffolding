import type { TopicFile } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { stableJson } from '../../util';
import type { TeamTask } from '../types';
import { aipsoTasks, type TeamInput } from './index';

/**
 * Lỗi L-01 (05/12/2026): Agent tổng bỏ qua việc khi artifact đầu vào không đổi, nên dữ liệu người dùng đọc thẳng từ
 * TeamInput (chọn hướng, yêu cầu sửa, câu trả lời M2…) bị lờ đi ("Đã có, bỏ qua"). Mọi việc đọc dữ liệu đó phải khai
 * userInput; test này đổi từng loại dữ liệu và kiểm việc đọc nó thấy khác.
 */
const topic: TopicFile = { name: 'Quán cà phê', description: 'Đặt món lấy tại quán', source: { kind: 'knowledge', system: 'Bán hàng' }, uiStyle: 'am-cung', autoUi: false };
const base: TeamInput = { projectId: '00000000-0000-4000-8000-000000000009', topic, docs: [], features: null, answers: null, runMode: 'review', dirName: 'cafe', uiChoice: 'framed-sheet', uiRequests: [] };
const ux = { skillsDir: 'skills', uiDir: 'ui' };

const keys = (input: TeamInput, approvals = {}) =>
  new Map((aipsoTasks({ input, approvals, writer: { write: async () => ({ written: 0, skipped: [] }) }, ux }) as TeamTask[]).map((t) => [t.id, stableJson(t.userInput ?? null)]));

function changed(next: TeamInput): string[] {
  const a = keys(base);
  const b = keys(next);
  return [...a.keys()].filter((id) => a.get(id) !== b.get(id));
}

describe('userInput: dữ liệu người dùng đổi thì việc đọc nó chạy lại (L-01)', () => {
  it('chọn hướng giao diện khác ở M11 → approve-ui', () => {
    expect(changed({ ...base, uiChoice: 'accent-ladder' })).toContain('approve-ui');
  });

  it('gửi yêu cầu sửa giao diện → approve-ui và ux-pages', () => {
    const c = changed({ ...base, uiRequests: ['thêm size XL'] });
    expect(c).toEqual(expect.arrayContaining(['approve-ui', 'ux-pages']));
  });

  it('bật/tắt "Tự dùng giao diện đề xuất" → approve-ui, approve-ui-final', () => {
    expect(changed({ ...base, topic: { ...topic, autoUi: true } })).toEqual(expect.arrayContaining(['approve-ui', 'approve-ui-final']));
  });

  it('sửa câu trả lời hoặc bộ chức năng ở M2 sau khi đã chốt → confirm', () => {
    const answers = { proposalHash: 'h', stackLocked: true as const, answers: { Q1: 'A' }, confirmedAt: '2026-12-05T00:00:00.000Z' };
    expect(changed({ ...base, answers } as TeamInput)).toContain('confirm');
  });

  it('đổi cách chạy → confirm, approve-design', () => {
    expect(changed({ ...base, runMode: 'auto' })).toEqual(expect.arrayContaining(['confirm', 'approve-design']));
  });

  it('đổi tên/mô tả đề tài → propose, spec, domain, design, ui-brief, scaffold', () => {
    const c = changed({ ...base, topic: { ...topic, name: 'Quán trà', description: 'Đặt trà' } });
    expect(c).toEqual(expect.arrayContaining(['propose', 'spec', 'domain', 'design', 'ui-brief', 'scaffold']));
  });

  it('dữ liệu không liên quan không làm việc khác chạy lại (giữ cache)', () => {
    const c = changed({ ...base, uiRequests: ['thêm size XL'] });
    expect(c).not.toContain('propose');
    expect(c).not.toContain('scaffold');
  });
});

describe('Bộ tri thức (M10) trong Spec Agent', () => {
  const kb = { id: 'ban-hang-do-uong', name: 'Bán hàng đồ uống', copiedFrom: null, features: ['Đặt món mang đi', 'Hẹn giờ lấy'], roles: [{ name: 'Khách', does: 'đặt món' }], nfr: [{ label: 'Phiên đăng nhập', value: '8 giờ' }] };
  const withKb: TeamInput = { ...base, knowledge: kb };
  const task = (input: TeamInput, id: string) => (aipsoTasks({ input, approvals: {}, writer: { write: async () => ({ written: 0, skipped: [] }) }, ux }) as TeamTask[]).find((t) => t.id === id)!;

  it('dự án cũ (không có bản chép bộ tri thức): phiên bản prompt và userInput giữ nguyên, không phải chạy lại', () => {
    expect(task(base, 'propose').version).toBe('spec-propose.v5');
    expect(task(base, 'spec').version).toBe('spec-requirements.v3');
  });

  it('có bộ tri thức: propose và spec dùng biến thể +kb1, sửa bộ tri thức đã chép thì chạy lại', () => {
    expect(task(withKb, 'propose').version).toBe('spec-propose.v5+kb1');
    expect(task(withKb, 'spec').version).toBe('spec-requirements.v3+kb1');
    expect(changed(withKb)).toEqual(expect.arrayContaining(['propose', 'spec']));
  });

  it('Spec Agent nhận chức năng bắt buộc, vai trò, yêu cầu phi chức năng và quy tắc KHI CÓ BỘ TRI THỨC', async () => {
    let seen: { system: string; user: string } | null = null;
    const ctx = { runId: 'r', taskId: 'propose', attempt: 1, pass: 0, level: 'normal', inputs: {}, feedback: [], openTicket: () => {},
      call: async (req: { system: string; user: string }) => { seen = req; throw new Error('dừng'); } } as unknown as Parameters<TeamTask['run']>[0];
    await task(withKb, 'propose').run(ctx).catch(() => {});
    expect(seen!.system).toContain('KHI CÓ BỘ TRI THỨC');
    expect(seen!.user).toContain('Hẹn giờ lấy');
    expect(seen!.user).toContain('Phiên đăng nhập: 8 giờ');
    seen = null;
    await task(base, 'propose').run(ctx).catch(() => {});
    expect(seen!.system).not.toContain('KHI CÓ BỘ TRI THỨC');
  });
});
