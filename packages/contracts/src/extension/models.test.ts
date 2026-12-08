import { describe, expect, it } from 'vitest';
import { ANTIGRAVITY_MODEL_PRESETS, checkModels, GEMINI_MODEL_PRESETS, LLM_AGENTS, LLM_MODELS, MODEL_PRESETS, presetsForMode, providerOfModel, resolveModels, strongerModel } from './models.js';

describe('bảng năng lực model', () => {
  it('chỉ gồm ID chính xác, không hậu tố ngày', () => {
    for (const m of LLM_MODELS) expect(m.id).toMatch(/^(claude|gemini)-[a-z0-9.-]+$/);
    for (const m of LLM_MODELS) expect(m.id).not.toMatch(/-\d{8}$/);
  });

  it('mỗi gói nhanh có model cho đủ Agent dùng AI, và model đều có trong bảng', () => {
    for (const presets of [MODEL_PRESETS, GEMINI_MODEL_PRESETS, ANTIGRAVITY_MODEL_PRESETS]) {
      for (const p of Object.values(presets)) {
        expect(Object.keys(p).sort()).toEqual([...LLM_AGENTS].sort());
        expect(checkModels(p).filter((i) => i.level === 'error')).toEqual([]);
      }
    }
    expect(presetsForMode('gemini')).toBe(GEMINI_MODEL_PRESETS);
    expect(presetsForMode('antigravity')).toBe(ANTIGRAVITY_MODEL_PRESETS);
    expect(presetsForMode('subscription')).toBe(MODEL_PRESETS);
    expect(providerOfModel('gemini-4-hydrogen')).toBe('gemini');
    expect(providerOfModel('claude-sonnet-5-5')).toBe('anthropic');
    expect(providerOfModel('khong-co')).toBeNull();
  });

  it('gói Cân bằng: Opus cho Kiến trúc và Phản biện', () => {
    expect(MODEL_PRESETS.balanced.arch).toBe('claude-opus-5-5');
    expect(MODEL_PRESETS.balanced.critic).toBe('claude-opus-5-5');
    expect(MODEL_PRESETS.balanced.spec).toBe('claude-sonnet-5-5');
  });

  it('model tự đặt trong Settings thắng gói nhanh', () => {
    const m = resolveModels('saving', { build: 'claude-opus-5-5' });
    expect(m.build).toBe('claude-opus-5-5');
    expect(m.spec).toBe(MODEL_PRESETS.saving.spec);
  });

  it('model không có trong bảng là lỗi, nêu tên Agent', () => {
    const issues = checkModels({ ...MODEL_PRESETS.balanced, spec: 'gpt-x' });
    expect(issues).toContainEqual(expect.objectContaining({ agent: 'spec', level: 'error' }));
  });

  it('Phản biện trùng model với Spec chỉ cảnh báo', () => {
    const issues = checkModels({ ...MODEL_PRESETS.balanced, critic: 'claude-sonnet-5-5' });
    expect(issues).toEqual([expect.objectContaining({ agent: 'critic', level: 'warning' })]);
  });

  it('model mạnh hơn là cấp kế tiếp cùng nhà cung cấp; cấp cao nhất thì null', () => {
    expect(strongerModel('claude-haiku-5-5')).toBe('claude-sonnet-5-5');
    expect(strongerModel('claude-sonnet-5-5')).toBe('claude-opus-5-5');
    expect(strongerModel('claude-opus-5-5')).toBe('claude-fable-5-2');
    expect(strongerModel('claude-fable-5-2')).toBeNull();
    expect(strongerModel('gemini-3.5-flash-lite')).toBe('gemini-3.8-flash');
    expect(strongerModel('gemini-3.8-flash')).toBe('gemini-4-hydrogen');
    expect(strongerModel('gemini-3.6-flash')).toBe('gemini-4-hydrogen');
    expect(strongerModel('gemini-4-hydrogen')).toBe('gemini-4-neon');
    expect(strongerModel('gemini-4-neon')).toBe('gemini-4-carbon');
    expect(strongerModel('gemini-4-argon')).toBe('gemini-4-carbon');
    expect(strongerModel('gemini-4-carbon')).toBeNull();
    expect(strongerModel('khong-co')).toBeNull();
  });

  it('resolveModels theo mode gemini dùng GEMINI_MODEL_PRESETS (không ép model trả phí 0/0 vào gói nhanh)', () => {
    const paidOnly = new Set(['gemini-4-neon', 'gemini-4-argon', 'gemini-4-carbon']);
    for (const p of Object.values(GEMINI_MODEL_PRESETS)) {
      for (const model of Object.values(p)) expect(paidOnly.has(model)).toBe(false);
    }
    expect(GEMINI_MODEL_PRESETS.saving.build).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_MODEL_PRESETS.saving.critic).not.toBe(GEMINI_MODEL_PRESETS.saving.spec);
    const m = resolveModels('balanced', { build: 'claude-opus-5-5' }, 'gemini');
    expect(m.spec).toBe(GEMINI_MODEL_PRESETS.balanced.spec);
    expect(m.build).toBe('claude-opus-5-5');
  });
});

describe('AiStatus', () => {
  it('nhận trạng thái M9 với lần thử gần nhất; từ chối Agent lạ', async () => {
    const { AiStatus } = await import('./models.js');
    const base = { mode: 'subscription', preset: 'balanced', apiKeySet: false, errors: [], probe: null,
      agents: [{ agent: 'spec', model: 'claude-sonnet-5-5', source: 'preset', level: 'ok', message: null }] };
    expect(AiStatus.safeParse(base).success).toBe(true);
    expect(AiStatus.safeParse({ ...base, probe: { state: 'ok', model: 'claude-haiku-5-5', provider: 'claude-code', tokensIn: 666, tokensOut: 4, durationMs: 3585, reply: 'OK', at: '2026-12-04T01:00:00.000Z' } }).success).toBe(true);
    expect(AiStatus.safeParse({ ...base, agents: [{ ...base.agents[0], agent: 'orchestrator' }] }).success).toBe(false);
  });
});
