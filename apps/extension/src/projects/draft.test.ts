import { GEMINI_MODEL_PRESETS, MODEL_PRESETS } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { formFromDraft } from './draft.js';

const draft = (over: Record<string, unknown> = {}) => ({
  name: '  Quán Cà Phê Online ', description: 'Website cho quán cà phê: khách xem menu, đặt món.', sourceKind: 'knowledge', system: 'Bán hàng đồ uống',
  uiStyle: 'am-cung', autoUi: false, runMode: 'auto', budgetTokens: '', budgetMinutes: '90', workers: '3', buildAfterScaffold: true,
  preset: 'balanced', models: { ...MODEL_PRESETS.balanced, build: 'claude-opus-5-5' }, ...over,
});

describe('formFromDraft', () => {
  it('đổi chuỗi số thành số, ô trống thành null (không giới hạn), cắt khoảng trắng, chỉ giữ model khác gói', () => {
    const r = formFromDraft(draft(), 'D:/p', []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.form.topic.name).toBe('Quán Cà Phê Online');
    expect(r.form.run).toEqual({ runMode: 'auto', budgetTokens: null, budgetMinutes: 90, workers: 3, buildAfterScaffold: true, agents: { accept: true, critic: true, ux: true }, askLevel: 'basic' });
    expect(r.form.models).toEqual({ build: 'claude-opus-5-5' });
    expect(r.form.source).toEqual({ kind: 'knowledge', system: 'Bán hàng đồ uống' });
  });

  it('ô Skill muốn thêm: mỗi dòng một ý, bỏ trống và trùng; không có ý thì không ghi vào topic', () => {
    const r = formFromDraft(draft({ skillWishes: 'Tối ưu DB\r\n\n  Tối ưu DB \nKiểm thử e2e\nx' }), 'D:/p', []);
    expect(r.ok && r.form.topic.skillWishes).toEqual(['Tối ưu DB', 'Kiểm thử e2e']);
    const none = formFromDraft(draft({ skillWishes: '  ' }), 'D:/p', []);
    expect(none.ok && 'skillWishes' in none.form.topic).toBe(false);
  });

  it('mức hỏi: advanced giữ nguyên, giá trị khác hoặc thiếu là basic', () => {
    const adv = formFromDraft(draft({ askLevel: 'advanced' }), 'D:/p', []);
    expect(adv.ok && adv.form.run.askLevel).toBe('advanced');
    const r = formFromDraft(draft({ askLevel: 'lạ' }), 'D:/p', []);
    expect(r.ok && r.form.run.askLevel).toBe('basic');
  });

  it('ô tick Agent ở M1: bỏ tick thì tắt, thiếu thì bật', () => {
    const r = formFromDraft(draft({ agents: { accept: false, critic: true } }), 'D:/p', []);
    expect(r.ok && r.form.run.agents).toEqual({ accept: false, critic: true, ux: true });
  });

  it('nguồn tài liệu dùng đường dẫn extension giữ (từ hộp thoại), không lấy từ webview', () => {
    const r = formFromDraft(draft({ sourceKind: 'docs', paths: ['C:/Windows/win.ini'] }), 'D:/p', ['D:/docs/SRS.docx']);
    expect(r.ok && r.form.source).toEqual({ kind: 'docs', paths: ['D:/docs/SRS.docx'] });
  });

  it('lỗi gắn theo ô: tên quá ngắn, mô tả quá ngắn, chưa chọn thư mục, chưa chọn tài liệu, model lạ', () => {
    const r = formFromDraft(draft({ name: 'Q', description: 'ngắn', sourceKind: 'docs', models: { ...MODEL_PRESETS.balanced, spec: 'gpt-x' } }), null, []);
    expect(r.ok).toBe(false);
    const gemOk = formFromDraft(draft({ models: { ...GEMINI_MODEL_PRESETS.balanced, critic: 'gemini-4-carbon' } }), 'D:/p', ['s.md'], 'gemini');
    expect(gemOk.ok).toBe(true);
    if (gemOk.ok) expect(gemOk.form.models).toEqual({ critic: 'gemini-4-carbon' });
    const gemErr = formFromDraft(draft({ models: { ...GEMINI_MODEL_PRESETS.balanced, spec: 'gpt-x' } }), 'D:/p', ['s.md'], 'gemini');
    expect(gemErr.ok).toBe(false);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(['description', 'dir', 'docs', 'models.spec', 'name']);
    expect(r.errors.name).toMatch(/2/);
  });

  it('ngân sách âm hoặc chữ → lỗi ở ô ngân sách', () => {
    const r = formFromDraft(draft({ budgetTokens: '-5', budgetMinutes: 'abc' }), 'D:/p', []);
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['budgetMinutes', 'budgetTokens']);
  });
});

describe('tên đề tài có ký tự đặc biệt (chặn từ đầu vào M1)', () => {
  it('lỗi hiện ngay ô tên, nêu ký tự được phép', async () => {
    const { PROJECT_NAME_RULE } = await import('@aipso/contracts');
    const r = formFromDraft(draft({ name: 'Quán <Cà phê> & "Mộc"' }), 'D:/du-an', []);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.name).toBe(PROJECT_NAME_RULE);
  });
});
