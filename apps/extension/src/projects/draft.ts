import { LLM_AGENTS, modelInfo, ModelPreset, NewProjectForm, presetsForMode, type AgentModels, type AiMode } from '@aipso/contracts';

/** Ô tick Agent ở M1: thiếu hoặc sai kiểu thì bật (giữ chất lượng như trước). */
function agentsOf(v: unknown): { accept: boolean; critic: boolean; ux: boolean } {
  const a = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { accept: a.accept !== false, critic: a.critic !== false, ux: a.ux !== false };
}

export type DraftResult = { ok: true; form: NewProjectForm } | { ok: false; errors: Record<string, string> };

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Ô số: trống = null (không giới hạn); có chữ hoặc ≤ 0 = lỗi. */
function optionalInt(v: unknown): number | null | 'bad' {
  const s = str(v).trim();
  if (!s) return null;
  if (!/^\d+$/.test(s) || Number(s) <= 0) return 'bad';
  return Number(s);
}

const FIELD: Record<string, string> = { 'topic.name': 'name', 'topic.description': 'description', dir: 'dir', 'source.paths': 'docs', 'source.system': 'system' };

/**
 * Bản nháp M1 → NewProjectForm đã kiểm. Thư mục và tài liệu lấy từ giá trị extension giữ (chọn qua hộp thoại của editor),
 * không tin đường dẫn webview gửi lên.
 */
export function formFromDraft(d: Record<string, unknown>, dir: string | null, docs: string[], aiMode: AiMode = 'subscription'): DraftResult {
  const errors: Record<string, string> = {};
  const budgetTokens = optionalInt(d.budgetTokens);
  const budgetMinutes = optionalInt(d.budgetMinutes);
  if (budgetTokens === 'bad') errors.budgetTokens = 'Nhập số nguyên dương hoặc để trống (không giới hạn)';
  if (budgetMinutes === 'bad') errors.budgetMinutes = 'Nhập số phút nguyên dương hoặc để trống (không giới hạn)';

  const preset = ModelPreset.catch('balanced').parse(d.preset);
  const baseModels = presetsForMode(aiMode)[preset];
  const picked = (d.models && typeof d.models === 'object' ? d.models : {}) as Record<string, unknown>;
  const models: Partial<AgentModels> = {};
  for (const agent of LLM_AGENTS) {
    const m = str(picked[agent]).trim() || baseModels[agent];
    if (!modelInfo(m)) errors[`models.${agent}`] = `Model "${m}" không có trong bảng năng lực`;
    else if (m !== baseModels[agent]) models[agent] = m;
  }

  const kind = d.sourceKind === 'docs' ? 'docs' : 'knowledge';
  const wishes = wishesOf(d.skillWishes).skillWishes ?? [];
  if (wishes.length > 10) errors.skillWishes = 'Tối đa 10 ý, mỗi dòng một ý';
  const candidate = {
    topic: { name: str(d.name).trim(), description: str(d.description).trim(), uiStyle: d.uiStyle, autoUi: d.autoUi === true, ...wishesOf(d.skillWishes) },
    source: kind === 'docs' ? { kind, paths: docs } : { kind, system: str(d.system).trim() },
    dir: dir ?? '',
    run: { runMode: d.runMode === 'review' ? 'review' : 'auto', budgetTokens: budgetTokens === 'bad' ? null : budgetTokens, budgetMinutes: budgetMinutes === 'bad' ? null : budgetMinutes, workers: Number(str(d.workers) || 3), buildAfterScaffold: d.buildAfterScaffold === true, agents: agentsOf(d.agents), askLevel: d.askLevel === 'advanced' ? 'advanced' : 'basic' },
    preset,
    models,
  };
  const r = NewProjectForm.safeParse(candidate);
  if (!r.success) {
    for (const i of r.error.issues) {
      const key = FIELD[i.path.join('.')] ?? i.path.join('.');
      if (key === 'name') errors.name ??= i.message;
      else if (key === 'description') errors.description ??= 'Mô tả ngắn cần 10–4000 ký tự';
      else if (key === 'dir') errors.dir ??= 'Chọn thư mục dự án';
      else if (key === 'docs') errors.docs ??= 'Chọn ít nhất một tài liệu yêu cầu';
      else errors[key] ??= i.message;
    }
  }
  if (Object.keys(errors).length || !r.success) return { ok: false, errors };
  return { ok: true, form: r.data };
}

/** Ô "Skill muốn thêm" ở M1: mỗi dòng một ý (2–120 ký tự), bỏ dòng trống và dòng trùng. Không có ý nào thì không ghi. */
export function wishesOf(raw: unknown): { skillWishes?: string[] } {
  const list = [...new Set(String(raw ?? '').split(/\r?\n/).map((l) => l.trim().slice(0, 120)).filter((l) => l.length >= 2))];
  return list.length ? { skillWishes: list } : {};
}
