import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LlmCallRecord, modelInfo, STORE_PATHS, type LlmAgent, type UsageLimits, type UsageReport } from '@aipso/contracts';
import { AipsoStore } from '../store/aipso-store.js';

export type { UsageLimits };
export type CallRow = { project: string; rec: LlmCallRecord };

/** Đọc mọi runs/<id>/calls.jsonl của các dự án; dòng hỏng và thư mục không còn thì bỏ qua. */
export async function readCalls(projects: { name: string; dir: string }[]): Promise<CallRow[]> {
  const rows: CallRow[] = [];
  for (const p of projects) {
    const root = new AipsoStore(p.dir).root;
    const runs = await readdir(join(root, 'runs')).then((x) => x.sort(), () => [] as string[]);
    for (const id of runs) {
      const text = await readFile(join(root, STORE_PATHS.calls(id)), 'utf8').catch(() => '');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const r = LlmCallRecord.safeParse(JSON.parse(line));
          if (r.success) rows.push({ project: p.name, rec: r.data });
        } catch {
          /* dòng hỏng */
        }
      }
    }
  }
  return rows;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Ngày theo giờ máy (người dùng ở Việt Nam thấy đúng ngày của mình). */
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Chi phí theo giá LLM_MODELS; chỉ lời gọi qua API key mới tính tiền theo token. null = không tính tiền theo token. */
export function costOf(r: LlmCallRecord): number | null {
  if (r.provider !== 'anthropic' && r.provider !== 'gemini') return null;
  const m = modelInfo(r.model);
  if (!m) return null;
  return (r.tokensIn * m.usdInPerM + r.tokensOut * m.usdOutPerM) / 1_000_000;
}
const addUsd = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
const desc = <T extends { tokens: number }>(xs: T[]) => xs.sort((a, b) => b.tokens - a.tokens);

/** Số liệu M7 (UC-11): tháng này, 31 ngày gần nhất, theo model, Agent, dự án; mức dùng so với hạn mức. */
export function aggregateUsage(rows: CallRow[], now: Date, limits: UsageLimits): UsageReport {
  const monthKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const month = { label: `${pad(now.getMonth() + 1)}/${now.getFullYear()}`, tokensIn: 0, tokensOut: 0, tokens: 0, calls: 0, cacheHits: 0, usd: null as number | null };
  const days = new Map<string, number>();
  for (let i = 30; i >= 0; i--) days.set(dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)), 0);
  const byModel = new Map<string, { tokens: number; usd: number | null }>();
  const byAgent = new Map<LlmAgent, number>();
  const byProject = new Map<string, number>();
  const sources = { subscription: false, apiKey: false };

  for (const { project, rec } of rows) {
    const at = new Date(rec.at);
    const tokens = rec.tokensIn + rec.tokensOut;
    const day = dayOf(at);
    if (days.has(day)) days.set(day, days.get(day)! + tokens);
    if (day.slice(0, 7) !== monthKey) continue;
    const usd = costOf(rec);
    month.tokensIn += rec.tokensIn;
    month.tokensOut += rec.tokensOut;
    month.tokens += tokens;
    month.calls += 1;
    if (rec.cacheHit) month.cacheHits += 1;
    month.usd = addUsd(month.usd, usd);
    const m = byModel.get(rec.model) ?? { tokens: 0, usd: null };
    byModel.set(rec.model, { tokens: m.tokens + tokens, usd: addUsd(m.usd, usd) });
    byAgent.set(rec.agent, (byAgent.get(rec.agent) ?? 0) + tokens);
    byProject.set(project, (byProject.get(project) ?? 0) + tokens);
    if (rec.provider === 'anthropic' || rec.provider === 'gemini') sources.apiKey = true;
    else sources.subscription = true;
  }

  const parts: number[] = [];
  if (limits.monthlyTokens > 0) parts.push((month.tokens / limits.monthlyTokens) * 100);
  if (limits.monthlyUsd > 0) parts.push(((month.usd ?? 0) / limits.monthlyUsd) * 100);
  const percent = parts.length ? Math.round(Math.max(...parts) * 10) / 10 : null;
  const level = percent === null ? 'none' : percent >= 100 ? 'over' : limits.warnPercent > 0 && percent >= limits.warnPercent ? 'warn' : 'ok';

  return {
    month,
    days: [...days].map(([date, tokens]) => ({ date, tokens })),
    byModel: desc([...byModel].map(([model, v]) => ({ model, ...v }))),
    byAgent: desc([...byAgent].map(([agent, tokens]) => ({ agent, tokens }))),
    byProject: desc([...byProject].map(([project, tokens]) => ({ project, tokens }))),
    sources,
    limit: { ...limits, percent, level },
  };
}

/** Hết hạn mức và người dùng chọn tạm dừng: không cho chạy mới (UC-11 3a, UC-04 6a). */
export const blocksNewRun = (r: UsageReport) => r.limit.level === 'over' && r.limit.onLimit === 'pause';
