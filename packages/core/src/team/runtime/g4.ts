import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { G4Report } from '@aipso/contracts';
import { HDSD_SECTIONS } from '../../assemble/tasks';
import { runG3Checks } from './g3-checks';
import type { Shell } from './shell';

export { HDSD_SECTIONS };

export interface G4Options {
  /** Task tích hợp: thêm health (bật DB, chạy backend) và kiểm docs/HDSD.md đủ mục. */
  integration: boolean;
  logDir: string;
  signal?: AbortSignal;
  healthTimeoutMs?: number;
  pollMs?: number;
}

/** Mục HDSD còn thiếu: tìm tiêu đề markdown (##, ###) có chứa tên mục, không phân biệt hoa thường. */
export function hdsdMissing(dir: string): string[] {
  const file = join(dir, 'docs', 'HDSD.md');
  const heads = existsSync(file) ? [...readFileSync(file, 'utf8').matchAll(/^#{1,4}\s+(.+)$/gm)].map((m) => m[1]!.toLowerCase()) : [];
  return HDSD_SECTIONS.filter((s) => !heads.some((h) => h.includes(s.toLowerCase())));
}

/**
 * Cổng G4 sau mỗi phần build (spec mục 6.2): lint, typecheck, build, test; tích hợp thêm health có PostgreSQL và HDSD.
 * Không cài lại thư viện (khung đã qua G3). Chỉ tích hợp mới kiểm Docker và cổng (qua bước health).
 */
export async function runG4(dir: string, shell: Shell, o: G4Options): Promise<G4Report> {
  const steps = await runG3Checks(dir, shell, {
    only: o.integration ? ['lint', 'typecheck', 'build', 'test', 'health'] : ['lint', 'typecheck', 'build', 'test'],
    logDir: o.logDir,
    signal: o.signal,
    healthTimeoutMs: o.healthTimeoutMs,
    pollMs: o.pollMs,
  });
  const missing = o.integration ? hdsdMissing(dir) : [];
  const want = o.integration ? 5 : 4;
  return { passed: steps.length === want && steps.every((s) => s.ok) && !missing.length, steps, hdsdMissing: missing };
}
