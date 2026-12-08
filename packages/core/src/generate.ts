import { DOMAIN_SKILL, renderDomainSkill } from './render/domain-skill';
import type { Blueprint } from '@aipso/blueprint';
import { Eta } from 'eta';
import { buildTasks, type Task } from './assemble/tasks';
import { renderPrompt, renderTasks, renderTesting } from './assemble/prompt';
import { loadComposedPack, type ComposedPack } from './packs';
import {
  renderApi, renderArchitecture, renderClaude, renderDatabase, renderDesign, renderFrontend, renderReadme, renderRequirements, renderStack,
} from './render/docs';
import { renderProjectFiles } from './render/project';
import { compileTests, computeLock } from './tests/compiler';
import { renderScaffoldS1 } from './scaffold/s1';
import { normalizeText, stableJson, table, withBom } from './util';
import { summarize, validateBlueprint, validatePackage, type ValidationReport } from './validate';

export interface GenerateResult {
  files: Map<string, string>;
  tasks: Task[];
  pack: ComposedPack;
  report: ValidationReport;
}

const eta = new Eta({ autoEscape: false, autoTrim: false, useWith: false });

function versionNotesMd(pack: ComposedPack, layerId: string): string {
  const notes = pack.versionNotes[layerId] ?? [];
  if (!notes.length) return 'Không có lưu ý riêng – xem `docs/STACK.md`.';
  return table(['Chủ đề', 'SAI', 'ĐÚNG'], notes.map((n) => [n.topic, n.wrong, n.right]));
}

/**
 * Sinh toàn bộ gói ngữ cảnh từ Blueprint đã khóa stack. Tất định: cùng input → cùng output.
 * Không gọi LLM – Renderer, Test Compiler, Assembler, Validator đều là template/rule.
 */
export function generatePackage(bp: Blueprint, opts: { packsDir?: string } = {}): GenerateResult {
  if (!bp.stack.locked) throw new Error('Stack chưa khóa (R-LOCK-2)');
  const pack = loadComposedPack(bp.stack.packId, opts.packsDir);
  const tasks = buildTasks(bp, pack);
  const it = { bp, pack, pageGroups: [...new Set(bp.pages.filter((p) => p.group !== 'core').map((p) => p.group))] };

  const files = new Map<string, string>();

  // 1. File của Stack Pack (static + template), chèn "Lưu ý phiên bản" vào skill
  for (const f of pack.files) {
    let content = f.template ? eta.renderString(f.content, it) : f.content;
    if (content.includes('<!-- VERSION_NOTES -->')) {
      const layer = pack.layerManifests.find((m) => m.id === f.layer);
      const ids = layer ? [layer.id] : [];
      if (f.layer === 'be-nestjs') ids.push('db-postgres-prisma');
      content = content.replace('<!-- VERSION_NOTES -->', ids.map((id) => versionNotesMd(pack, id)).join('\n\n'));
    }
    const target = f.path === 'STRUCTURE.md' ? 'docs/STRUCTURE.md' : f.path;
    files.set(target, content);
  }

  // 1b. Quyết định kiến trúc của Agent Kiến trúc (ADR) đứng đầu sổ quyết định
  if (bp.architecture && files.has('DECISIONS.md')) {
    const [head, ...rest] = files.get('DECISIONS.md')!.split('\n## ');
    const adr = bp.architecture.adr.replace(/^# /gm, '### ');
    files.set('DECISIONS.md', [head!.trimEnd(), '', '## Quyết định kiến trúc (ADR, Agent Kiến trúc ghi)', '', adr, '', ...rest.map((r) => `## ${r}`)].join('\n'));
  }

  // 2. Tài liệu sinh từ Blueprint
  const ctx = { bp, pack };
  files.set('README.md', renderReadme(ctx));
  files.set('CLAUDE.md', renderClaude(ctx));
  files.set('docs/REQUIREMENTS.md', renderRequirements(ctx));
  files.set('docs/ARCHITECTURE.md', renderArchitecture(ctx));
  files.set('docs/STACK.md', renderStack(ctx));
  files.set('docs/DATABASE.md', renderDatabase(ctx));
  files.set('docs/API.md', renderApi(ctx));
  files.set('docs/FRONTEND.md', renderFrontend(ctx));
  files.set('docs/DESIGN.md', renderDesign(ctx));
  files.set('docs/TESTING.md', renderTesting(bp, pack, tasks));
  files.set('docs/TASKS.md', renderTasks(tasks));
  files.set('PROMPT.md', renderPrompt(bp, pack, tasks));

  // 3. File cấu hình + code khung + bộ test
  if (pack.scaffold === 's1') for (const [p, c] of renderScaffoldS1(bp, pack)) files.set(p, c);
  for (const [p, c] of renderProjectFiles(bp, pack)) files.set(p, c);
  for (const [p, c] of compileTests(bp, pack).files) files.set(p, c);
  // Skill nghiệp vụ riêng của đề (quy tắc BR-, vòng đời ST-); đề không có quy tắc thì không có.
  const domainSkill = renderDomainSkill(bp);
  if (domainSkill) files.set(`.claude/skills/${DOMAIN_SKILL}/SKILL.md`, domainSkill);


  // 3b. Chặn sửa tài liệu đặc tả nhưng vẫn cho tick docs/TASKS.md (deny luôn thắng allow nên phải liệt kê từng file)
  const settings = JSON.parse(files.get('.claude/settings.json')!) as { permissions: { allow: string[]; deny: string[] } };
  const docDeny = [...files.keys()].filter((p) => p.startsWith('docs/') && p !== 'docs/TASKS.md').sort().map((p) => `Edit(${p})`);
  settings.permissions.deny = settings.permissions.deny.flatMap((d) => (d === 'Edit(docs/**)' ? docDeny : [d]));
  // Skill của khung (pack, nghiệp vụ, skills.sh) là chỉ dẫn đã kiểm: Coding Agent dùng, không tự sửa.
  if (!settings.permissions.deny.includes('Edit(.claude/skills/**)')) settings.permissions.deny.push('Edit(.claude/skills/**)');
  files.set('.claude/settings.json', stableJson(settings));

  // 4. Chuẩn hóa (LF, không BOM) rồi mới tính checksum test
  const normalized = new Map<string, string>();
  for (const p of [...files.keys()].sort()) normalized.set(p, p.endsWith('.json') ? files.get(p)! : withBom(p, normalizeText(files.get(p)!)));
  normalized.set('acceptance/.lock', computeLock(normalized));

  // 5. Validate
  const issues = [...validateBlueprint(bp), ...validatePackage(normalized, tasks, bp, pack)];
  const report = summarize(issues, {
    files: normalized.size,
    requirements: bp.requirements.length,
    endpoints: bp.endpoints.length,
    pages: bp.pages.length,
    tests: bp.tests.length,
    tasks: tasks.length,
    promptTokensApprox: Math.ceil((normalized.get('PROMPT.md') ?? '').length / 3.5),
  });
  return { files: normalized, tasks, pack, report };
}
