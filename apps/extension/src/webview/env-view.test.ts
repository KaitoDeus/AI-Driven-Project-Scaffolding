import { canStartStep, type AiStatus, type EnvReport } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderEnv, stepReady } from './env-view.js';

const c = (id: EnvReport['checks'][number]['id'], status: EnvReport['checks'][number]['status'], over: Partial<EnvReport['checks'][number]> = {}) =>
  ({ id, label: id, required: 'x', found: status === 'missing' ? null : '1.0', status, installable: id === 'node' || id === 'git' || id === 'claude', hint: null, ...over }) as EnvReport['checks'][number];
const okAll: EnvReport = { checkedAt: '2026-12-07T01:00:00.000Z', checks: [c('claude', 'ok'), c('ai', 'ok'), c('docker', 'ok'), c('ram', 'ok'), c('node', 'ok'), c('browser', 'optional')] };
const agent = (a: string, model: string, over: Partial<AiStatus['agents'][number]> = {}) => ({ agent: a, model, source: 'preset', level: 'ok', message: null, ...over }) as AiStatus['agents'][number];
const ai: AiStatus = { mode: 'subscription', preset: 'balanced', apiKeySet: false, agents: [agent('extract', 'claude-haiku-5-5'), agent('critic', 'claude-opus-5-5')], errors: [], probe: null };

describe('renderEnv (M9)', () => {
  it('stepReady khớp canStartStep của contracts ở mọi tổ hợp', () => {
    const sts = ['ok', 'missing', 'warn'] as const;
    for (const claude of sts) for (const docker of sts) for (const ram of sts) {
      const r: EnvReport = { checkedAt: okAll.checkedAt, checks: [c('claude', claude), c('ai', 'ok'), c('docker', docker), c('ram', ram)] };
      for (const step of ['analyze', 'design', 'scaffold', 'build'] as const) expect(stepReady(r.checks, step)).toBe(canStartStep(r, step));
    }
  });

  it('đủ: kết luận sẵn sàng, 4 bước chạy được, dải số đếm; nút Kiểm tra lại', () => {
    const h = renderEnv(okAll, ai);
    expect(h).toContain('Máy đã sẵn sàng');
    expect(h.match(/Chạy được</g)).toHaveLength(4);
    expect(h).toContain('data-action="env.recheck"');
    expect(h).not.toContain('style=');
  });

  it('thiếu Docker: báo thiếu, liệt kê bước chưa chạy được; mục thiếu xếp trước, gợi ý escape; Cài giúp tôi tắt kèm lý do', () => {
    const r: EnvReport = { ...okAll, checks: [...okAll.checks.filter((x) => x.id !== 'docker' && x.id !== 'node'), c('docker', 'missing', { hint: 'Bật <Docker Desktop>' }), c('node', 'missing')] };
    const h = renderEnv(r, ai);
    expect(h).toContain('Thiếu 2 thành phần.');
    expect(h).toContain('Chưa chạy được: Dựng khung project, Build đủ chức năng');
    expect(h).toContain('Bật &lt;Docker Desktop&gt;');
    expect(h.indexOf('<b>docker</b>')).toBeLessThan(h.indexOf('<b>claude</b>'));
    expect(h).toMatch(/disabled title="Chưa có: cài theo gợi ý[^"]*">[\s\S]*?Cài giúp tôi/);
  });

  it('khối AI: nguồn, gói nhanh, lỗi model escape, thử kết nối (đang thử khóa nút; đạt hiện số; lỗi hiện lời nhắn)', () => {
    const bad = renderEnv(okAll, { ...ai, agents: [agent('spec', 'gpt-<x>', { source: 'settings', level: 'error', message: 'không có' })], errors: ['Model "gpt-<x>" không có'] });
    expect(bad).toContain('Đội Agent chưa chạy được');
    expect(bad).toContain('gpt-&lt;x&gt;');
    expect(bad).not.toContain('gpt-<x>');
    expect(renderEnv(okAll, ai)).toContain('Cân bằng');
    expect(renderEnv(okAll, { ...ai, mode: 'apiKey', apiKeySet: true })).toContain('API key Anthropic · đã lưu key');
    expect(renderEnv(okAll, { ...ai, mode: 'gemini', geminiKeySet: true })).toContain('Google Gemini · đã lưu key');
    expect(renderEnv(okAll, { ...ai, mode: 'gemini', geminiKeySet: false })).toContain('Google Gemini · chưa có key');
    expect(renderEnv(okAll, { ...ai, mode: 'antigravity' })).toContain('Antigravity trên máy (agy CLI / vscode.lm)');
    const optClaude = { ...okAll, checks: okAll.checks.map((c) => (c.id === 'claude' ? { ...c, status: 'optional' as const } : c)) };
    expect(renderEnv(optClaude, { ...ai, mode: 'gemini', geminiKeySet: true })).toContain('Máy đã sẵn sàng');
    expect(renderEnv(okAll, { ...ai, probe: { state: 'running', model: 'claude-haiku-5-5' } })).toMatch(/data-action="ai\.probe" disabled/);
    const ok = renderEnv(okAll, { ...ai, probe: { state: 'ok', model: 'claude-haiku-5-5', provider: 'claude-code', tokensIn: 666, tokensOut: 4, durationMs: 3585, reply: 'OK', at: okAll.checkedAt } });
    expect(ok).toContain('claude-haiku-5-5 · 3,6 giây · 666 token vào · 4 token ra');
    expect(renderEnv(okAll, { ...ai, probe: { state: 'error', message: 'Chưa đăng nhập', at: okAll.checkedAt } })).toContain('Chưa đăng nhập');
  });

  it('chưa kiểm: đang kiểm tra; chưa có AI: đang đọc', () => {
    const h = renderEnv(null, null);
    expect(h).toContain('Đang kiểm tra môi trường');
    expect(h).toContain('Đang đọc cấu hình AI');
  });
});
