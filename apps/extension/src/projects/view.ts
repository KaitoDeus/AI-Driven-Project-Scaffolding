import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Answers,
  Approvals,
  ARTIFACT_PATHS,
  ArchReview,
  ArchitectureDoc,
  artifactOf,
  businessTermsOf,
  BuildPartResult,
  buildPartPath,
  BuildRequest,
  changeTicketDetail,
  DomainModel,
  Ticket,
  UiDirections,
  UiDoc,
  Confirmed,
  Extracted,
  G3Report,
  ProjectFile,
  Proposal,
  FollowUps,
  Coverage,
  SkillCandidates,
  QualityReview,
  CriticReview,
  RunOptions,
  ScaffoldReport,
  STORE_PATHS,
  type Feature,
  type ProjectView,
} from '@aipso/contracts';
import { z } from 'zod';
import { readCalls } from '../usage/usage.js';
import { AipsoStore } from '../store/aipso-store.js';
import { khungFiles } from './files.js';

async function followupsOf(store: AipsoStore): Promise<FollowUps | null> {
  const r2 = (await art(store, ARTIFACT_PATHS.followups, FollowUps))?.data;
  const r3 = (await art(store, ARTIFACT_PATHS.followups3, FollowUps))?.data;
  return r2 || r3 ? { questions: [...(r2?.questions ?? []), ...(r3?.questions ?? [])] } : null;
}

export async function art<T>(store: AipsoStore, rel: string, schema: z.ZodType<T>): Promise<{ hash: string; data: T } | null> {
  const a = await store.readJson(rel, artifactOf(schema)).catch(() => null);
  return a ? { hash: a.meta.hash, data: a.data } : null;
}

/** Build Agent trên M4: yêu cầu build, kết quả từng phần (nền tảng trước, tích hợp sau cùng), số worker của M1. */
async function buildView(store: AipsoStore, workers: number): Promise<NonNullable<ProjectView['build']>> {
  const names = await readdir(join(store.root, 'modules'), { withFileTypes: true }).then((es) => es.filter((e) => e.isDirectory()).map((e) => e.name)).catch(() => []);
  const parts: BuildPartResult[] = [];
  for (const n of names) {
    const r = await art(store, buildPartPath(n), BuildPartResult);
    if (r) parts.push(r.data);
  }
  const rank = (p: string) => (p === '_foundation' ? 0 : p === '_integration' ? 2 : 1);
  parts.sort((a, b) => rank(a.part) - rank(b.part) || (a.tasks[0] ?? '').localeCompare(b.tasks[0] ?? ''));
  return { request: await store.readJson(STORE_PATHS.buildRequest, BuildRequest).catch(() => null), parts, workers };
}

/** Token cả dự án theo Agent: lời gọi AI của mọi lần chạy + Build (token mới; đọc cache rẻ khoảng 1/10 nên không cộng). */
export async function projectUsage(dir: string, parts: BuildPartResult[]): Promise<NonNullable<ProjectView['usage']>> {
  const by = new Map<string, { agent: string; tokensIn: number; tokensOut: number; calls: number }>();
  const add = (agent: string, tin: number, tout: number, calls: number) => {
    const cur = by.get(agent) ?? { agent, tokensIn: 0, tokensOut: 0, calls: 0 };
    by.set(agent, { agent, tokensIn: cur.tokensIn + tin, tokensOut: cur.tokensOut + tout, calls: cur.calls + calls });
  };
  for (const { rec } of await readCalls([{ name: '', dir }])) add(rec.agent, rec.tokensIn, rec.tokensOut, 1);
  for (const p of parts) add('build', Math.max(0, p.tokensIn - (p.cacheReadTokens ?? 0)), p.tokensOut, 1);
  const byAgent = [...by.values()].sort((x, y) => y.tokensIn + y.tokensOut - (x.tokensIn + x.tokensOut));
  return { tokensIn: byAgent.reduce((n, a) => n + a.tokensIn, 0), tokensOut: byAgent.reduce((n, a) => n + a.tokensOut, 0), byAgent };
}

