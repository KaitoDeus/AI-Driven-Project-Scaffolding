import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findCombo } from '@aipso/blueprint';
import { ARTIFACT_PATHS, G3_STEP_LABEL, G3Report, type G3Fix, type G3Step, type ScaffoldReport } from '@aipso/contracts';
import { loadComposedPack } from '../../packs';
import { sha256, stableJson } from '../../util';
import type { CodeAgent } from '../runtime/code-agent';
import { applyPatch, diffSnapshots, fixViolations, parseFixVerdict, restore, snapshot, type FileChange } from '../runtime/fix-guard';
import { G3Blocked, runG3Checks } from '../runtime/g3-checks';
import type { Shell } from '../runtime/shell';
import { AiUnavailableError, AwaitUserError, type AgentContext, type TeamTask } from '../types';
import type { TeamInput } from './analysis';
import { AIPSO_TEMPLATE_TAG } from './build';

/** Phần chạy thật mà runner tiêm vào (test dùng bản giả). */
export interface G3Runtime {
  shell: Shell;
  /** Không có thì G3 chỉ kiểm, không sửa. */
  codeAgent?: CodeAgent;
  /** Thư mục dự án (khung nằm ở <projectDir>/<scaffold.outDir>). */
  projectDir: string;
  /** Thư mục .aipso của dự án: bản vá, log từng bước. */
  aipsoDir: string;
  fixModel?: string;
  /** Model dùng khi Agent tổng leo thang (FR-43, nấc stronger-model). */
  strongerModel?: string;
}

/** Vòng sửa bằng model của Agent sửa khung; "Agent tự quyết" thêm 1 vòng bằng model mạnh hơn (FR-43) rồi mới dừng. */
export const MAX_FIX_ROUNDS = 2;
const FIX_TIMEOUT_MS = 20 * 60_000;
const FIX_ALLOW = ['Read', 'Glob', 'Grep', 'Edit', 'Bash(npm run lint:*)', 'Bash(npm run typecheck:*)', 'Bash(npm run build:*)', 'Bash(npm test:*)'];
const FIX_DENY = [
  'Edit(docs/**)', 'Edit(acceptance/**)', 'Edit(CONSTITUTION.md)', 'Edit(PROMPT.md)', 'Edit(backend/prisma/schema.prisma)',
  'Edit(.aipso/**)', 'Edit(node_modules/**)', 'Edit(**/dist/**)', 'Edit(**/generated/**)',
  'Bash(npm install:*)', 'Bash(npm i:*)', 'Bash(npx prisma migrate reset:*)',
];
/**
 * File stack do bộ sinh của AIPSO viết (không phụ thuộc nghiệp vụ): lỗi ở đây là lỗi mẫu của AIPSO như file stack pack,
 * không mở phiếu cho Thiết kế module (Agent đó không sửa được).
 */
const STACK_RENDERED = new Set([
  'package.json', 'frontend/package.json', 'backend/package.json', '.claude/settings.json',
  'backend/src/app.module.ts', 'backend/src/config/app-config.ts', 'frontend/src/styles/index.css',
  // File môi trường (cổng, biến env) do stack pack sinh: Thiết kế không sửa được, không mở phiếu (L-12).
  'docker-compose.yml', 'scripts/doctor.config.json', '.env', '.env.example', 'backend/.env', 'backend/.env.example', 'frontend/.env', 'frontend/.env.example',
]);
const BEGIN = '<!-- G3:BEGIN -->';
const END = '<!-- G3:END -->';

/** Khóa của một bản khung theo nội dung file (contentHash): bản vá lưu theo khóa này, khung dựng lại y hệt thì áp lại được. */
export function scaffoldKey(s: ScaffoldReport): string {
  return (s.contentHash ?? sha256(stableJson(s))).slice(0, 8);
}

/** Đường dẫn trong khung lấy từ stack pack (file tĩnh và mẫu .eta): lỗi ở đây là lỗi mẫu của AIPSO. */
export function templatePaths(packsDir?: string): Set<string> {
  const pack = loadComposedPack(findCombo('react', 'nestjs').packId, packsDir);
  return new Set(pack.files.map((f) => (f.path === 'STRUCTURE.md' ? 'docs/STRUCTURE.md' : f.path)));
}

