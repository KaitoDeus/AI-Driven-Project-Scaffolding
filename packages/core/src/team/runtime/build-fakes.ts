import type { BuildProgress } from '@aipso/contracts';
import type { BuildPart } from '../../assemble/modules';
import type { ProgressStore } from './build-session';
import type { CodeAgent, CodeAgentResult, CodeAgentRun } from './code-agent';

/** Bản giả cho test Build Agent (Claude Code, kho tiến độ, khung mẫu). Không dùng trong mã chạy thật. */
export const DONE = '{"done":true,"assumptions":[],"needShared":[]}';
export type Act = (cwd: string, o: CodeAgentRun) => Partial<CodeAgentResult> | void | Promise<Partial<CodeAgentResult> | void>;

/** Claude Code giả: mỗi lần chạy làm một bước (ghi file vào cwd), báo mã phiên trước khi làm như CLI thật. */
export function fakeAgent(acts: Act[], session = 's1') {
  const calls: CodeAgentRun[] = [];
  const agent: CodeAgent = {
    async run(o) {
      calls.push(o);
      o.onSession?.(session);
      const act = acts[Math.min(calls.length - 1, acts.length - 1)];
      const over = (await act?.(o.cwd, o)) ?? {};
      return { code: 0, text: DONE, sessionId: session, tokensIn: 10, tokensOut: 5, limited: false, limitKind: null, resumeAt: null, cacheReadTokens: 0, unavailable: null, ...over };
    },
  };
  return { agent, calls };
}

export function memoryProgress(): ProgressStore & { value: BuildProgress | null } {
  const s = {
    value: null as BuildProgress | null,
    load: async () => s.value,
    update: async (p: Partial<BuildProgress>) => {
      s.value = { sessionId: null, base: '', round: 0, worktree: null, branch: null, stash: null, assumptions: [], step: 0, ...s.value, ...p };
    },
    clear: async () => {
      s.value = null;
    },
  };
  return s;
}

export const KHUNG = {
  '.gitignore': 'node_modules/\n',
  'docs/TASKS.md': '- [ ] **T04 – Module users**\n- [ ] **T05 – Module orders**\n',
  'DECISIONS.md': '# D\n\n## Giả định\n| ID | Task | Vấn đề | Quyết định | Căn cứ |\n|---|---|---|---|---|\n',
  'backend/package.json': '{"dependencies":{"a":"1.0.0"},"scripts":{"test":"jest"}}\n',
  'frontend/src/router.tsx': 'router\n',
  'backend/src/modules/orders/orders.module.ts': 'm\n',
  'backend/src/modules/users/users.module.ts': 'u\n',
};

export const ORDERS: BuildPart = { key: 'mod:orders', moduleId: 'orders', taskIds: ['T05'], dependsOn: [], zone: ['backend/src/modules/orders/**'], restricted: true };