/** Dữ liệu dự án cho M2, M3 (điểm duyệt) và M4; null khi thư mục không có dự án AIPSO. */
export async function readProjectView(dir: string): Promise<ProjectView | null> {
  const store = new AipsoStore(dir);
  const project = await store.readJson(STORE_PATHS.project, ProjectFile).catch(() => null);
  if (!project) return null;
  const run = await store.readJson(STORE_PATHS.runOptions, RunOptions).catch(() => null);
  const proposal = await art(store, ARTIFACT_PATHS.proposal, Proposal);
  const answers = await store.readJson(STORE_PATHS.answers, Answers).catch(() => null);
  const design = await store.readJson(ARTIFACT_PATHS.design, artifactOf(z.unknown())).catch(() => null);
  const approvals = await store.readJson(ARTIFACT_PATHS.approvals, Approvals).catch(() => null);
  const scaffold = (await art(store, ARTIFACT_PATHS.scaffold, ScaffoldReport))?.data ?? null;
  return {
    dir,
    name: project.name,
    runMode: run?.runMode ?? 'auto',
    proposal,
    // Câu hỏi nối tiếp vòng 2 và vòng 3 (mức Nâng cao) hiện chung một khối ở M2.
    followups: await followupsOf(store),
    coverage: (await art(store, ARTIFACT_PATHS.coverage, Coverage))?.data ?? null,
    skillCandidates: (await art(store, ARTIFACT_PATHS.skills, SkillCandidates))?.data ?? null,
    skillsPicked: answers && proposal && answers.proposalHash === proposal.hash ? (answers.skills ?? null) : null,
    confirmed: (await art(store, ARTIFACT_PATHS.confirmed, Confirmed))?.data ?? null,
    answers: answers && proposal && answers.proposalHash === proposal.hash ? answers.answers : null,
    review: (await art(store, ARTIFACT_PATHS.review, QualityReview))?.data ?? null,
    criticReview: (await art(store, ARTIFACT_PATHS.criticReview, CriticReview))?.data ?? null,
    architecture: (await art(store, ARTIFACT_PATHS.architecture, ArchitectureDoc))?.data ?? null,
    archReview: (await art(store, ARTIFACT_PATHS.archReview, ArchReview))?.data ?? null,
    ...(await uiView(store, approvals)),
    designHash: design?.meta.hash ?? null,
    designApproved: !!design && approvals?.design?.hash === design.meta.hash,
    scaffold,
    g3: (await art(store, ARTIFACT_PATHS.g3, G3Report))?.data ?? null,
    ...(await (async () => {
      const build = await buildView(store, run?.workers ?? 3);
      return { build, usage: await projectUsage(dir, build.parts) };
    })()),
    files: scaffold ? await khungFiles(join(dir, scaffold.outDir)) : [],
    options: run ? { runMode: run.runMode, workers: run.workers, buildAfterScaffold: run.buildAfterScaffold } : null,
    extracted: (await art(store, ARTIFACT_PATHS.extracted, Extracted))?.data ?? null,
    businessTerms: await art(store, ARTIFACT_PATHS.domain, DomainModel).then((d) => (d ? businessTermsOf(d.data) : [])),
  };
}

/**
 * Lưu lựa chọn ở M2 (bộ chức năng, câu trả lời, khóa stack) gắn với bản đề xuất đang xem.
 * Xóa spec/confirmed.json để Agent tổng chốt lại theo lựa chọn mới khi chạy tiếp.
 */
export async function saveM2(dir: string, features: Feature[], answers: Record<string, string>, now: Date, skills?: string[]): Promise<void> {
  const store = new AipsoStore(dir);
  const proposal = await art(store, ARTIFACT_PATHS.proposal, Proposal);
  if (!proposal) throw new Error('Chưa có đề xuất của Spec Agent để xác nhận.');
  await store.writeJson(STORE_PATHS.features, { features });
  await store.writeJson(STORE_PATHS.answers, Answers.parse({ answers, stackLocked: true, proposalHash: proposal.hash, confirmedAt: now.toISOString(), ...(skills ? { skills } : {}) }));
  await rm(join(store.root, ARTIFACT_PATHS.confirmed), { force: true });
}

/** Duyệt thiết kế hiện tại (điểm duyệt FR-42). */
/** Ghi một mục duyệt, giữ nguyên các mục khác (duyệt thiết kế không xóa duyệt giao diện và ngược lại). */
async function approve(store: AipsoStore, key: 'design' | 'ui', hash: string, now: Date): Promise<void> {
  const prev = (await store.readJson(ARTIFACT_PATHS.approvals, Approvals).catch(() => null)) ?? {};
  await store.writeJson(ARTIFACT_PATHS.approvals, { ...prev, [key]: { hash, approvedAt: now.toISOString() } });
}