/** Mục "Chạy thử khung (G3)" trong BAO-CAO-KHUNG.md, giữa hai dấu mốc (ghi lại được khi G3 chạy lại). */
export function upsertG3Section(md: string, r: G3Report): string {
  const fixRows = r.fixes.flatMap((f) =>
    f.files.map((x) => `| ${f.round} | \`${x.path}\` | ${x.origin === 'template' ? `${AIPSO_TEMPLATE_TAG} mẫu stack pack` : 'sinh từ thiết kế (đã mở phiếu)'} | ${f.reverted ? `Hoàn tác: ${f.reverted}` : 'Giữ'} |`),
  );
  const section = [
    BEGIN,
    '## Chạy thử khung (G3)',
    '',
    `Kết quả: **${r.status === 'passed' ? 'Đạt' : 'Chưa đạt'}** · ${r.rounds} vòng sửa của Agent sửa khung${r.patchesApplied.length ? ` · áp lại ${r.patchesApplied.length} bản vá đã lưu` : ''}.`,
    '',
    '| Bước | Kết quả | Thời gian |',
    '|---|---|---|',
    ...r.steps.map((s) => `| ${G3_STEP_LABEL[s.id]} | ${s.ok ? 'Đạt' : 'Lỗi'} | ${(s.ms / 1000).toFixed(1)} giây |`),
    ...(fixRows.length ? ['', '| Vòng | File Agent sửa | Nguồn | Xử lý |', '|---|---|---|---|', ...fixRows] : []),
    ...(r.designIssue ? ['', `Lỗi do thiết kế, đã gửi phiếu cho Thiết kế module: ${r.designIssue}`] : []),
    END,
  ].join('\n');
  const start = md.indexOf(BEGIN);
  const stop = md.indexOf(END);
  if (start >= 0 && stop > start) return md.slice(0, start) + section + md.slice(stop + END.length);
  return `${md.trimEnd()}\n\n${section}\n`;
}

function lastLines(file: string, fallback: string, n = 80): string {
  try {
    return readFileSync(file, 'utf8').split(/\r?\n/).slice(-n).join('\n');
  } catch {
    return fallback;
  }
}

function fixPrompt(step: G3Step, log: string): string {
  return [
    'Bạn là Agent sửa khung của AIPSO. Khung project trong thư mục này chưa qua cổng G3.',
    `Bước lỗi: ${G3_STEP_LABEL[step.id]} (lệnh của bước này trong package.json gốc).`,
    'Log lỗi (dòng cuối):',
    '```',
    log,
    '```',
    'Yêu cầu:',
    '- Tìm nguyên nhân gốc và sửa file khung hoặc file cấu hình cho bước này đạt. Sửa ít nhất có thể, không viết chức năng nghiệp vụ.',
    '- KHÔNG sửa docs/, acceptance/, CONSTITUTION.md, PROMPT.md, backend/prisma/schema.prisma. KHÔNG cài thêm gói, KHÔNG đổi phiên bản thư viện trong package.json, KHÔNG chạy db:reset.',
    '- Nếu lỗi nằm ở thiết kế (tài liệu docs/ mâu thuẫn, thiếu endpoint, sai tên) thì không vá, ghi vào designIssue.',
    '- Sửa xong chạy lại đúng lệnh của bước lỗi để kiểm.',
    'Kết thúc câu trả lời bằng MỘT dòng JSON duy nhất: {"fixed":["đường/dẫn"],"designIssue":null} hoặc {"fixed":[],"designIssue":"mô tả lỗi thiết kế"}.',
  ].join('\n');
}

const failed = (steps: G3Step[]) => steps.length < 6 || steps.some((s) => !s.ok);

/**
 * Việc G3 chạy thật (UC-18) và Agent sửa khung (UC-24, FR-57): chạy 6 bước trên khung; lỗi thì Claude Code sửa trong
 * phạm vi quyền, kiểm diff bằng code, tối đa 2 vòng, chạy lại từ lint. Vòng sửa nằm trong việc này nên đồ thị không vòng.
 */
