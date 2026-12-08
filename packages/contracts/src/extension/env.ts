import { z } from 'zod';
import type { PipelineStep } from './steps.js';

export const EnvToolId = z.enum(['editor', 'node', 'git', 'claude', 'ai', 'docker', 'browser', 'ram', 'disk', 'github']);
export type EnvToolId = z.infer<typeof EnvToolId>;

export const EnvStatus = z.enum(['ok', 'missing', 'warn', 'optional']);
export type EnvStatus = z.infer<typeof EnvStatus>;

export const EnvCheck = z.object({
  id: EnvToolId,
  label: z.string(),
  required: z.string(),
  found: z.string().nullable(),
  status: EnvStatus,
  installable: z.boolean(),
  hint: z.string().nullable(),
});
export type EnvCheck = z.infer<typeof EnvCheck>;

export const EnvReport = z.object({ checkedAt: z.iso.datetime(), checks: z.array(EnvCheck) });
export type EnvReport = z.infer<typeof EnvReport>;

/** Bước nào chạy được với môi trường hiện tại. Docker chưa chạy thì dừng trước bước dựng khung. */
export function canStartStep(report: EnvReport, step: PipelineStep): boolean {
  const status = (id: EnvToolId) => report.checks.find((c) => c.id === id)?.status ?? 'missing';
  // Cần AI dùng được, và Claude Code đã cài (trừ khi chế độ AI không dùng Claude Code nên claude là 'optional').
  const claudeOk = status('claude') === 'ok' || status('claude') === 'optional';
  if (!claudeOk || status('ai') !== 'ok') return false;
  if (step === 'analyze' || step === 'design') return true;
  if (status('docker') !== 'ok') return false;
  if (step === 'scaffold') return true;
  return status('ram') !== 'missing';
}
