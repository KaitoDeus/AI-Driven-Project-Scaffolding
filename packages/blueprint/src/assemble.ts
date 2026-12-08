import type { z } from 'zod';
import { findCombo } from './catalog';
import { DataDesign, InterfaceDesign, ProjectInput, RequirementAnalysis, TestPlan } from './partials';
import { Blueprint, type ArchitectureChoice, type BusinessRule, type Clarification, type DesignTheme, type Lifecycle, type NfrTrace, type RoadmapPlan, type RuntimeConfig } from './schema';

export interface BlueprintParts {
  input: ProjectInput;
  analysis: z.input<typeof RequirementAnalysis>;
  answers: Record<string, string>;
  data: z.input<typeof DataDesign>;
  iface: z.input<typeof InterfaceDesign>;
  tests: z.input<typeof TestPlan>;
  packVersion: string;
  /** Đội Agent extension: kiến trúc đã chọn, cấu hình từ NFR, vòng đời trạng thái. */
  extra?: { architecture?: ArchitectureChoice; runtimeConfig?: z.input<typeof RuntimeConfig>; nfrTrace?: NfrTrace[]; lifecycles?: Lifecycle[]; roadmap?: RoadmapPlan[]; businessRules?: BusinessRule[] };
  /** Giao diện đã duyệt ở M11: thay token của preset. */
  theme?: DesignTheme;
}

/** Ghép đầu ra các Agent thành một Blueprint duy nhất, đã khóa stack (R-LOCK-2). */
export function assembleBlueprint(parts: BlueprintParts): Blueprint {
  const analysis = RequirementAnalysis.parse(parts.analysis);
  const combo = findCombo(parts.input.frontend, parts.input.backend);
  const clarifications: Clarification[] = analysis.clarifications.map((c) => ({
    ...c,
    answer: parts.answers[c.id] ?? c.default,
  }));
  return Blueprint.parse({
    schemaVersion: 1,
    project: {
      name: parts.input.name,
      slug: analysis.project.slug,
      type: analysis.project.type,
      language: 'vi',
      summary: analysis.project.summary,
      goal: analysis.project.goal,
      outOfScope: analysis.project.outOfScope,
    },
    stack: {
      frontend: combo.frontend,
      backend: combo.backend,
      packId: combo.packId,
      packVersion: parts.packVersion,
      locked: true,
    },
    design: { preset: parts.input.stylePreset, notes: [], ...(parts.theme ? { theme: parts.theme } : {}) },
    clarifications,
    roles: analysis.roles,
    requirements: analysis.requirements,
    nonFunctional: analysis.nonFunctional,
    modules: analysis.modules,
    ...DataDesign.parse(parts.data),
    ...InterfaceDesign.parse(parts.iface),
    // Test Agent tắt → không có test (TestPlan của Agent vẫn đòi ≥ 1 test khi bật)
    ...(parts.tests.tests.length ? TestPlan.parse(parts.tests) : { tests: [] }),
    ...parts.extra,
  });
}
