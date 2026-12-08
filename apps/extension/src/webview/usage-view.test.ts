import type { UsageReport } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderUsage } from './usage-view.js';

const days = Array.from({ length: 31 }, (_, i) => ({ date: new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10), tokens: i === 30 ? 5000 : i === 29 ? 0 : 1000 }));
const report = (over: Partial<UsageReport> = {}): UsageReport => ({
  month: { label: '12/2026', tokensIn: 21_300, tokensOut: 5_500, tokens: 26_800, calls: 4, cacheHits: 1, usd: null },
  days,
  byModel: [{ model: 'claude-sonnet-5-5', tokens: 20_000, usd: null }, { model: 'claude-haiku-5-5', tokens: 6_800, usd: null }],
  byAgent: [{ agent: 'spec', tokens: 20_000 }, { agent: 'critic', tokens: 6_800 }],
  byProject: [{ project: 'Quán Cà Phê', tokens: 26_800 }],
  sources: { subscription: true, apiKey: false },
  limit: { monthlyTokens: 0, monthlyUsd: 0, warnPercent: 80, onLimit: 'pause', perRunTokens: 0, percent: null, level: 'none' },
  ...over,
});
const ai = { mode: 'subscription' as const, apiKeySet: false };

describe('renderUsage', () => {
  it('đầu trang: token tháng, chưa đặt hạn mức; gói Claude ghi rõ số AIPSO tự đo, chi phí "—"', () => {
    const html = renderUsage(report(), 14, ai);
    expect(html).toContain('Tháng 12/2026 đã dùng 26.800 token');
    expect(html).toContain('chưa đặt hạn mức');
    expect(html).toMatch(/AIPSO tự đo/);
    expect(html).toContain('<td>claude-sonnet-5-5</td><td>20.000</td><td>—</td>');
  });

  it('biểu đồ theo khoảng: 14 cột, hôm nay tô đậm, mỗi cột có nhãn đọc được và tooltip', () => {
    const html = renderUsage(report(), 14, ai);
    expect(html.match(/class="bar[ "]/g)).toHaveLength(14);
    expect(html.match(/class="bar today"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="04/12: 5.000 token"');
    expect(html).toMatch(/data-range="14"[^>]*aria-pressed="true"/);
    expect(renderUsage(report(), 7, ai).match(/class="bar[ "]/g)).toHaveLength(7);
  });

  it('có hạn mức: phần trăm, mức cảnh báo; hết hạn mức + tạm dừng thì báo không cho chạy mới', () => {
    const warn = renderUsage(report({ limit: { ...report().limit, monthlyTokens: 30_000, percent: 89.3, level: 'warn' } }), 14, ai);
    expect(warn).toContain('/ 30.000 token bạn đặt. Còn 11%');
    const over = renderUsage(report({ limit: { ...report().limit, monthlyTokens: 20_000, percent: 134, level: 'over' } }), 14, ai);
    expect(over).toMatch(/role="alert"[^>]*>Đã hết hạn mức tháng/);
    expect(over).toContain('không cho chạy mới');
  });

  it('form hạn mức giữ giá trị hiện tại, có nút lưu; API key: nút Đặt key', () => {
    const html = renderUsage(report({ limit: { ...report().limit, monthlyTokens: 5_000_000, perRunTokens: 800_000, onLimit: 'warn' } }), 14, { mode: 'apiKey', apiKeySet: false });
    expect(html).toContain('name="monthlyTokens" value="5000000"');
    expect(html).toContain('name="perRunTokens" value="800000"');
    expect(html).toMatch(/value="warn" checked/);
    expect(html).toContain('data-action="limits.save"');
    expect(html).toContain('data-action="ai.setKey"');
    const geminiHtml = renderUsage(report({ sources: { subscription: false, apiKey: true } }), 14, { mode: 'gemini', apiKeySet: false, geminiKeySet: true });
    expect(geminiHtml).toContain('API key Google Gemini');
    expect(geminiHtml).toContain('data-provider="gemini"');
    expect(geminiHtml).toContain('Đổi key');
  });

  it('chưa có lời gọi nào → hướng dẫn, không vẽ biểu đồ rỗng', () => {
    const empty = report({ month: { ...report().month, tokens: 0, calls: 0, tokensIn: 0, tokensOut: 0, cacheHits: 0 }, days: days.map((d) => ({ ...d, tokens: 0 })), byModel: [], byAgent: [], byProject: [] });
    const html = renderUsage(empty, 14, ai);
    expect(html).toContain('Chưa có lời gọi AI nào trong tháng');
    expect(html).not.toContain('class="bar');
  });
  it('không dùng style trong thẻ (CSP webview chặn): kích thước đi qua data-h, data-w, data-n', () => {
    const html = renderUsage(report(), 14, { mode: 'subscription', apiKeySet: false });
    expect(html).not.toContain('style=');
    expect(html).toMatch(/data-h="\d+"/);
    expect(html).toContain('data-n="14"');
  });
});
