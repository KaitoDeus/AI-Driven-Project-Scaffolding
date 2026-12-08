import { ANTIGRAVITY_MODEL_PRESETS, GEMINI_MODEL_PRESETS, MODEL_PRESETS } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { readAiConfig, type SettingsReader } from './ai-config.js';

/** Settings giả: user = giá trị người dùng tự đặt; còn lại lấy mặc định. */
function settings(user: Record<string, unknown> = {}): SettingsReader {
  return {
    get: <T>(key: string) => user[key] as T | undefined,
    isSet: (key) => key in user,
  };
}

describe('readAiConfig', () => {
  it('mặc định: gói Claude, gói Cân bằng, cache ở globalStorage', () => {
    const r = readAiConfig(settings(), undefined, 'C:/g/llm-cache');
    expect(r.errors).toEqual([]);
    expect(r.ai).toEqual({ mode: 'subscription', models: MODEL_PRESETS.balanced, cacheDir: 'C:/g/llm-cache' });
  });

  it('gói Tiết kiệm + model tự đặt cho Build thắng gói', () => {
    const r = readAiConfig(settings({ 'models.preset': 'saving', 'models.build': 'claude-opus-5-5' }), undefined, 'C:/c');
    expect(r.ai?.models.spec).toBe('claude-haiku-5-5');
    expect(r.ai?.models.build).toBe('claude-opus-5-5');
  });

  it('chế độ apiKey: có key thì gửi kèm; gói Claude thì không gửi key dù có lưu', () => {
    expect(readAiConfig(settings({ 'ai.mode': 'apiKey' }), 'sk-x', 'C:/c').ai?.apiKey).toBe('sk-x');
    expect(readAiConfig(settings(), 'sk-x', 'C:/c').ai?.apiKey).toBeUndefined();
  });

  it('chế độ apiKey thiếu key → lỗi, không có cấu hình để chạy', () => {
    const r = readAiConfig(settings({ 'ai.mode': 'apiKey' }), undefined, 'C:/c');
    expect(r.ai).toBeUndefined();
    expect(r.errors[0]).toMatch(/AIPSO: Đặt API key/);
  });

  it('model không có trong bảng năng lực → lỗi, không tự đổi model', () => {
    const r = readAiConfig(settings({ 'models.spec': 'claude-sonnet-4' }), undefined, 'C:/c');
    expect(r.ai).toBeUndefined();
    expect(r.errors.join()).toMatch(/claude-sonnet-4/);
  });

  it('Phản biện trùng model Spec → chỉ cảnh báo, vẫn chạy được', () => {
    const r = readAiConfig(settings({ 'models.critic': 'claude-sonnet-5-5' }), undefined, 'C:/c');
    expect(r.ai).toBeDefined();
    expect(r.warnings).toHaveLength(1);
  });
});

describe('readAiConfig → trạng thái cho M9', () => {
  it('mỗi Agent một dòng: model, nguồn (gói hay tự đặt), kết quả kiểm; không có API key', () => {
    const r = readAiConfig(settings({ 'ai.mode': 'apiKey', 'models.spec': 'gpt-x', 'models.build': 'claude-opus-5-5' }), 'sk-bi-mat', 'C:/c');
    expect(r.status).toMatchObject({ mode: 'apiKey', preset: 'balanced', apiKeySet: true });
    expect(r.status.agents).toHaveLength(10);
    expect(r.status.agents.find((a) => a.agent === 'spec')).toMatchObject({ model: 'gpt-x', source: 'settings', level: 'error' });
    expect(r.status.agents.find((a) => a.agent === 'build')).toMatchObject({ source: 'settings', level: 'ok', message: null });
    expect(r.status.agents.find((a) => a.agent === 'extract')).toMatchObject({ source: 'preset', level: 'ok' });
    expect(r.status.errors).toEqual(r.errors);
    expect(JSON.stringify(r.status)).not.toContain('sk-bi-mat');
  });

  it('chế độ gemini dùng GEMINI_MODEL_PRESETS, bắt buộc geminiKey và hỗ trợ chọn xen kẽ Claude/Gemini khi đủ key', () => {
    const noKey = readAiConfig(settings({ 'ai.mode': 'gemini' }), undefined, 'C:/c');
    expect(noKey.ai).toBeUndefined();
    expect(noKey.status.geminiKeySet).toBe(false);
    expect(noKey.errors.join(' ')).toContain('Gemini API key');

    const ok = readAiConfig(settings({ 'ai.mode': 'gemini' }), { gemini: 'gk-x' }, 'C:/c');
    expect(ok.ai).toEqual({ mode: 'gemini', geminiApiKey: 'gk-x', models: GEMINI_MODEL_PRESETS.balanced, cacheDir: 'C:/c' });
    expect(ok.status.geminiKeySet).toBe(true);

    const mixedNoGemini = readAiConfig(settings({ 'models.spec': 'gemini-4-hydrogen' }), { anthropic: 'sk-x' }, 'C:/c');
    expect(mixedNoGemini.ai).toBeUndefined();
    expect(mixedNoGemini.errors.join(' ')).toContain('Gemini API key');

    const mixedOk = readAiConfig(settings({ 'models.spec': 'gemini-4-hydrogen' }), { gemini: 'gk-x' }, 'C:/c');
    expect(mixedOk.ai?.models.spec).toBe('gemini-4-hydrogen');
    expect(mixedOk.ai?.geminiApiKey).toBe('gk-x');
    expect(mixedOk.ai?.apiKey).toBeUndefined();

    const geminiWithClaudeNoKey = readAiConfig(settings({ 'ai.mode': 'gemini', 'models.critic': 'claude-opus-5-5' }), { gemini: 'gk-x' }, 'C:/c');
    expect(geminiWithClaudeNoKey.ai).toBeUndefined();
    expect(geminiWithClaudeNoKey.errors.join(' ')).toContain('API key Anthropic');

    const agyOk = readAiConfig(settings({ 'ai.mode': 'antigravity' }), undefined, 'C:/c');
    expect(agyOk.errors).toEqual([]);
    expect(agyOk.ai).toEqual({ mode: 'antigravity', models: ANTIGRAVITY_MODEL_PRESETS.balanced, cacheDir: 'C:/c' });
  });
});
