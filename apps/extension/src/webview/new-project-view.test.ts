import type { NewProjectState } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { emptyDraft, renderNewProject, SAMPLE } from './new-project-view.js';

const H = 'claude-haiku-5-5';
const S = 'claude-sonnet-5-5';
const O = 'claude-opus-5-5';
const balanced = { extract: H, spec: S, domain: S, accept: S, critic: O, arch: O, design: S, ux: S, fix: S, build: S };
const state = (over: Partial<NewProjectState> = {}): NewProjectState => ({
  dir: 'D:\\projects\\quan-ca-phe', dirHasProject: false, docs: [], envMissing: [], limitOver: false,
  presets: { saving: balanced, balanced, strongest: balanced }, modelIds: [H, S, O, 'claude-fable-5-2'], preset: 'balanced', models: balanced, errors: {}, systems: [{ name: 'Bán hàng', features: 15, mine: false }, { name: 'Phòng khám nha khoa', features: 15, mine: true }], ...over,
});

describe('renderNewProject', () => {
  it('đủ các ô theo mockup: tên, thư mục, bắt đầu từ, mô tả, gói model, model từng Agent, phong cách, cách chạy, ngân sách, build luôn', () => {
    const html = renderNewProject(state(), emptyDraft(state()));
    for (const name of ['name', 'description', 'sourceKind', 'system', 'preset', 'uiStyle', 'autoUi', 'runMode', 'budgetTokens', 'budgetMinutes', 'workers', 'buildAfterScaffold']) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toContain('D:\\projects\\quan-ca-phe');
    // CSP của webview chặn style trong thẻ: màu mẫu phong cách đi qua class.
    expect(html).not.toContain('style=');
    expect(html).toContain('swatch sw-am-cung');
    expect(html.match(/<select name="model\./g)).toHaveLength(10);
    expect(html).toContain('data-action="m1.create"');
    expect(html).toContain('Đề xuất chức năng');
    expect(html).toContain('data-action="m1.sample"');
  });

  it('ngân sách để trống nghĩa là không giới hạn (không điền sẵn 800.000)', () => {
    const html = renderNewProject(state(), emptyDraft(state()));
    expect(html).toContain('name="budgetTokens" value=""');
    expect(html).toMatch(/Để trống = không giới hạn/);
    expect(html).not.toContain('800000');
  });

  it('giữ bản nháp khi vẽ lại; select chọn đúng model; chọn tài liệu hiện danh sách file', () => {
    const d = { ...emptyDraft(state()), name: 'Shop', sourceKind: 'docs' as const, models: { ...balanced, build: O } };
    const html = renderNewProject(state({ docs: ['D:\\docs\\SRS.docx'] }), d);
    expect(html).toContain('name="name" value="Shop"');
    expect(html).toMatch(/<select name="model\.build"[^>]*>[\s\S]*?<option value="claude-opus-5-5" selected>/);
    expect(html).toContain('SRS.docx');
    expect(html).toMatch(/value="docs" checked/);
  });

  it('lỗi hiện cạnh ô, ô có aria-invalid; thư mục đã có dự án thì báo mở dự án đó', () => {
    const html = renderNewProject(state({ errors: { name: 'Tên đề tài cần 2–80 ký tự' }, dirHasProject: true }), emptyDraft(state()));
    expect(html).toMatch(/name="name"[^>]*aria-invalid="true"/);
    expect(html).toContain('Tên đề tài cần 2–80 ký tự');
    expect(html).toMatch(/đã có dự án AIPSO/);
  });

  it('thiếu công tụ → cảnh báo kèm nút mở M9; hết hạn mức → cảnh báo không cho chạy', () => {
    const html = renderNewProject(state({ envMissing: ['Docker'], limitOver: true }), emptyDraft(state()));
    expect(html).toContain('Docker');
    expect(html).toContain('data-screen="M9"');
    expect(html).toMatch(/hết hạn mức tháng/);
  });

  it('đề mẫu có tên và mô tả hợp lệ', () => {
    expect(SAMPLE.name.length).toBeGreaterThanOrEqual(2);
    expect(SAMPLE.description.length).toBeGreaterThanOrEqual(10);
  });

  it('chế độ Gemini: hiện nhãn Google Gemini, gói nhanh Gemini và nhóm model Google Gemini', () => {
    const gemState = state({ aiMode: 'gemini', modelIds: [H, S, O, 'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-argon'] });
    const html = renderNewProject(gemState, emptyDraft(gemState));
    expect(html).toContain('· Google Gemini');
    expect(html).toContain('Flash-Lite (500 lượt/ngày), 3.8 Flash phản biện, kiến trúc');
    expect(html).toContain('<optgroup label="Google Gemini">');
  });
});