export function g3Task(input: Pick<TeamInput, 'runMode'>, rt: G3Runtime, o: { templatePaths?: Set<string>; packsDir?: string } = {}): TeamTask<G3Report> {
  return {
    id: 'g3',
    agent: 'validator',
    step: 'scaffold',
    userInput: { runMode: input.runMode },
    inputs: ['scaffold'],
    output: { kind: 'g3', path: ARTIFACT_PATHS.g3, schema: G3Report },
    gateId: 'G3',
    gate: (r) => (r.status === 'passed' ? [] : r.steps.filter((s) => !s.ok).map((s) => `[G3] ${G3_STEP_LABEL[s.id]} lỗi: ${s.tail.split('\n').filter(Boolean).at(-1) ?? ''}`)),
    run: async (ctx: AgentContext) => {
      const sc = ctx.inputs.scaffold as ScaffoldReport;
      const khung = join(rt.projectDir, sc.outDir);
      const key = scaffoldKey(sc);
      const fixDir = join(rt.aipsoDir, 'design', 'g3-fixes');
      const logDir = join(rt.aipsoDir, 'runs', ctx.runId, 'g3');
      const templates = o.templatePaths ?? templatePaths(o.packsDir);
      const check = async (from?: 'lint') => {
        try {
          return await runG3Checks(khung, rt.shell, { from, logDir, signal: ctx.signal });
        } catch (e) {
          if (e instanceof G3Blocked) throw new AwaitUserError('M3', e.message);
          throw e;
        }
      };

      // Khung mới chưa có .env (doctor --fix chưa chạy): chép giá trị dev từ .env.example, giữ .env người dùng đã có.
      if (!existsSync(join(khung, '.env')) && existsSync(join(khung, '.env.example'))) copyFileSync(join(khung, '.env.example'), join(khung, '.env'));

      // Bản vá lưu từ lần trước cho đúng bản khung này: áp trước, chỉ gọi AI khi vẫn lỗi.
      const patchesApplied: string[] = [];
      const saved = existsSync(fixDir) ? readdirSync(fixDir).filter((n) => n.startsWith(`${key}-`) && n.endsWith('.json')) : [];
      const order = (n: string) => Number(/-(\d+)\.json$/.exec(n)?.[1] ?? 0);
      if (saved.length) {
        for (const f of saved.sort((a, b) => order(a) - order(b))) {
          if (applyPatch(khung, JSON.parse(readFileSync(join(fixDir, f), 'utf8')) as FileChange[])) patchesApplied.push(f);
        }
      }

      let steps = await check();
      const fixes: G3Fix[] = [];
      /** Bản vá của các vòng hợp lệ: chỉ lưu khi G3 đạt (không giữ bản vá dẫn tới khung vẫn lỗi). */
      const pending: FileChange[][] = [];
      let designIssue: string | null = null;
      let rounds = 0;
      const maxRounds = input.runMode === 'auto' ? MAX_FIX_ROUNDS + 1 : MAX_FIX_ROUNDS;
      while (failed(steps) && rt.codeAgent && rounds < maxRounds && !designIssue) {
        rounds++;
        const bad = steps.at(-1)!;
        const before = snapshot(khung);
        const runModel = async (model: string | undefined) => rt.codeAgent!.run({
          cwd: khung,
          prompt: fixPrompt(bad, lastLines(join(logDir, `${bad.id}.log`), bad.tail)),
          allow: FIX_ALLOW,
          deny: FIX_DENY,
          model,
          timeoutMs: FIX_TIMEOUT_MS,
          signal: ctx.signal,
        });
        const preferred = rounds > MAX_FIX_ROUNDS || ctx.level === 'stronger-model' ? (rt.strongerModel ?? rt.fixModel) : rt.fixModel;
        let res = await runModel(preferred);
        ctx.usage?.(res.tokensIn - res.cacheReadTokens, res.tokensOut);
        if (ctx.signal?.aborted) throw new Error('Đã hủy G3 theo yêu cầu.');
        if (res.unavailable && preferred && preferred !== rt.fixModel) {
          // Model leo nấc chưa mở quyền (vd. Free Tier): lùi về model chính của G3.
          res = await runModel(rt.fixModel);
          ctx.usage?.(res.tokensIn - res.cacheReadTokens, res.tokensOut);
          if (ctx.signal?.aborted) throw new Error('Đã hủy G3 theo yêu cầu.');
        }
        if (res.unavailable) throw new AiUnavailableError(res.unavailable);
        if (res.limited) {
          throw new AiUnavailableError(
            res.limitKind === 'rate'
              ? 'AI đang giới hạn tốc độ (429) khi Agent sửa khung đang chạy. Chờ ít phút rồi bấm Chạy tiếp.'
              : 'Hết hạn mức gói Claude khi Agent sửa khung đang chạy. Chờ mở lại rồi bấm Chạy tiếp.',
          );
        }
        const changes = diffSnapshots(before, snapshot(khung));
        const files = changes.map((c) => ({ path: c.path, origin: templates.has(c.path) || STACK_RENDERED.has(c.path) ? ('template' as const) : ('design' as const) }));
        const summary = res.text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('{'))?.slice(0, 200) ?? '';
        const violations = fixViolations(changes);
        if (violations.length) {
          // Kiểm diff bằng code, không chỉ tin quyền của Claude Code: chạm file cấm thì bỏ cả vòng.
          restore(khung, changes);
          fixes.push({ round: rounds, files, summary, reverted: violations.join('; ') });
          continue;
        }
        fixes.push({ round: rounds, files, summary, reverted: null });
        if (changes.length) pending.push(changes);
        const verdict = parseFixVerdict(res.text);
        if (verdict.designIssue) {
          designIssue = verdict.designIssue;
          ctx.openTicket({ artifact: 'design', severity: 'critical', title: 'Khung chưa qua G3 vì lỗi thiết kế', detail: `${G3_STEP_LABEL[bad.id]}: ${verdict.designIssue}` });
          break;
        }
        const fromDesign = files.filter((f) => f.origin === 'design');
        if (fromDesign.length) {
          ctx.openTicket({
            artifact: 'design',
            severity: 'major',
            title: 'Agent sửa khung phải sửa file sinh từ thiết kế',
            detail: `Bước ${G3_STEP_LABEL[bad.id]} lỗi; đã sửa tại khung: ${fromDesign.map((f) => f.path).join(', ')}. Sửa tại nguồn để lần dựng khung sau không lỗi lại.`,
          });
        }
        steps = [...steps.filter((s) => s.id === 'install'), ...(await check('lint'))];
      }

      const report: G3Report = { status: failed(steps) ? 'failed' : 'passed', rounds, steps, fixes, patchesApplied, designIssue };
      if (report.status === 'passed' && pending.length) {
        // Đánh số tiếp theo bản đã có của cùng khóa: không ghi đè bản vá cũ.
        mkdirSync(fixDir, { recursive: true });
        let next = Math.max(0, ...saved.map(order));
        for (const p of pending) writeFileSync(join(fixDir, `${key}-${++next}.json`), JSON.stringify(p), 'utf8');
      }
      const bao = join(khung, 'BAO-CAO-KHUNG.md');
      if (existsSync(bao)) writeFileSync(bao, upsertG3Section(readFileSync(bao, 'utf8'), report), 'utf8');
      if (report.status === 'passed' && existsSync(join(khung, '.git'))) {
        await rt.shell.run('git', ['add', '-A'], { cwd: khung, timeoutMs: 60_000 });
        await rt.shell.run('git', ['commit', '-q', '-m', 'chore: khung qua G3'], { cwd: khung, timeoutMs: 60_000 });
      }
      // Hết vòng sửa: dừng kèm log thay vì để Agent tổng chạy lại cả G3 (cài lại thư viện) nhiều lần.
      if (report.status === 'failed' && !designIssue && rt.codeAgent && rounds >= maxRounds) {
        throw new AwaitUserError('M3', `Khung chưa qua G3 sau ${rounds} vòng sửa. Xem mục "Chạy thử khung (G3)" trong BAO-CAO-KHUNG.md và log, sửa rồi bấm Chạy tiếp để thử lại.`);
      }
      return report;
    },
  };
}