export async function approveDesign(dir: string, now: Date): Promise<void> {
  const store = new AipsoStore(dir);
  const design = await store.readJson(ARTIFACT_PATHS.design, artifactOf(z.unknown())).catch(() => null);
  if (!design) throw new Error('Chưa có thiết kế để duyệt.');
  await approve(store, 'design', design.meta.hash, now);
}

/** M11 "Duyệt giao diện": gắn với bản ui.json đang xem (mã băm artifact). */
export async function approveUi(dir: string, now: Date): Promise<void> {
  const store = new AipsoStore(dir);
  const ui = await store.readJson(ARTIFACT_PATHS.ui, artifactOf(z.unknown())).catch(() => null);
  if (!ui) throw new Error('Chưa có giao diện để duyệt.');
  await approve(store, 'ui', ui.meta.hash, now);
}

/** M3: chọn mẫu kiến trúc (chỉ mẫu AIPSO biết; Agent Kiến trúc kiểm lại). */
export async function chooseArch(dir: string, pattern: string): Promise<void> {
  await new AipsoStore(dir).writeJson(STORE_PATHS.archChoice, { pattern });
}

/** M11: chọn hướng phong cách. */
export async function chooseUi(dir: string, direction: string): Promise<void> {
  await new AipsoStore(dir).writeJson(STORE_PATHS.uiChoice, { direction });
}

/**
 * M11: yêu cầu sửa bằng lời (là dữ liệu cho Agent UX/UI). scope 'business': người dùng xác nhận yêu cầu đổi nghiệp vụ
 * (vd. "thêm size XL") → mở phiếu cho Spec và Mô hình nghiệp vụ sửa tại nguồn (SRS mục 2.2); Chạy tiếp thì hai Agent đó
 * làm lại theo phiếu, rồi Thiết kế, UX/UI, Dựng khung làm lại theo. Trước đây chỉ Agent UX/UI nhận nên khung không đổi.
 */
export async function requestUi(dir: string, text: string, now: Date, scope: 'ui' | 'business' = 'ui'): Promise<void> {
  const store = new AipsoStore(dir);
  await store.appendJsonl(STORE_PATHS.uiRequests, { text, at: now.toISOString() });
  if (scope !== 'business') return;
  const ids = (await store.list('issues')).map((f) => /^T-(\d+)\.json$/.exec(f)?.[1]).filter((x): x is string => !!x).map(Number);
  let no = Math.max(0, ...ids);
  for (const owner of ['spec', 'domain'] as const) {
    const id = `T-${String(++no).padStart(3, '0')}`;
    const tk: Ticket = {
      id,
      scope: 'agent',
      fromAgent: 'orchestrator',
      toAgent: owner,
      fromModule: null,
      toModule: null,
      artifact: owner,
      severity: 'major',
      title: 'Người dùng yêu cầu đổi nghiệp vụ ở M11',
      detail: changeTicketDetail(text),
      status: 'open',
      round: 0,
      createdAt: now.toISOString(),
      closedAt: null,
    };
    await store.writeJson(STORE_PATHS.issue(id), Ticket.parse(tk));
  }
}

/** Giao diện cho M11/M4: ui.json (hoặc 3 hướng khi chưa chọn), ảnh chụp dạng data URI (CSP cho phép img-src data:). */
async function uiView(store: AipsoStore, approvals: Approvals | null) {
  const full = await art(store, ARTIFACT_PATHS.ui, UiDoc);
  const dirs = full ? null : await art(store, ARTIFACT_PATHS.uiDirection, UiDirections);
  const ui: UiDoc | null = full?.data ?? (dirs ? { ...dirs.data, chosen: null } : null);
  if (!ui) return { ui: null };
  const uiShots: Record<string, string> = {};
  for (const p of ui.pages) {
    for (const s of p.check.shots.filter((x) => x.w !== 768)) {
      const bytes = await readFile(join(store.root, 'design/ui', s.path)).catch(() => null);
      if (bytes) uiShots[s.path] = `data:image/jpeg;base64,${bytes.toString('base64')}`;
    }
  }
  const choice = await readFile(join(store.root, STORE_PATHS.uiChoice), 'utf8').then((t) => (JSON.parse(t) as { direction?: unknown }).direction).catch(() => null);
  const uiChoice = typeof choice === 'string' && ui.directions.some((d) => d.id === choice) ? choice : null;
  return { ui, uiShots, uiChoice, uiApproved: !!full && approvals?.ui?.hash === full.hash };
}
