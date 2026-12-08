import type { AiStatus, SettingsView } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderSettings } from './settings-view.js';

const models = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', tier: 1, usdInPerM: 0.1, usdOutPerM: 0.5 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', tier: 2, usdInPerM: 2, usdOutPerM: 10 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', tier: 3, usdInPerM: 4, usdOutPerM: 20 },
];
const H = 'claude-haiku-5-5', S = 'claude-sonnet-5-5', O = 'claude-opus-5-5';
const balanced = { extract: H, spec: S, domain: S, accept: S, critic: O, arch: O, design: S, ux: S, fix: S, build: S };
const view: SettingsView = {
  models,
  presets: { saving: { ...balanced, critic: S, arch: S }, balanced, strongest: { ...balanced, design: O, ux: O, fix: O, build: O } },
  workers: 3,
  backup: { maxRuns: 20, maxMB: 500 },
  limits: { monthlyTokens: 5_000_000, monthlyUsd: 0, warnPercent: 80, onLimit: 'pause', perRunTokens: 800_000 },
  updateCheck: true,
  githubSignedIn: true,
};
const ai: AiStatus = {
  mode: 'subscription',
  preset: 'balanced',
  apiKeySet: false,
  agents: Object.entries({ ...balanced, build: O }).map(([agent, model]) => ({
    agent: agent as AiStatus['agents'][number]['agent'],
    model,
    source: agent === 'build' ? ('settings' as const) : ('preset' as const),
    level: 'ok' as const,
    message: null,
  })),
  errors: [],
  probe: null,
};

describe('renderSettings (M12)', () => {
  it('chưa có dữ liệu: báo đang đọc', () => {
    expect(renderSettings(null, null, 'ai', null)).toContain('Đang đọc');
  });

  it('tab AI: 10 Agent theo nhóm, mỗi Agent một ô chọn model ghi aipso.models.<agent>, nguồn Theo gói/Tự đặt, giá, kiểm', () => {
    const h = renderSettings(ai, view, 'ai', null);
    expect(h.match(/<select class="model"/g)).toHaveLength(10);
    expect(h).toContain('data-agent="critic"');
    expect(h).toMatch(/<option value="claude-opus-5-5" selected>Opus 5\.5<\/option>/);
    expect(h).toContain('Phân tích yêu cầu');
    expect(h).toContain('Dựng khung và build');
    // Build tự đặt: chip Tự đặt + nút về theo gói; Agent khác: Theo gói.
    expect(h).toMatch(/Tự đặt<\/span><button type="button" class="ic xs" data-reset-agent="build"/);
    expect(h.match(/>Theo gói</g)).toHaveLength(9);
    expect(h).toContain('4 / 20');
    expect(h).toContain('data-set="models.reset"');
    expect(h).toContain('Phản biện nên khác model với Spec');
  });

  it('Nguồn AI và Gói nhanh là radio đang chọn đúng; Thử kết nối gọi ai.probe', () => {
    const h = renderSettings(ai, view, 'ai', null);
    expect(h).toMatch(/name="ai\.mode" value="subscription" checked/);
    expect(h).toContain('name="ai.mode" value="gemini"');
    expect(h).toContain('name="ai.mode" value="antigravity"');
    expect(h).toContain('data-action="ai.setKey" data-provider="gemini"');
    expect(h).toMatch(/name="models\.preset" value="balanced" checked/);
    expect(h).toContain('data-action="ai.probe"');
    expect(h).toContain('data-action="ai.setKey"');
    expect(h).toContain('Agent tổng, Scaffold, Validator');

    const withGemini = renderSettings(
      { ...ai, mode: 'gemini', geminiKeySet: true },
      { ...view, models: [...models, { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', provider: 'gemini', tier: 2, usdInPerM: 0.75, usdOutPerM: 3.75 }] },
      'ai',
      null,
    );
    expect(withGemini).toContain('<optgroup label="Google Gemini">');
    expect(withGemini).toContain('Gemini 4');
  });

  it('có lỗi model: báo và không giấu', () => {
    const h = renderSettings({ ...ai, errors: ['Model "x" của Agent spec không có'] }, view, 'ai', null);
    expect(h).toMatch(/role="alert">[^<]*Model &quot;x&quot;/);
  });

  it('tên model người dùng gõ tay (không có trong bảng) vẫn hiện và được chọn, không mất', () => {
    const odd = { ...ai, agents: ai.agents.map((a) => (a.agent === 'spec' ? { ...a, model: 'claude-x<1>', source: 'settings' as const, level: 'error' as const } : a)) };
    const h = renderSettings(odd, view, 'ai', null);
    expect(h).toContain('<option value="claude-x&lt;1&gt;" selected>claude-x&lt;1&gt; (không có trong bảng)</option>');
  });

  it('8 tab; tab Build có số worker, tab Hạn mức có form lưu, tab Nâng cao có công tắc kiểm bản mới', () => {
    const h = renderSettings(ai, view, 'build', null);
    expect(h.match(/data-stab=/g)).toHaveLength(8);
    expect(h).toContain('data-step="workers"');
    expect(h).toMatch(/<b[^>]*>3<\/b>/);
    expect(renderSettings(ai, view, 'limits', null)).toContain('data-action="limits.save"');
    expect(renderSettings(ai, view, 'advanced', null)).toMatch(/role="switch" aria-checked="true" data-set-bool="update.check"/);
  });

  it('tab Môi trường dùng kết quả kiểm có sẵn; chưa kiểm thì có nút Kiểm tra', () => {
    expect(renderSettings(ai, view, 'env', null)).toContain('data-action="env.recheck"');
    const h = renderSettings(ai, view, 'env', [{ label: 'Node.js', status: 'ok' }, { label: 'Docker', status: 'missing' }]);
    expect(h).toContain('Node.js');
    expect(h).toContain('Thiếu');
  });
});
